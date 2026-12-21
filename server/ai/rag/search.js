const mongoose = require('mongoose');
const { retrieveKnowledge } = require('./retrieval');

async function main() {
  const question = process.argv.slice(2).join(' ').trim();
  if (!question) {
    console.error('Usage: npm run ai:search -- "How do I book an appointment?"');
    process.exitCode = 1;
    return;
  }
  try {
    require('dotenv').config();
    if (!process.env.MONGODB_URI) throw new Error('Database configuration is missing.');
    await mongoose.connect(process.env.MONGODB_URI, { dbName: 'mediflow', serverSelectionTimeoutMS: 10000 });
    const chunks = await retrieveKnowledge(question);
    if (!chunks.length) console.log('No sufficiently relevant public knowledge chunks found.');
    for (const chunk of chunks) {
      console.log(`\n${chunk.title} | ${chunk.chunkId} | similarity ${chunk.vectorSearchScore.toFixed(3)}\n${chunk.content}`);
    }
  } catch (error) {
    console.error(error.code === 'invalid_query' ? error.message : 'Knowledge search is unavailable. Check configuration and service status.');
    process.exitCode = 1;
  } finally { await mongoose.disconnect(); }
}
if (require.main === module) main().catch(() => { console.error('Knowledge search failed.'); process.exitCode = 1; });
