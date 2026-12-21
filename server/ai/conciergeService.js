const { getGeminiClient } = require('./geminiClient');
const systemInstruction = require('./systemPrompt');
const { declarations } = require('./tools/declarations');
const { dispatch, ToolError, validateKnowledgeArgs } = require('./tools/dispatcher');
const { screenOutput, toolArgsSafe } = require('./privacySafety');

class ConciergeError extends Error {
  constructor(code) { super(code); this.code = code; }
}

const DEADLINE_MS = 30000;
const PROVIDER_MS = 12000;
const MAX_ROUNDS = 3;
const MAX_EXECUTIONS = 5;

function cancellation(signal) {
  return new ConciergeError(signal?.reason?.code === 'deadline' ? 'timeout' : 'cancelled');
}
function assertActive(signal, deadline) {
  if (signal?.aborted) throw cancellation(signal);
  if (Date.now() >= deadline) throw new ConciergeError('timeout');
}
async function within(promise, deadline, work, signal) {
  const operation = Promise.resolve(promise);
  if (work) {
    work.add(operation);
    operation.then(() => work.delete(operation), () => work.delete(operation));
  }
  assertActive(signal, deadline);
  let timer, onAbort;
  try {
    return await Promise.race([
      operation,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new ConciergeError('timeout')), Math.max(1, deadline - Date.now())); }),
      new Promise((_, reject) => {
        if (!signal) return;
        onAbort = () => reject(cancellation(signal));
        if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true });
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

function providerError(error, signal) {
  if (error instanceof ConciergeError) return error;
  if (signal?.aborted) return cancellation(signal);
  if (error.status === 429 || error.code === 429) return new ConciergeError(/quota|resource.?exhausted/i.test(String(error.message || '')) ? 'quota' : 'rate_limited');
  if (error.status === 503 || error.status === 502 || error.status === 500 || error.name === 'ConnectionError') return new ConciergeError('unavailable');
  if (error.name === 'RequestAbortedError' || error.name === 'AbortError') return new ConciergeError('cancelled');
  if (error.name === 'RequestTimeoutError' || error.code === 'ETIMEDOUT' || error.code === 'DEADLINE_EXCEEDED') return new ConciergeError('timeout');
  return new ConciergeError('provider');
}

