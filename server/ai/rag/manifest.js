const { loadKnowledge, validateKnowledge } = require('./knowledgeLoader');
const { chunkDocument } = require('./chunking');

const MANAGED_CORPUS = 'public-portal-v1';

function buildManifest(documents = loadKnowledge()) {
  validateKnowledge(documents);
  const chunks = documents.flatMap((document) => chunkDocument(document));
  if (!chunks.length) throw new Error('Public knowledge manifest is empty.');
  const byId = new Map(chunks.map((chunk) => [chunk.chunkId, chunk]));
  if (byId.size !== chunks.length) throw new Error('Duplicate knowledge chunk ID.');
  return { corpus: MANAGED_CORPUS, documents: documents.length, chunks, byId };
}

module.exports = { MANAGED_CORPUS, buildManifest };
