const { getGeminiClient } = require('./geminiClient');
const systemInstruction = require('./systemPrompt');
const { declarations } = require('./tools/declarations');
const { dispatch, ToolError } = require('./tools/dispatcher');

class ConciergeError extends Error {
  constructor(code) { super(code); this.code = code; }
}

const DEADLINE_MS = 30000;
const PROVIDER_MS = 12000;
const MAX_ROUNDS = 3;
const MAX_EXECUTIONS = 5;

async function within(promise, deadline) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new ConciergeError('timeout');
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new ConciergeError('timeout')), remaining);
    })]);
  } finally { clearTimeout(timer); }
}

function providerError(error) {
  if (error instanceof ConciergeError) return error;
  if (error.status === 429 || error.code === 429) return new ConciergeError('quota');
  if (error.name === 'AbortError' || error.code === 'ETIMEDOUT' || error.code === 'DEADLINE_EXCEEDED') return new ConciergeError('timeout');
  return new ConciergeError('provider');
}

async function getConciergeReply(message, history = []) {
  const provider = getGeminiClient();
  if (!provider) throw new ConciergeError('unavailable');
  const deadline = Date.now() + DEADLINE_MS;
  const contents = [
    ...history.map(({ role, content }) => ({ role: role === 'assistant' ? 'model' : 'user', parts: [{ text: content }] })),
    { role: 'user', parts: [{ text: message }] },
  ];
  let executions = 0;
  try {
    for (let round = 0; round <= MAX_ROUNDS; round += 1) {
      const response = await within(provider.client.models.generateContent({
        model: provider.model, contents,
        config: { systemInstruction, tools: [{ functionDeclarations: declarations }],
          maxOutputTokens: 350, temperature: 0.3,
          httpOptions: { timeout: Math.min(PROVIDER_MS, Math.max(1, deadline - Date.now())) } },
      }), deadline);
      const candidate = response.candidates?.[0]?.content;
      const calls = response.functionCalls ?? candidate?.parts?.filter((part) => part.functionCall).map((part) => part.functionCall) ?? [];
      if (!calls.length) {
        const reply = response.text?.trim();
        if (!reply) throw new ConciergeError('empty');
        return reply;
      }
      if (round >= MAX_ROUNDS || calls.length + executions > MAX_EXECUTIONS || !candidate?.parts?.length) throw new ConciergeError('limit');
      contents.push(candidate);
      const responses = [];
      for (const call of calls) {
        if (deadline <= Date.now()) throw new ConciergeError('timeout');
        executions += 1;
        let result;
        try { result = await within(Promise.resolve().then(() => dispatch(call.name, call.args)), deadline); }
        catch (error) {
          if (error instanceof ConciergeError) throw error;
          result = { error: error instanceof ToolError ? 'Invalid or unsupported tool request.' : 'Public information is temporarily unavailable.' };
        }
        responses.push({ functionResponse: { name: call.name || 'unknown', ...(call.id ? { id: call.id } : {}), response: result } });
      }
      contents.push({ role: 'user', parts: responses });
    }
    throw new ConciergeError('limit');
  } catch (error) {
  const classifiedError = providerError(error);

  console.warn('[AI Concierge] Request failed', {
    code: classifiedError.code,
    executions,
    elapsedMs: Date.now() - (deadline - DEADLINE_MS),
  });

  throw classifiedError;
}
}

module.exports = { getConciergeReply, ConciergeError };
