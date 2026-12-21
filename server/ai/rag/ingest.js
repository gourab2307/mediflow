const mongoose = require('mongoose');
const { loadKnowledge } = require('./knowledgeLoader');
const { buildManifest, MANAGED_CORPUS } = require('./manifest');
const KnowledgeChunk = require('./KnowledgeChunk');
const { MODEL, validVector, embedDocument } = require('./embeddings');

async function ingest({ dryRun = false, documents = loadKnowledge(), model = KnowledgeChunk, embed = embedDocument, concurrency = 2 } = {}) {
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) throw new Error('Concurrency must be between 1 and 4.');
  const chunks = buildManifest(documents).chunks;
  const counts = { documents: documents.length, chunks: chunks.length, inserted: 0, updated: 0, skipped: 0, failed: 0 };
  if (dryRun) return counts;
  let cursor = 0;
  async function worker() {
    while (cursor < chunks.length) {
      const chunk = chunks[cursor++];
      try {
        const existing = await model.findOne({ chunkId: chunk.chunkId }).select('+embedding contentHash embeddingModel title category sourceReference chunkIndex managedCorpus').lean();
        if (existing?.contentHash === chunk.contentHash && existing.embeddingModel === MODEL &&
            existing.title === chunk.title && existing.category === chunk.category &&
            existing.sourceReference === chunk.sourceReference && existing.chunkIndex === chunk.chunkIndex &&
            validVector(existing.embedding)) {
          if (existing.managedCorpus === MANAGED_CORPUS) counts.skipped += 1;
          else {
            await model.updateOne({ chunkId: chunk.chunkId, contentHash: chunk.contentHash },
              { $set: { managedCorpus: MANAGED_CORPUS } }, { runValidators: true });
            counts.updated += 1;
          }
          continue;
        }
        const embedding = await embed(chunk.content, chunk.title);
        if (!validVector(embedding)) throw new Error('Invalid embedding vector.');
        await model.updateOne({ chunkId: chunk.chunkId }, {
          $set: { ...chunk, managedCorpus: MANAGED_CORPUS, embeddingModel: MODEL, embedding },
        }, { upsert: true, runValidators: true });
        counts[existing ? 'updated' : 'inserted'] += 1;
      } catch { counts.failed += 1; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, chunks.length) }, worker));
  return counts;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  if (process.argv.some((arg) => arg.startsWith('--') && arg !== '--dry-run')) throw new Error('Unsupported option.');
  try {
    if (!dryRun) {
      require('dotenv').config();
      if (!process.env.MONGODB_URI) throw new Error('Database configuration is missing.');
      await mongoose.connect(process.env.MONGODB_URI, { dbName: 'mediflow', serverSelectionTimeoutMS: 10000 });
      await KnowledgeChunk.init();
    }
    const counts = await ingest({ dryRun });
    console.log(JSON.stringify({ mode: dryRun ? 'dry-run' : 'ingest', ...counts }, null, 2));
    if (counts.failed) process.exitCode = 1;
  } finally { await mongoose.disconnect(); }
}
if (require.main === module) main().catch(() => { console.error('Knowledge ingestion failed. Check configuration and service availability.'); process.exitCode = 1; });
module.exports = { ingest };
