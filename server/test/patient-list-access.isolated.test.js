const assert = require('node:assert/strict');
const { test } = require('node:test');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const ActivityLog = require('../models/ActivityLog');
const PatientLifecycleEvent = require('../models/PatientLifecycleEvent');
const { loadApp } = require('./helpers/start-integration-app');

test('admin patient list is isolated from patients and doctors; doctor workspace remains appointment-scoped', async (t) => {
  const previousSecret = process.env.JWT_SECRET;
  const previousOrigins = process.env.CORS_ORIGINS;
  const secret = randomBytes(32).toString('hex');
  process.env.JWT_SECRET = secret;
  process.env.CORS_ORIGINS = 'http://localhost:5173';
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
    if (previousOrigins === undefined) delete process.env.CORS_ORIGINS;
    else process.env.CORS_ORIGINS = previousOrigins;
  });

  const app = loadApp();
  const { User, Patient, Doctor, Appointment } = mongoose.models;
  const ids = Array.from({ length: 7 }, () => new mongoose.Types.ObjectId());
  const [adminId, patientUserId, doctorAUserId, doctorBUserId, doctorAId, doctorBId, patientAId] = ids;
  const patientBId = new mongoose.Types.ObjectId();
  const users = new Map([
    [String(adminId), { _id: adminId, role: 'admin', isActive: true }],
    [String(patientUserId), { _id: patientUserId, role: 'patient', isActive: true }],
    [String(doctorAUserId), { _id: doctorAUserId, role: 'doctor', isActive: true }],
    [String(doctorBUserId), { _id: doctorBUserId, role: 'doctor', isActive: true }],
  ]);
  t.mock.method(User, 'findById', async (id) => users.get(String(id)) ?? null);

  const patients = [
    { _id: patientAId, name: 'Synthetic A patient', age: 30, gender: 'Other', phone: '9876543210', isArchived: false,
      createdAt: new Date('2026-01-01') },
    { _id: patientBId, name: 'Synthetic B patient', age: 40, gender: 'Female', phone: '9876543211', isArchived: true,
      createdAt: new Date('2026-01-02') },
    { _id: new mongoose.Types.ObjectId(), name: 'Legacy [1] patient', age: 35, gender: 'Female', phone: '9876543212',
      createdAt: new Date('2026-01-03') },
    { _id: new mongoose.Types.ObjectId(), name: 'Synthetic C patient', age: 32, gender: 'Male', phone: '9876543213',
      isArchived: false, createdAt: new Date('2026-01-03') },
  ];
  const filtered = (filter) => patients.filter((row) =>
    (filter.isArchived === undefined || (filter.isArchived === true ? row.isArchived === true : row.isArchived !== true)) &&
    (!filter.gender || row.gender === filter.gender) &&
    (!filter.$or || filter.$or.some((clause) => {
      const [field, expression] = Object.entries(clause)[0];
      return new RegExp(expression.$regex, expression.$options).test(row[field]);
    })));
  const queries = [];
  const patientFind = t.mock.method(Patient, 'find', (filter) => {
    const query = { filter, projection: null, ordering: null, offset: null, size: null,
      select(value) { this.projection = value; return this; },
      sort(value) { this.ordering = value; return this; },
      skip(value) { this.offset = value; return this; },
      limit(value) { this.size = value; return this; },
      async lean() {
        queries.push(this);
        assert(this.projection?.includes('phone'));
        assert(Number.isInteger(this.offset) && Number.isInteger(this.size));
        const [[field, direction]] = Object.entries(this.ordering);
        return filtered(filter).sort((a, b) => {
          const left = a[field] instanceof Date ? a[field].getTime() : a[field];
          const right = b[field] instanceof Date ? b[field].getTime() : b[field];
          const order = left < right ? -1 : left > right ? 1 : 0;
          return order ? order * direction : String(a._id).localeCompare(String(b._id)) * this.ordering._id;
        }).slice(this.offset, this.offset + this.size);
      },
    };
    return query;
  });
  t.mock.method(Patient, 'countDocuments', async (filter) => filtered(filter).length);

  const doctorProfiles = new Map([
    [String(doctorAUserId), { _id: doctorAId, userId: doctorAUserId, isActive: true }],
    [String(doctorBUserId), { _id: doctorBId, userId: doctorBUserId, isActive: true }],
  ]);
  t.mock.method(Doctor, 'findOne', ({ userId }) => {
    const profile = doctorProfiles.get(String(userId)) ?? null;
    return { select() { return this; }, session() { return this; }, maxTimeMS() { return this; },
      lean() { return Promise.resolve(profile); }, then(resolve, reject) { return Promise.resolve(profile).then(resolve, reject); } };
  });
  t.mock.method(mongoose.connection, 'transaction', async (callback) => callback({}));
  const visitRows = new Map([
    [String(doctorAId), { _id: patientAId, patient: patients[0], totalAppointments: 1,
      completedConsultations: 0, upcomingActiveAppointments: 1, latestCompletedAppointmentDate: null }],
    [String(doctorBId), { _id: patientBId, patient: patients[1], totalAppointments: 1,
      completedConsultations: 1, upcomingActiveAppointments: 0, latestCompletedAppointmentDate: null }],
  ]);
  t.mock.method(Appointment, 'aggregate', (pipeline) => {
    const { doctor, patient } = pipeline[0].$match;
    const row = visitRows.get(String(doctor));
    const matches = row && (patient?._id === undefined || String(patient) === String(row._id));
    const result = pipeline.some((stage) => stage.$facet)
      ? [{ count: matches ? [{ total: 1 }] : [], data: matches ? [row] : [] }]
      : matches ? [row] : [];
    return { session() { return this; }, option() { return Promise.resolve(result); } };
  });

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); });
  const root = 'http://127.0.0.1:' + server.address().port;
  const token = (id) => jwt.sign({ sub: String(id) }, secret, { expiresIn: '1h' });
  async function get(path, id) {
    const response = await fetch(root + path, {
      headers: id ? { Authorization: 'Bearer ' + token(id) } : {}, signal: AbortSignal.timeout(5000),
    });
    return { status: response.status, body: await response.json() };
  }

  assert.equal((await get('/api/patients')).status, 401);
  assert.equal((await get('/api/patients', patientUserId)).status, 403);
  assert.equal((await get('/api/patients', doctorAUserId)).status, 403);
  assert.equal((await get('/api/patients?status=all', doctorAUserId)).status, 403);
  assert.equal(patientFind.mock.callCount(), 0, 'rejected roles must not query the administrative list');

  const active = await get('/api/patients', adminId);
  assert.equal(active.status, 200);
  assert.equal(active.body.pagination.limit, 10);
  assert.equal(active.body.pagination.total, 3);
  assert.deepEqual(active.body.summary, { total: 4, active: 3, archived: 1 });
  assert.deepEqual(active.body.data.map((row) => row.name), patients.filter((row) => row.isArchived !== true)
    .sort((a, b) => b.createdAt - a.createdAt || String(b._id).localeCompare(String(a._id)))
    .map((row) => row.name));
  const all = await get('/api/patients?status=all', adminId);
  assert.equal(all.status, 200);
  assert.equal(all.body.pagination.total, 4);
  const archived = await get('/api/patients?status=archived', adminId);
  assert.equal(archived.status, 200);
  assert.deepEqual(archived.body.data.map((row) => row.name), ['Synthetic B patient']);
  assert.equal(patientFind.mock.callCount(), 3);

  const page = await get('/api/patients?status=all&page=2&limit=2', adminId);
  assert.equal(page.status, 200);
  assert.deepEqual(page.body.pagination, { page: 2, limit: 2, total: 4, totalPages: 2 });
  assert.equal(queries.at(-1).offset, 2);
  assert.equal(queries.at(-1).size, 2);
  assert.equal((await get('/api/patients?limit=100', adminId)).body.pagination.limit, 100);
  assert.deepEqual((await get('/api/patients?status=active&gender=Female&search=%5B1%5D', adminId)).body.data
    .map((row) => row.name), ['Legacy [1] patient']);
  assert.equal((await get('/api/patients?status=active&search=%5B1%5D', adminId)).body.pagination.total, 1);
  assert.deepEqual((await get('/api/patients?status=all&sort=name&direction=asc', adminId)).body.data
    .map((row) => row.name), patients.map((row) => row.name).sort());
  assert.deepEqual((await get('/api/patients?page=99', adminId)).body.pagination,
    { page: 99, limit: 10, total: 3, totalPages: 1 });
  assert.equal((await get('/api/patients?page=99', adminId)).body.data.length, 0);
  const empty = await get('/api/patients?search=not-present', adminId);
  assert.deepEqual(empty.body.pagination, { page: 1, limit: 10, total: 0, totalPages: 0 });
  assert.deepEqual(empty.body.data, []);
  assert.deepEqual(empty.body.summary, { total: 4, active: 3, archived: 1 });
  const beforeInvalid = patientFind.mock.callCount();
  for (const query of ['page=0', 'page=-1', 'page=1.5', 'limit=101', 'limit=0', 'page=10002&limit=100',
    'sort=phone', 'direction=sideways', 'gender=Unknown', 'status=wrong', 'page=1&page=2', 'unknown=1',
    'search=' + 'x'.repeat(81)]) {
    assert.equal((await get('/api/patients?' + query, adminId)).status, 400, query);
  }
  assert.equal(patientFind.mock.callCount(), beforeInvalid, 'invalid requests must not query patients');

  const aList = await get('/api/doctor/patients', doctorAUserId);
  assert.equal(aList.status, 200);
  assert.deepEqual(aList.body.data.map((row) => row.name), ['Synthetic A patient']);
  assert.equal((await get('/api/doctor/patients/' + patientBId, doctorAUserId)).status, 404);
  assert.equal((await get('/api/doctor/patients/' + patientBId + '/history', doctorAUserId)).status, 404);
  const bList = await get('/api/doctor/patients', doctorBUserId);
  assert.equal(bList.status, 200);
  assert.deepEqual(bList.body.data.map((row) => row.name), ['Synthetic B patient']);
  assert.equal((await get('/api/doctor/patients/' + patientAId, doctorBUserId)).status, 404);
  assert.equal(patientFind.mock.callCount(), beforeInvalid, 'doctor reads must use the scoped workspace route');

  t.mock.method(ActivityLog.prototype, 'save', async function ({ session }) { assert(session); return this; });
  t.mock.method(Patient, 'create', async ([values], { session }) => {
    assert(session);
    const document = new Patient(values);
    await document.validate();
    patients.push(document.toObject());
    return [document];
  });
  t.mock.method(Patient, 'findById', (id) => ({
    session() { return this; },
    lean() { return Promise.resolve(patients.find((row) => String(row._id) === String(id)) ?? null); },
    then(resolve, reject) { return this.lean().then(resolve, reject); },
  }));
  t.mock.method(Patient, 'findByIdAndUpdate', async (id, update) => {
    const row = patients.find((candidate) => String(candidate._id) === String(id));
    if (!row) return null;
    Object.assign(row, update.$set);
    for (const field of Object.keys(update.$unset ?? {})) delete row[field];
    return row;
  });
  t.mock.method(Patient, 'updateOne', async (filter) => {
    patients.find((row) => String(row._id) === String(filter._id)).bookingVersion = 1;
    return { matchedCount: 1 };
  });
  t.mock.method(Appointment, 'countDocuments', () => ({ session: async () => 0 }));
  t.mock.method(PatientLifecycleEvent, 'create', async ([event], { session }) => {
    assert(session);
    assert(['Archive', 'Reactivate'].includes(event.action));
    return [event];
  });
  async function mutate(method, path, body) {
    const response = await fetch(root + path, { method,
      headers: { Authorization: 'Bearer ' + token(adminId), 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
    return { status: response.status, body: await response.json() };
  }
  const created = await mutate('POST', '/api/patients', { name: 'New patient', age: 25,
    gender: 'Other', phone: '9876543214' });
  assert.equal(created.status, 201);
  const createdId = created.body.data._id;
  assert.equal((await mutate('PUT', '/api/patients/' + createdId, { name: 'Updated patient' })).status, 200);
  assert.equal((await mutate('DELETE', '/api/patients/' + createdId, {})).status, 200);
  assert.equal((await get('/api/patients?status=archived&search=Updated', adminId)).body.pagination.total, 1);
  assert.equal((await mutate('PATCH', '/api/patients/' + createdId + '/reactivate', {})).status, 200);
  assert.equal((await get('/api/patients?status=active&search=Updated', adminId)).body.pagination.total, 1);
});
