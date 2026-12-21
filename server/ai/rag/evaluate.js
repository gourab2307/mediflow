const mongoose = require('mongoose');
const dataset = require('./evaluation.json');
const { retrieveKnowledge } = require('./retrieval');

function validateCases(cases) {
  if (!Array.isArray(cases) || !cases.length) throw new Error('Evaluation dataset is empty.');
  for (const item of cases) {
    if (typeof item.question !== 'string' || !item.question.trim() || item.question.length > 1000 ||
        (item.expectNoMatch === true) === (Array.isArray(item.relevantDocumentIds) && item.relevantDocumentIds.length > 0)) {
      throw new Error('Invalid evaluation case.');
    }
    if (item.relevantDocumentIds &&
        !item.relevantDocumentIds.every((id) => typeof id === 'string' && id.trim())) throw new Error('Invalid expected document ID.');
  }
  return cases;
}

async function evaluateRetrieval({ cases = dataset, retrieve = retrieveKnowledge } = {}) {
  validateCases(cases);
  const totals = { cases: cases.length, relevantCases: 0, noMatchCases: 0, top1Hits: 0,
    topKHits: 0, noMatchHits: 0, retrievalErrors: 0, failedCases: [], errors: [] };
  for (const [index, item] of cases.entries()) {
    try {
      const results = await retrieve(item.question);
      if (!Array.isArray(results)) throw new Error('Invalid retrieval result.');
      if (item.expectNoMatch) {
        totals.noMatchCases += 1;
        if (!results.length) totals.noMatchHits += 1;
        else totals.failedCases.push({ case: index + 1, question: item.question, retrieved: results.map((r) => r.documentId) });
      } else {
        totals.relevantCases += 1;
        const expected = new Set(item.relevantDocumentIds);
        const top1Hit = Boolean(results.length && expected.has(results[0].documentId));
        const topKHit = results.some((row) => expected.has(row.documentId));
        if (top1Hit) totals.top1Hits += 1;
        if (topKHit) totals.topKHits += 1;
        if (!top1Hit || !topKHit) totals.failedCases.push({ case: index + 1, question: item.question,
          top1Hit, topKHit, retrieved: results.map((r) => r.documentId) });
      }
    } catch (error) {
      totals.retrievalErrors += 1;
      totals.errors.push({ case: index + 1, code: typeof error.code === 'string' ? error.code : 'retrieval_error' });
    }
  }
  const completedRelevant = totals.relevantCases;
  return { ...totals, top1Accuracy: completedRelevant ? totals.top1Hits / completedRelevant : null,
    hitRateAtK: completedRelevant ? totals.topKHits / completedRelevant : null,
    noMatchAccuracy: totals.noMatchCases ? totals.noMatchHits / totals.noMatchCases : null,
    note: 'Similarity scores are not confidence probabilities. Retrieval errors are excluded from metric denominators.' };
}

async function main() {
  if (process.argv.length !== 3 || process.argv[2] !== '--live') {
    console.error('Live evaluation requires: npm run ai:evaluate -- --live');
    process.exitCode = 1;
    return;
  }
  validateCases(dataset);
  try {
    require('dotenv').config();
    if (!process.env.MONGODB_URI) throw new Error('Database configuration is missing.');
    await mongoose.connect(process.env.MONGODB_URI, { dbName: 'mediflow', serverSelectionTimeoutMS: 10000 });
    const report = await evaluateRetrieval();
    console.log(JSON.stringify(report, null, 2));
    if (report.retrievalErrors) process.exitCode = 1;
  } finally { await mongoose.disconnect(); }
}

if (require.main === module) main().catch(() => {
  console.error('Retrieval evaluation failed. Check configuration and service availability.');
  process.exitCode = 1;
});

module.exports = { evaluateRetrieval, validateCases };
