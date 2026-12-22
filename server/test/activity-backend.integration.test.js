const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { startIntegrationApp } = require('./helpers/start-integration-app');

const oid = () => new mongoose.Types.ObjectId();
const at = (value) => new Date(value);

test('activity feed and audit transactions on the disposable replica set', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1' && 'Requires the dedicated local replica set.',
}, async (t) => {
  const { db, models, baseUrl } = await startIntegrationApp(t);
  const { recordActivity } = require('../activity/recordActivity');
  const { User, Patient, ActivityLog, PatientLifecycleEvent, InventoryBatchLifecycleEvent, StockMovement } = models;
  const createUser = (role) => User.create({ name: 'Dummy ' + role, email: randomUUID() + '@example.test',
    password: 'dummy-hash', role });
  const [admin, patientUser, doctorUser] = await Promise.all([
    createUser('admin'), createUser('patient'), createUser('doctor'),
  ]);
  const token = (user) => jwt.sign({ sub: user.id, role: user.role }, process.env.JWT_SECRET);
  const request = async (path, user = admin, options = {}) => {
    const response = await fetch(baseUrl + '/api' + path, { method: options.method ?? 'GET',
      headers: { ...(user ? { Authorization: 'Bearer ' + token(user) } : {}),
        ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
      body: options.body ? JSON.stringify(options.body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  const feed = (query = '', user = admin) => request('/activity-logs' + query, user);
  const same = at('2026-01-02T12:00:00.000Z');

  await t.test('merges and filters all sources before deterministic pagination', async () => {
    const patientId = oid();
    await recordActivity({ actor: patientUser, module: 'Patient', action: 'Update',
      entity: { type: 'Patient', id: patientId }, recordedAt: same });
    await PatientLifecycleEvent.create({ patient: patientId, actedBy: admin._id, action: 'Archive',
      reason: 'PRIVATE PATIENT REASON', createdAt: same, updatedAt: same });
    await InventoryBatchLifecycleEvent.create({ batch: oid(), item: oid(), actedBy: admin._id,
      action: 'Quarantine', reason: 'PRIVATE BATCH REASON', recordedAt: same });
    const operationId = 'OP-' + randomUUID().replaceAll('-', '').toUpperCase();
    await StockMovement.insertMany([0, 1].map(() => ({ movementNumber: 'MOVE-' + randomUUID(),
      item: oid(), batch: oid(), type: 'Receipt', quantity: 1, quantityBefore: 0,
      quantityAfter: 1, unitCostPaise: 10, reason: 'PRIVATE STOCK REASON', recordedBy: admin._id,
      recordedAt: same, operationId })));
    await recordActivity({ actor: admin, module: 'Clinical', action: 'DoctorUpdate',
      entity: { type: 'Doctor', id: oid() }, recordedAt: at('2026-01-01T12:00:00.000Z') });

    const first = await feed('?page=1&limit=2');
    assert.equal(first.status, 200, first.body.message);
    assert.deepEqual(first.body.pagination, { page: 1, limit: 2, total: 5, totalPages: 3 });
    const second = await feed('?page=2&limit=2');
    const third = await feed('?page=3&limit=2');
    const rows = [...first.body.data, ...second.body.data, ...third.body.data];
    assert.deepEqual(rows.map((row) => row.source), ['activityLog', 'patientLifecycle',
      'inventoryBatchLifecycle', 'stockMovement', 'activityLog']);
    assert.equal(new Set(rows.map((row) => row.id)).size, 5);
    assert.equal(rows[0].actor.name, 'Patient');
    assert.equal(rows[3].action, 'Receipt');
    assert(!JSON.stringify(rows).includes('PRIVATE'));
    assert.equal((await feed('?module=Inventory')).body.pagination.total, 2);
    assert.equal((await feed('?action=Receipt')).body.pagination.total, 1);
    assert.equal((await feed('?role=patient')).body.pagination.total, 1);
    assert.equal((await feed('?from=2026-01-02&to=2026-01-02')).body.pagination.total, 4);
    assert.equal((await feed('?search=Quarantined')).body.pagination.total, 1);
    assert.equal((await feed('?search=PRIVATE')).body.pagination.total, 0);
    assert.equal((await feed('?from=2026-02-30')).status, 400);
  });

  await t.test('read endpoint requires an active administrator', async () => {
    assert.equal((await feed('', null)).status, 401);
    assert.equal((await feed('', patientUser)).status, 403);
    assert.equal((await feed('', doctorUser)).status, 403);
    admin.isActive = false;
    await admin.save();
    assert.equal((await feed()).status, 403);
    admin.isActive = true;
    await admin.save();
    assert.equal((await feed()).status, 200);
  });

  await t.test('audit rejection rolls back a patient create; business rejection writes no audit', async () => {
    const patientCount = await Patient.countDocuments();
    const auditCount = await ActivityLog.countDocuments();
    const body = { name: 'Dummy audit rollback', age: 30, gender: 'Other', phone: '9876543210' };
    const auditCollection = ActivityLog.collection.name;
    await db.command({ collMod: auditCollection, validator: { summary: { $ne: 'Patient profile created' } } });
    try {
      assert.equal((await request('/patients', admin, { method: 'POST', body })).status, 500);
      assert.equal(await Patient.countDocuments(), patientCount);
      assert.equal(await ActivityLog.countDocuments(), auditCount);
    } finally {
      await db.command({ collMod: auditCollection, validator: {} });
    }
    const patientCollection = Patient.collection.name;
    await db.command({ collMod: patientCollection, validator: { name: { $ne: body.name } } });
    try {
      assert.equal((await request('/patients', admin, { method: 'POST', body })).status, 500);
      assert.equal(await Patient.countDocuments(), patientCount);
      assert.equal(await ActivityLog.countDocuments(), auditCount);
    } finally {
      await db.command({ collMod: patientCollection, validator: {} });
    }
    const created = await request('/patients', admin, { method: 'POST', body });
    assert.equal(created.status, 201, created.body.message);
    assert.equal(await Patient.countDocuments(), patientCount + 1);
    assert.equal(await ActivityLog.countDocuments(), auditCount + 1);
  });
});
