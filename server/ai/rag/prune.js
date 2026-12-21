const mongoose = require('mongoose');
const KnowledgeChunk = require('./KnowledgeChunk');
const { loadKnowledge } = require('./knowledgeLoader');
const { buildManifest, MANAGED_CORPUS } = require('./manifest');
const { MODEL, validVector } = require('./embeddings');

const MAX_MANAGED_ROWS = 5000;
const DB_TIMEOUT_MS = 8000;

async function readRows(model, filter, projection) {
  return model.find(filter).select(projection).limit(MAX_MANAGED_ROWS + 1)
    .maxTimeMS(DB_TIMEOUT_MS).lean();
}

async function inspectKnowledge({ documents = loadKnowledge(), model = KnowledgeChunk } = {}) {
  const manifest = buildManifest(documents);
  const rows = await readRows(model, { managedCorpus: MANAGED_CORPUS },
    '_id chunkId documentId title category sourceReference chunkIndex contentHash embeddingModel +embedding managedCorpus');
  if (rows.length > MAX_MANAGED_ROWS) throw new Error('Managed corpus exceeds the maintenance safety limit.');
  const byId = new Map(rows.map((row) => [row.chunkId, row]));
  for (const expected of manifest.chunks) {
    const row = byId.get(expected.chunkId);
    if (!row || row.documentId !== expected.documentId || row.title !== expected.title ||
        row.category !== expected.category || row.sourceReference !== expected.sourceReference ||
        row.chunkIndex !== expected.chunkIndex || row.contentHash !== expected.contentHash ||
        row.embeddingModel !== MODEL || !validVector(row.embedding)) {
      throw new Error('Current knowledge ingestion is incomplete; pruning is blocked.');
    }
  }
  const stale = rows.filter((row) => !manifest.byId.has(row.chunkId))
    .map((row) => ({ _id: row._id, chunkId: row.chunkId, contentHash: row.contentHash }))
    .sort((a, b) => a.chunkId.localeCompare(b.chunkId));
  return { corpus: MANAGED_CORPUS, expectedDocuments: manifest.documents,
    expectedChunks: manifest.chunks.length, managedChunks: rows.length, stale };
}

function sameSnapshot(a, b) {
  return a.expectedDocuments === b.expectedDocuments && a.expectedChunks === b.expectedChunks &&
    a.managedChunks === b.managedChunks && a.stale.length === b.stale.length &&
    a.stale.every((row, index) => String(row._id) === String(b.stale[index]._id) &&
      row.chunkId === b.stale[index].chunkId && row.contentHash === b.stale[index].contentHash);
}

async function pruneKnowledge({ apply = false, load = loadKnowledge, model = KnowledgeChunk } = {}) {
  const preview = await inspectKnowledge({ documents: load(), model });
  if (!apply || !preview.stale.length) return { ...preview, mode: 'preview', deleted: 0 };
  // Re-read the source and the managed collection immediately before deletion.
  const current = await inspectKnowledge({ documents: load(), model });
  if (!sameSnapshot(preview, current)) throw new Error('Knowledge changed during pruning; no records were deleted.');
  let deleted = 0;
  for (const row of current.stale) {
    const result = await model.deleteOne({ _id: row._id, chunkId: row.chunkId,
      contentHash: row.contentHash, managedCorpus: MANAGED_CORPUS });
    deleted += result.deletedCount || 0;
  }
  return { ...current, mode: 'apply', deleted };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== '--apply')) throw new Error('Usage: npm run ai:prune:preview or npm run ai:prune:apply');
  const apply = args.includes('--apply');
  // Validate the source before connecting, including an empty or malformed manifest.
  buildManifest(loadKnowledge());
  try {
    require('dotenv').config();
    if (!process.env.MONGODB_URI) throw new Error('Database configuration is missing.');
    await mongoose.connect(process.env.MONGODB_URI, { dbName: 'mediflow', serverSelectionTimeoutMS: 10000 });
    const result = await pruneKnowledge({ apply });
    console.log(JSON.stringify({ ...result, stale: result.stale.map(({ chunkId }) => chunkId) }, null, 2));
  } finally { await mongoose.disconnect(); }
}

if (require.main === module) main().catch(() => {
  console.error('Knowledge maintenance failed; no further deletion was attempted.');
  process.exitCode = 1;
});

module.exports = { inspectKnowledge, pruneKnowledge };
