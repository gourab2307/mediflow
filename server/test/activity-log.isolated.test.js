const assert = require('node:assert/strict');
const { test } = require('node:test');
const mongoose = require('mongoose');
const ActivityLog = require('../models/ActivityLog');
const { prepareActivity, safeMetadata, recordActivity, ActivityValidationError } = require('../activity/recordActivity');

const actor = { _id: new mongoose.Types.ObjectId(), role: 'admin', isActive: true };
const entity = { type: 'InventoryBatch', id: new mongoose.Types.ObjectId() };
const input = () => ({ actor, module: 'Inventory', action: 'Quarantine', entity,
  metadata: { quantity: 2, outcome: 'Success' }, recordedAt: new Date('2026-01-02T00:00:00Z') });

test('activity catalog creates a fixed safe summary and validates actor, entity and timestamp', async () => {
  const value = prepareActivity(input());
  assert.equal(value.summary, 'Inventory batch quarantined');
  assert.equal(value.actorRole, 'admin');
  assert.equal(value.entityType, 'InventoryBatch');
  assert.equal(value.recordedAt.toISOString(), '2026-01-02T00:00:00.000Z');
  await new ActivityLog(value).validate();
  for (const change of [
    { actor: { ...actor, isActive: false } }, { actor: { ...actor, role: 'visitor' } },
    { actor: { ...actor, _id: 'bad' } }, { module: 'Unknown' }, { action: 'FreeText' },
    { entity: { type: 'Patient', id: entity.id } }, { entity: { type: entity.type, id: 'bad' } },
    { recordedAt: new Date(NaN) },
  ]) assert.throws(() => prepareActivity({ ...input(), ...change }), ActivityValidationError);
});

test('metadata accepts only bounded typed aggregate fields and rejects secrets or patient details', () => {
  assert.deepEqual(safeMetadata({ count: 0, quantity: 1, amountPaise: Number.MAX_SAFE_INTEGER,
    outcome: 'Success', status: 'Quarantined' }),
  { count: 0, quantity: 1, amountPaise: Number.MAX_SAFE_INTEGER, outcome: 'Success', status: 'Quarantined' });
  for (const metadata of [
    { password: 'secret' }, { token: 'secret' }, { consultationNotes: 'private' },
    { patientName: 'private' }, { email: 'private' }, { nested: { a: 1 } },
    { amountPaise: -1 }, { count: 1.5 }, { quantity: Number.MAX_SAFE_INTEGER + 1 },
    { outcome: 'private' }, { status: 'private' }, [], null,
    JSON.parse('{"__proto__":{"admin":true}}'),
  ]) assert.throws(() => safeMetadata(metadata), ActivityValidationError);
  const source = { count: 1 };
  const result = safeMetadata(source);
  source.count = 2;
  assert.equal(result.count, 1);
});

test('model validation rejects direct free-text summaries and metadata bypass attempts', async () => {
  const value = prepareActivity(input());
  await assert.rejects(new ActivityLog({ ...value, summary: 'Patient private detail' }).validate(), /summary/);
  await assert.rejects(new ActivityLog({ ...value, action: 'Arbitrary' }).validate(), /action/);
  await assert.rejects(new ActivityLog({ ...value, metadata: { password: 'secret' } }).validate(), /StrictModeError/);
  assert.throws(() => new ActivityLog({ ...value, password: 'secret' }), /strict mode/);
  const indexes = ActivityLog.schema.indexes().map(([fields]) => fields);
  for (const fields of [{ recordedAt: -1, _id: -1 }, { module: 1, recordedAt: -1, _id: -1 },
    { actor: 1, recordedAt: -1, _id: -1 }, { entityType: 1, entityId: 1, recordedAt: -1, _id: -1 }]) {
    assert.ok(indexes.some((index) => JSON.stringify(index) === JSON.stringify(fields)));
  }
});

test('recording passes the caller transaction session and never persists rejected input', async (t) => {
  const session = { marker: 'synthetic-session' };
  let saves = 0;
  t.mock.method(ActivityLog.prototype, 'save', async function (options) {
    saves++;
    assert.equal(options.session, session);
    assert.equal(this.summary, 'Inventory batch quarantined');
    assert.deepEqual(this.metadata.toObject(), { quantity: 2, outcome: 'Success' });
    return this;
  });
  const document = await recordActivity(input(), { session });
  assert.equal(document.actor.toString(), actor._id.toString());
  assert.equal(saves, 1);
  await assert.rejects(recordActivity({ ...input(), metadata: { token: 'private' } }, { session }), ActivityValidationError);
  assert.equal(saves, 1);
});

test('application model write operations reject changes to recorded events', async () => {
  const id = new mongoose.Types.ObjectId();
  await assert.rejects(ActivityLog.updateOne({ _id: id }, { $set: { summary: 'changed' } }), /append-only/);
  await assert.rejects(ActivityLog.deleteOne({ _id: id }), /append-only/);
  await assert.rejects(ActivityLog.findOneAndUpdate({ _id: id }, { $set: { summary: 'changed' } }), /append-only/);
});
