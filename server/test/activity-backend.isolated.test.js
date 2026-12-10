const assert = require('node:assert/strict');
const { test } = require('node:test');
const { once } = require('node:events');
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const ActivityLog = require('../models/ActivityLog');
const { readFilters, activityPipeline, ActivityQueryError } = require('../activity/readActivity');
const { recordMutation } = require('../activity/recordMutation');
const router = require('../routes/activityLogs');

test('query validation enforces UTC days, bounded pagination and safe filters', () => {
  const filters = readFilters({ page: '2', limit: '5', module: 'Inventory', action: 'Issue', role: 'admin',
    from: '2026-01-01', to: '2026-01-31', search: 'stock' });
  assert.equal(filters.start.toISOString(), '2026-01-01T00:00:00.000Z');
  assert.equal(filters.end.toISOString(), '2026-01-31T00:00:00.000Z');
  for (const query of [{ page: '0' }, { limit: '101' }, { from: '2026-02-30' },
    { from: '2026-02-01', to: '2026-01-01' }, { role: 'visitor' }, { module: 'Private' },
    { search: 'x'.repeat(81) }, { token: 'secret' }, { page: ['1', '2'] }]) {
    assert.throws(() => readFilters(query), ActivityQueryError);
  }
});

test('merged query groups multi-batch stock operations, filters before pagination and sorts deterministically', () => {
  const pipeline = activityPipeline(readFilters({ page: '2', limit: '5', module: 'Inventory',
    action: 'Issue', role: 'admin', from: '2026-01-01', to: '2026-01-31', search: 'stock' }));
  assert.deepEqual(pipeline.filter((stage) => stage.$unionWith).map((stage) => stage.$unionWith.coll),
    ['patientlifecycleevents', 'inventorybatchlifecycleevents', 'stockmovements']);
  const stock = pipeline.find((stage) => stage.$unionWith?.coll === 'stockmovements').$unionWith.pipeline;
  assert.ok(stock.some((stage) => stage.$group?._id === '$operationId'));
  const facet = pipeline.at(-1).$facet;
  assert.deepEqual(facet.data[0].$sort, { timestamp: -1, sourceOrder: 1, sourceId: -1 });
  assert.deepEqual(facet.data[1], { $skip: 5 });
  assert.ok(pipeline.findIndex((stage) => stage.$match?.module === 'Inventory') < pipeline.length - 1);
  assert.equal(pipeline.find((stage) => stage.$match?.timestamp).$match.timestamp.$lt.toISOString(),
    '2026-02-01T00:00:00.000Z');
  const serialized = JSON.stringify(pipeline);
  assert.doesNotMatch(serialized, /reason|password|token|consultationNotes|phone|email/);
});

test('endpoint requires administrator and returns paginated safe records', async (t) => {
  const oldSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'isolated-activity-secret';
  t.after(() => { if (oldSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = oldSecret; });
  const ids = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
  let role = 'doctor';
  t.mock.method(User, 'findById', async () => ({ _id: ids[0], role, isActive: true }));
  let reads = 0;
  t.mock.method(ActivityLog, 'aggregate', () => ({ option: async () => {
    reads++;
    return [{ data: [{ id: 'activityLog:' + ids[1], module: 'Clinical', action: 'DoctorUpdate',
      summary: 'Doctor profile updated', timestamp: new Date('2026-01-01T00:00:00Z'),
      actor: { id: ids[0], name: 'Admin', role: 'admin' } }], count: [{ total: 1 }] }];
  } }));
  const server = express().use('/api/activity-logs', router).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/api/activity-logs';
  const token = jwt.sign({ sub: ids[0].toString(), role: 'admin' }, process.env.JWT_SECRET);
  const request = (url, bearer = token) => fetch(url, { headers: bearer ? { Authorization: 'Bearer ' + bearer } : {} });
  assert.equal((await request(base, null)).status, 401);
  assert.equal((await request(base)).status, 403);
  assert.equal(reads, 0);
  role = 'admin';
  assert.equal((await request(base + '?page=0')).status, 400);
  const response = await request(base + '?module=Clinical');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.pagination.total, 1);
  assert.equal(body.data[0].summary, 'Doctor profile updated');
  assert.equal(reads, 1);
});

test('audit failure propagates within the caller session so a transaction can roll back', async (t) => {
  const actor = { _id: new mongoose.Types.ObjectId(), role: 'admin' };
  const entityId = new mongoose.Types.ObjectId();
  const session = { id: 'transaction' };
  t.mock.method(ActivityLog.prototype, 'save', async function (options) {
    assert.equal(options.session, session);
    throw new Error('audit insert failed');
  });
  await assert.rejects(recordMutation(actor, 'Patient', 'Create', 'Patient', entityId, session), /audit insert failed/);
});
