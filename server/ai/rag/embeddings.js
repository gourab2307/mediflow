const { getGeminiClient } = require('../geminiClient');
const MODEL = 'gemini-embedding-001';
const DIMENSIONS = 768;
function validVector(values) { return Array.isArray(values) && values.length === DIMENSIONS && values.every((value) => typeof value === 'number' && Number.isFinite(value)); }
async function embed(text, taskType, title, { signal, timeoutMs = 15000 } = {}) {
  if (signal?.aborted) throw new Error('Embedding request cancelled.');
  if (typeof text !== 'string' || !text.trim() || !['RETRIEVAL_DOCUMENT', 'RETRIEVAL_QUERY'].includes(taskType)) throw new Error('Invalid embedding request.');
  const provider = getGeminiClient();
  if (!provider) throw new Error('Embedding service is unavailable.');
  try {
    const response = await provider.client.models.embedContent({ model: MODEL, contents: text,
      config: { taskType, outputDimensionality: DIMENSIONS, ...(title && taskType === 'RETRIEVAL_DOCUMENT' ? { title } : {}),
        httpOptions: { timeout: timeoutMs }, ...(signal ? { abortSignal: signal } : {}) } });
    const values = response.embeddings?.[0]?.values;
    if (!validVector(values)) throw new Error('Invalid embedding vector.');
    return values;
  } catch { throw new Error('Embedding service could not respond.'); }
}
const embedDocument = (content, title) => embed(content, 'RETRIEVAL_DOCUMENT', title);
const embedQuery = (query, options) => embed(query, 'RETRIEVAL_QUERY', undefined, options);
module.exports = { MODEL, DIMENSIONS, validVector, embedDocument, embedQuery };
