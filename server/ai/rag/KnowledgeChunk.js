const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  chunkId: { type: String, required: true, unique: true, immutable: true },
  managedCorpus: { type: String },
  documentId: { type: String, required: true },
  title: { type: String, required: true },
  category: { type: String, required: true },
  content: { type: String, required: true },
  sourceReference: { type: String, required: true },
  chunkIndex: { type: Number, required: true, min: 0 },
  contentHash: { type: String, required: true },
  embeddingModel: { type: String, required: true },
  embedding: { type: [Number], required: true, select: false },
}, { timestamps: true, collection: 'knowledgechunks' });
schema.index({ documentId: 1, chunkIndex: 1 });
module.exports = mongoose.models.KnowledgeChunk || mongoose.model('KnowledgeChunk', schema);
