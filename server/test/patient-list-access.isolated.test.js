const assert = require('node:assert/strict');
const { test } = require('node:test');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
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
    { _id: patientAId, name: 'Synthetic A patient', age: 30, gender: 'Other', phone: 'synthetic-a', isArchived: false },
    { _id: patientBId, name: 'Synthetic B patient', age: 40, gender: 'Female', phone: 'synthetic-b', isArchived: true },
  ];
  const patientFind = t.mock.method(Patient, 'find', async (filter) =>
    filter.isArchived?.$ne === true ? patients.filter((row) => !row.isArchived)
      : filter.isArchived === true ? patients.filter((row) => row.isArchived) : patients);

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
  assert.deepEqual(active.body.data.map((row) => row.name), ['Synthetic A patient']);
  const all = await get('/api/patients?status=all', adminId);
  assert.equal(all.status, 200);
  assert.deepEqual(all.body.data.map((row) => row.name), ['Synthetic A patient', 'Synthetic B patient']);
  const archived = await get('/api/patients?status=archived', adminId);
  assert.equal(archived.status, 200);
  assert.deepEqual(archived.body.data.map((row) => row.name), ['Synthetic B patient']);
  assert.equal(patientFind.mock.callCount(), 3);

  const aList = await get('/api/doctor/patients', doctorAUserId);
  assert.equal(aList.status, 200);
  assert.deepEqual(aList.body.data.map((row) => row.name), ['Synthetic A patient']);
  assert.equal((await get('/api/doctor/patients/' + patientBId, doctorAUserId)).status, 404);
  assert.equal((await get('/api/doctor/patients/' + patientBId + '/history', doctorAUserId)).status, 404);
  const bList = await get('/api/doctor/patients', doctorBUserId);
  assert.equal(bList.status, 200);
  assert.deepEqual(bList.body.data.map((row) => row.name), ['Synthetic B patient']);
  assert.equal((await get('/api/doctor/patients/' + patientAId, doctorBUserId)).status, 404);
  assert.equal(patientFind.mock.callCount(), 3, 'doctor reads must use the scoped workspace route');
});