async function getConciergeReply(message, history = [], { work, metrics, signal } = {}) {
  const provider = getGeminiClient();
  if (!provider) throw new ConciergeError('unavailable');
  const deadline = Date.now() + DEADLINE_MS;
  const deadlineController = new AbortController();
  const deadlineTimer = setTimeout(() => deadlineController.abort({ code: 'deadline' }), DEADLINE_MS);
  const activeSignal = signal ? AbortSignal.any([signal, deadlineController.signal]) : deadlineController.signal;
  const contents = [
    ...history.map(({ role, content }) => ({ role: role === 'assistant' ? 'model' : 'user', parts: [{ text: content }] })),
    { role: 'user', parts: [{ text: message }] },
  ];
  let executions = 0;
  const knowledgeResults = new Map();
  const sources = new Map();
  let distinctRetrievals = 0;
  try {
    for (let round = 0; round <= MAX_ROUNDS; round += 1) {
      assertActive(activeSignal, deadline);
      if (metrics) metrics.generationCalls += 1;
      const response = await within(provider.client.models.generateContent({
        model: provider.model, contents,
        config: { systemInstruction, tools: [{ functionDeclarations: declarations }],
          maxOutputTokens: 350, temperature: 0.3, abortSignal: activeSignal,
          httpOptions: { timeout: Math.min(PROVIDER_MS, Math.max(1, deadline - Date.now())) } },
      }), deadline, work, activeSignal);
      if (metrics && response.usageMetadata) {
        for (const field of ['promptTokenCount', 'candidatesTokenCount', 'totalTokenCount']) {
          const count = response.usageMetadata[field];
          if (Number.isSafeInteger(count) && count >= 0) metrics.tokenUsage[field] = (metrics.tokenUsage[field] || 0) + count;
        }
      }
      const candidate = response.candidates?.[0]?.content;
      const calls = response.functionCalls ?? candidate?.parts?.filter((part) => part.functionCall).map((part) => part.functionCall) ?? [];
      if (!calls.length) {
        const reply = response.text?.trim();
        if (!reply) throw new ConciergeError('empty');
        assertActive(activeSignal, deadline);
        const safeReply = screenOutput(reply);
        if (safeReply) return { reply: safeReply };
        return { reply, ...(sources.size ? { sources: [...sources.values()] } : {}) };
      }
      if (round >= MAX_ROUNDS || calls.length + executions > MAX_EXECUTIONS || !candidate?.parts?.length) throw new ConciergeError('limit');
      contents.push(candidate);
      const responses = [];
      for (const call of calls) {
        assertActive(activeSignal, deadline);
        executions += 1;
        let result;
        let knowledgeKey = null;
        try {
          if (!toolArgsSafe(call.args)) throw new ToolError('private_query');
          if (call.name === 'searchKnowledge') {
            const query = validateKnowledgeArgs(call.args);
            knowledgeKey = query.replace(/\s+/g, ' ').toLowerCase();
          }
          if (knowledgeKey && knowledgeResults.has(knowledgeKey)) result = knowledgeResults.get(knowledgeKey);
          else if (knowledgeKey && distinctRetrievals >= 2) result = { error: 'Knowledge search limit reached for this request.' };
          else {
            if (knowledgeKey) { distinctRetrievals += 1; if (metrics) metrics.retrievalCalls += 1; }
            result = await within(Promise.resolve().then(() => {
              assertActive(activeSignal, deadline);
              return dispatch(call.name, call.args, { signal: activeSignal, deadline, work });
            }), deadline, work, activeSignal);
            if (knowledgeKey) knowledgeResults.set(knowledgeKey, result);
          }
        } catch (error) {
          if (error instanceof ConciergeError) throw error;
          if (activeSignal.aborted) throw cancellation(activeSignal);
          result = { error: error instanceof ToolError && error.code === 'private_query'
            ? 'Remove personal identifiers and ask a general hospital guidance question.'
            : error instanceof ToolError ? 'Invalid or unsupported tool request.'
              : call.name === 'searchKnowledge' ? 'Public knowledge search is temporarily unavailable.'
                : 'Public information is temporarily unavailable.' };
          if (knowledgeKey) knowledgeResults.set(knowledgeKey, result);
        }
        if (process.env.AI_TOOL_DIAGNOSTICS === 'true') {
  const allowedTools = [
    'searchKnowledge',
    'getDepartments',
    'findDoctors',
    'getDoctorDetails',
    'getAvailableSlots'
  ];

  console.log('[AI Tool]', {
    name: allowedTools.includes(call.name) ? call.name : 'unknown',
    status: result?.error ? 'failed' : 'success',
    ...(call.name === 'searchKnowledge'
      ? { chunks: result?.chunks?.length ?? 0 }
      : {})
  });
}
        if (call.name === 'searchKnowledge' && !result?.error && Array.isArray(result?.chunks)) {
          for (const chunk of result.chunks) {
            if (sources.size >= 5) break;
            if (typeof chunk.documentId === 'string' && /^[a-z0-9-]{1,100}$/.test(chunk.documentId) &&
                typeof chunk.title === 'string' && chunk.title.trim() && chunk.title.length <= 160 &&
                !sources.has(chunk.documentId)) {
              sources.set(chunk.documentId, { documentId: chunk.documentId, title: chunk.title.trim() });
            }
          }
        }
        assertActive(activeSignal, deadline);
        responses.push({ functionResponse: { name: call.name || 'unknown', ...(call.id ? { id: call.id } : {}), response: result } });
      }
      contents.push({ role: 'user', parts: responses });
    }
    throw new ConciergeError('limit');
  } catch (error) {
  const classifiedError = providerError(error, activeSignal);

  console.warn('[AI Concierge] Request failed', {
    code: classifiedError.code,
    executions,
    elapsedMs: Date.now() - (deadline - DEADLINE_MS),
  });

  throw classifiedError;
} finally {
  clearTimeout(deadlineTimer);
}
}

module.exports = { getConciergeReply, ConciergeError };
