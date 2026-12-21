const KnowledgeChunk = require('./KnowledgeChunk');
const { embedQuery, validVector } = require('./embeddings');

const INDEX = 'knowledge_vector_index';
const NUM_CANDIDATES = 100;
const MAX_CHUNKS = 3;
const DEFAULT_MIN_SCORE = 0.80;
const MAX_QUERY_LENGTH = 1000;
const RETRIEVAL_DEADLINE_MS = 25000;
const DATABASE_DEADLINE_MS = 8000;

class RetrievalError extends Error {
  constructor(code) {
    const messages = {
      invalid_query: 'Enter a question of at most 1,000 characters.',
      cancelled: 'Knowledge search was cancelled.',
      embedding_failure: 'Knowledge search could not prepare the question.',
      database_failure: 'Knowledge search is temporarily unavailable.',
      timeout: 'Knowledge search timed out.',
    };
    super(messages[code]);
    this.code = code;
  }
}

async function beforeDeadline(promise, deadline, signal, work) {
  const operation = Promise.resolve(promise);
  if (work) { work.add(operation); operation.then(() => work.delete(operation), () => work.delete(operation)); }
  if (signal?.aborted) throw new RetrievalError('cancelled');
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new RetrievalError('timeout');
  let timer, onAbort;
  try {
    return await Promise.race([operation, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new RetrievalError('timeout')), remaining);
    }), new Promise((_, reject) => {
      if (!signal) return;
      onAbort = () => reject(new RetrievalError('cancelled'));
      if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true });
    })]);
  } finally { clearTimeout(timer); if (onAbort) signal.removeEventListener('abort', onAbort); }
}

async function retrieveKnowledge(query, { minimumScore = DEFAULT_MIN_SCORE, signal, deadline: outerDeadline, work } = {}) {
  if (typeof query !== 'string' || !query.trim() || query.length > MAX_QUERY_LENGTH ||
      !Number.isFinite(minimumScore) || minimumScore < 0 || minimumScore > 1) {
    throw new RetrievalError('invalid_query');
  }
  const deadline = Math.min(Date.now() + RETRIEVAL_DEADLINE_MS, outerDeadline || Infinity);
  if (signal?.aborted) throw new RetrievalError('cancelled');
  let vector;
  try {
    vector = await beforeDeadline(embedQuery(query.trim(), { signal, timeoutMs: Math.max(1, Math.min(15000, deadline - Date.now())) }), deadline, signal, work);
    if (signal?.aborted) throw new RetrievalError('cancelled');
    if (!validVector(vector)) throw new Error('Invalid vector.');
  } catch (error) {
    if (error instanceof RetrievalError) throw error;
    if (signal?.aborted) throw new RetrievalError('cancelled');
    throw new RetrievalError('embedding_failure');
  }
  if (signal?.aborted || Date.now() >= deadline) throw new RetrievalError(signal?.aborted ? 'cancelled' : 'timeout');
  const pipeline = [
    { $vectorSearch: { index: INDEX, path: 'embedding', queryVector: vector,
      numCandidates: NUM_CANDIDATES, limit: MAX_CHUNKS } },
    { $project: { _id: 0, chunkId: 1, documentId: 1, title: 1, category: 1,
      content: 1, sourceReference: 1, vectorSearchScore: { $meta: 'vectorSearchScore' } } },
    { $match: { vectorSearchScore: { $gte: minimumScore } } },
    { $sort: { vectorSearchScore: -1 } },
    { $limit: MAX_CHUNKS },
  ];
  try {
    const rows = await beforeDeadline(KnowledgeChunk.aggregate(pipeline).option({ maxTimeMS: Math.max(1, Math.min(DATABASE_DEADLINE_MS, deadline - Date.now())), ...(signal ? { signal } : {}) }), deadline, signal, work);
    if (!Array.isArray(rows)) throw new Error('Invalid search result.');
    return rows.filter((row) => Number.isFinite(row.vectorSearchScore) && row.vectorSearchScore >= minimumScore)
      .slice(0, MAX_CHUNKS).map((row) => ({ chunkId: row.chunkId, documentId: row.documentId,
        title: row.title, category: row.category, content: row.content,
        sourceReference: row.sourceReference, vectorSearchScore: row.vectorSearchScore }));
  } catch (error) {
    if (error instanceof RetrievalError) throw error;
    if (signal?.aborted) throw new RetrievalError('cancelled');
    if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') throw new RetrievalError('timeout');
    throw new RetrievalError('database_failure');
  }
}

module.exports = { retrieveKnowledge, RetrievalError };
