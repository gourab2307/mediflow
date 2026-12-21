const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { ingest } = require('./ingest');
const { buildManifest, MANAGED_CORPUS } = require('./manifest');
const { MODEL } = require('./embeddings');
const { inspectKnowledge, pruneKnowledge } = require('./prune');
const { evaluateRetrieval } = require('./evaluate');

const vector = () => Array(768).fill(0.01);
const document = (paragraphs = ['How patients book appointments.']) => ({ id: 'booking', title: 'Booking',
  category: 'appointments', source: 'synthetic-test', paragraphs });

function fakeModel(initial = []) {
  const rows = new Map(initial.map((row) => [row.chunkId, { ...row }]));
  const calls = { updates: 0, deletes: 0 };
  const query = (result) => ({ select() { return this; }, limit() { return this; }, maxTimeMS() { return this; },
    lean() { return Promise.resolve(result); } });
  const matches = (row, filter) => Object.entries(filter).every(([key, value]) =>
    key === 'chunkId' && value?.$in ? value.$in.includes(row.chunkId) : row[key] === value);
  return { rows, calls,
    findOne(filter) { return query(rows.get(filter.chunkId) || null); },
    find(filter) { return query([...rows.values()].filter((row) => matches(row, filter))); },
    async updateOne(filter, update) {
      calls.updates++;
      const old = rows.get(filter.chunkId) || {};
      rows.set(filter.chunkId, { ...old, ...update.$set, _id: old._id || filter.chunkId });
      return { matchedCount: 1 };
    },
    async deleteOne(filter) {
      calls.deletes++;
      const row = rows.get(filter.chunkId);
      if (!row || !matches(row, filter)) return { deletedCount: 0 };
      rows.delete(filter.chunkId);
      return { deletedCount: 1 };
    } };
}

function stored(chunk) { return { ...chunk, _id: chunk.chunkId, managedCorpus: MANAGED_CORPUS,
  embeddingModel: MODEL, embedding: vector() }; }

test('default knowledge loader supports dry-run function and CLI without provider or database', async () => {
  const result = await ingest({ dryRun: true, embed: () => { throw Error('must not embed'); },
    model: { findOne() { throw Error('must not query database'); } } });
  assert.equal(result.documents, 7);
  assert.equal(result.chunks, 10);
  assert.equal(result.failed, 0);
  const output = execFileSync(process.execPath, [path.join(__dirname, 'ingest.js'), '--dry-run'],
    { encoding: 'utf8', env: { PATH: process.env.PATH } });
  const cli = JSON.parse(output);
  assert.equal(cli.mode, 'dry-run');
  assert.equal(cli.documents, 7);
  assert.equal(cli.chunks, 10);
});

test('unchanged ingestion skips embedding; changed content updates one chunk', async () => {
  const oldDoc = document();
  const model = fakeModel(buildManifest([oldDoc]).chunks.map(stored));
  let embeddings = 0;
  const embed = async () => { embeddings++; return vector(); };
  const unchanged = await ingest({ documents: [oldDoc], model, embed });
  assert.equal(unchanged.skipped, 1);
  assert.equal(embeddings, 0);
  const changed = await ingest({ documents: [document(['Updated booking instructions.'])], model, embed });
  assert.equal(changed.updated, 1);
  assert.equal(embeddings, 1);
  assert.equal(model.rows.get('booking:0').content, 'Booking\n\nUpdated booking instructions.');
});

test('legacy valid chunk receives marker without embedding', async () => {
  const doc = document();
  const row = stored(buildManifest([doc]).chunks[0]);
  delete row.managedCorpus;
  const model = fakeModel([row]);
  const result = await ingest({ documents: [doc], model, embed: () => { throw Error('must not embed'); } });
  assert.equal(result.updated, 1);
  assert.equal(model.rows.get(row.chunkId).managedCorpus, MANAGED_CORPUS);
});

test('removed and shortened documents are stale; preview writes nothing; unrelated rows remain', async () => {
  const faq = { id: 'faq', title: 'FAQ', category: 'faq', source: 'synthetic-test', paragraphs: ['One?', 'Two?'] };
  const currentFaq = { ...faq, paragraphs: ['One?'] };
  const removed = document();
  const rows = [...buildManifest([faq, removed]).chunks.map(stored),
    { ...stored(buildManifest([document(['Unrelated'])]).chunks[0]), chunkId: 'other:0', _id: 'other:0', managedCorpus: 'other-corpus' }];
  const model = fakeModel(rows);
  const preview = await pruneKnowledge({ load: () => [currentFaq], model });
  assert.deepEqual(preview.stale.map((r) => r.chunkId), ['booking:0', 'faq:1']);
  assert.equal(model.calls.deletes, 0);
  const applied = await pruneKnowledge({ apply: true, load: () => [currentFaq], model });
  assert.equal(applied.deleted, 2);
  assert.ok(model.rows.has('faq:0'));
  assert.ok(model.rows.has('other:0'));
});

test('empty, invalid and incomplete source block pruning', async () => {
  const model = fakeModel([stored(buildManifest([document()]).chunks[0])]);
  await assert.rejects(pruneKnowledge({ apply: true, load: () => [], model }), /Invalid public|empty/);
  await assert.rejects(pruneKnowledge({ apply: true, load: () => [{ id: 'bad' }], model }), /Invalid public/);
  await assert.rejects(inspectKnowledge({ documents: [document(['Changed'])], model }), /incomplete/);
  assert.equal(model.calls.deletes, 0);
});

test('failed ingestion leaves new manifest incomplete, preventing prune', async () => {
  const old = document();
  const model = fakeModel(buildManifest([old]).chunks.map(stored));
  const newer = document(['Changed']);
  const result = await ingest({ documents: [newer], model, embed: async () => { throw Error('provider down'); } });
  assert.equal(result.failed, 1);
  await assert.rejects(pruneKnowledge({ apply: true, load: () => [newer], model }), /incomplete/);
  assert.equal(model.calls.deletes, 0);
});

test('apply revalidates source and stops before deleting if it changes', async () => {
  const first = document();
  const second = document(['Changed after preview']);
  const model = fakeModel([stored(buildManifest([first]).chunks[0]),
    { ...stored(buildManifest([document(['Old obsolete'])]).chunks[0]), chunkId: 'old:0', _id: 'old:0' }]);
  let loads = 0;
  await assert.rejects(pruneKnowledge({ apply: true, load: () => (++loads === 1 ? [first] : [second]), model }), /incomplete/);
  assert.equal(model.calls.deletes, 0);
});

test('evaluation counts relevance and errors separately', async () => {
  const cases = [
    { question: 'first', relevantDocumentIds: ['a'] },
    { question: 'second', relevantDocumentIds: ['a'] },
    { question: 'unrelated', expectNoMatch: true },
    { question: 'failed', relevantDocumentIds: ['a'] },
  ];
  const answers = { first: [{ documentId: 'a' }], second: [{ documentId: 'b' }, { documentId: 'a' }], unrelated: [] };
  const report = await evaluateRetrieval({ cases, retrieve: async (question) => {
    if (question === 'failed') throw Object.assign(Error('offline'), { code: 'database_failure' });
    return answers[question];
  } });
  assert.equal(report.top1Accuracy, 0.5);
  assert.equal(report.hitRateAtK, 1);
  assert.equal(report.noMatchAccuracy, 1);
  assert.equal(report.retrievalErrors, 1);
  assert.equal(report.failedCases.length, 1);
  assert.equal(report.failedCases[0].topKHit, true);
  assert.deepEqual(report.errors, [{ case: 4, code: 'database_failure' }]);
});
