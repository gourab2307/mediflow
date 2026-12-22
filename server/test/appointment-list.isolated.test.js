const assert = require('node:assert/strict');
const { test } = require('node:test');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const ActivityLog = require('../models/ActivityLog');
const { loadApp } = require('./helpers/start-integration-app');

test('shared appointment list is bounded and remains scoped to each authenticated role', async (t) => {
  const oldSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  t.after(() => { if (oldSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = oldSecret; });
  const app = loadApp();
  const { User, Patient, Doctor, Appointment } = mongoose.models;
  const [adminId, patientAUser, patientBUser, doctorAUser, doctorBUser] =
    Array.from({ length: 5 }, () => new mongoose.Types.ObjectId());
  const patients = [
    { _id: new mongoose.Types.ObjectId(), userId: patientAUser, name: 'Patient [A]', age: 30, gender: 'Other', phone: '9876543210' },
    { _id: new mongoose.Types.ObjectId(), userId: patientBUser, name: 'Patient B', age: 31, gender: 'Female', phone: '9876543211' },
  ];
  const doctors = [
    { _id: new mongoose.Types.ObjectId(), userId: doctorAUser, name: 'Doctor [A]', specialization: 'General', isActive: true },
    { _id: new mongoose.Types.ObjectId(), userId: doctorBUser, name: 'Doctor B', specialization: 'General', isActive: true },
  ];
  const departments = [{ _id: new mongoose.Types.ObjectId(), name: 'General' }];
  const appointments = Array.from({ length: 25 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(), patient: patients[index % 2]._id, doctor: doctors[index % 2]._id,
    department: departments[0]._id, appointmentDate: new Date(index < 13 ? '2026-12-25T00:00:00.000Z' : '2026-12-26T00:00:00.000Z'),
    startTime: `${String(9 + index % 8).padStart(2, '0')}:00`, endTime: '18:00',
    type: 'In-Person', status: index % 3 === 0 ? 'Pending' : 'Confirmed', reason: 'Synthetic visit',
    cancellationReason: '', consultationNotes: '',
  }));
  const users = new Map([
    [String(adminId), { _id: adminId, role: 'admin', isActive: true }],
    [String(patientAUser), { _id: patientAUser, role: 'patient', isActive: true }],
    [String(patientBUser), { _id: patientBUser, role: 'patient', isActive: true }],
    [String(doctorAUser), { _id: doctorAUser, role: 'doctor', isActive: true }],
    [String(doctorBUser), { _id: doctorBUser, role: 'doctor', isActive: true }],
  ]);
  t.mock.method(User, 'findById', async (id) => users.get(String(id)) ?? null);
  t.mock.method(Patient, 'findOne', ({ userId }) => ({ select() { return this; },
    then(resolve, reject) { return Promise.resolve(patients.find((row) => String(row.userId) === String(userId))).then(resolve, reject); } }));
  t.mock.method(Doctor, 'findOne', ({ userId }) => ({ select() { return this; },
    then(resolve, reject) { return Promise.resolve(doctors.find((row) => String(row.userId) === String(userId))).then(resolve, reject); } }));
  const matches = (row, filter) => Object.entries(filter).every(([key, value]) => {
    if (value?.$gte && value?.$lt) return row[key] >= value.$gte && row[key] < value.$lt;
    return String(row[key]) === String(value);
  });
  const withRelations = (row) => ({ ...row,
    patient: patients.find((entry) => String(entry._id) === String(row.patient)),
    doctor: doctors.find((entry) => String(entry._id) === String(row.doctor)),
    department: departments[0] });
  function sorted(rows, ordering) {
    return rows.sort((a, b) => {
      for (const [field, direction] of Object.entries(ordering)) {
        const left = a[field] instanceof Date ? a[field].getTime() : a[field];
        const right = b[field] instanceof Date ? b[field].getTime() : b[field];
        const comparison = field === '_id' ? String(left).localeCompare(String(right)) : left < right ? -1 : left > right ? 1 : 0;
        if (comparison) return comparison * direction;
      }
      return 0;
    });
  }
  const reads = [];
  t.mock.method(Appointment, 'find', (filter) => ({
    projection: null, ordering: null, offset: null, size: null,
    select(value) { this.projection = value; return this; }, sort(value) { this.ordering = value; return this; },
    skip(value) { this.offset = value; return this; }, limit(value) { this.size = value; return this; },
    populate() { assert(this.size !== null, 'populate after limiting the page'); return this; },
    async lean() {
      reads.push(this);
      assert(this.projection && Number.isInteger(this.offset) && Number.isInteger(this.size));
      return sorted(appointments.filter((row) => matches(row, filter)), this.ordering)
        .slice(this.offset, this.offset + this.size).map(withRelations);
    },
  }));
  t.mock.method(Appointment, 'countDocuments', async (filter) => appointments.filter((row) => matches(row, filter)).length);
  t.mock.method(Appointment, 'aggregate', (pipeline) => ({ option: async ({ maxTimeMS }) => {
    assert.equal(maxTimeMS, 5000);
    if (pipeline[1].$group) {
      const counts = new Map();
      for (const row of appointments.filter((entry) => matches(entry, pipeline[0].$match))) {
        counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
      }
      return [...counts].map(([_id, count]) => ({ _id, count }));
    }
    const expression = pipeline[4].$match.$or[0]['patientRecord.name'];
    const regex = new RegExp(expression.$regex, expression.$options);
    const rows = appointments.filter((row) => matches(row, pipeline[0].$match)).map(withRelations)
      .filter((row) => [row.patient.name, row.doctor.name, row.department.name].some((value) => regex.test(value)));
    const facet = pipeline[5].$facet;
    const page = sorted(rows, facet.data[0].$sort).slice(facet.data[1].$skip,
      facet.data[1].$skip + facet.data[2].$limit);
    return [{ count: [{ total: rows.length }], data: page }];
  } }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); });
  const root = `http://127.0.0.1:${server.address().port}`;
  async function request(path, id, method = 'GET', body) {
    const response = await fetch(root + path, { method, headers: id ? {
      Authorization: 'Bearer ' + jwt.sign({ sub: String(id) }, process.env.JWT_SECRET),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    } : {}, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(5000) });
    return { status: response.status, body: await response.json() };
  }
  assert.equal((await request('/api/appointments', null)).status, 401);
  const admin = await request('/api/appointments', adminId);
  assert.equal(admin.status, 200);
  assert.deepEqual(admin.body.pagination, { page: 1, limit: 10, total: 25, totalPages: 3 });
  assert.deepEqual(admin.body.summary, { total: 25, Pending: 9, Confirmed: 16, Completed: 0, Cancelled: 0, Rejected: 0 });
  assert.equal(admin.body.data.length, 10);
  assert.equal(reads.at(-1).size, 10);
  assert.equal((await request('/api/appointments?limit=100', adminId)).body.pagination.limit, 100);
  assert.equal((await request('/api/appointments?page=2&limit=10', adminId)).body.data.length, 10);
  assert.equal(reads.at(-1).offset, 10);
  const patient = await request('/api/appointments', patientAUser);
  assert.equal(patient.status, 200);
  assert.equal(patient.body.pagination.total, 13);
  assert(patient.body.data.every((row) => !('patient' in row) && !('consultationNotes' in row)));
  const doctor = await request('/api/appointments', doctorBUser);
  assert.equal(doctor.status, 200);
  assert.equal(doctor.body.pagination.total, 12);
  assert(doctor.body.data.every((row) => String(row.doctor._id) === String(doctors[1]._id)));
  assert.equal((await request('/api/appointments?patientId=' + patients[1]._id, patientAUser)).status, 400);
  assert.equal((await request('/api/appointments?doctorId=' + doctors[0]._id, doctorBUser)).status, 400);
  assert.equal((await request('/api/appointments?patientId=' + patients[0]._id, doctorBUser)).body.pagination.total, 0);
  assert.equal((await request('/api/appointments?doctorId=' + doctors[1]._id, patientAUser)).body.pagination.total, 0);
  assert.equal((await request('/api/appointments?status=Pending', adminId)).body.pagination.total, 9);
  assert.equal((await request('/api/appointments?date=2026-12-25', adminId)).body.pagination.total, 13);
  assert.equal((await request('/api/appointments?date=2026-12-26', adminId)).body.pagination.total, 12);
  assert.equal((await request('/api/appointments?search=%5BA%5D', adminId)).body.pagination.total, 13);
  assert.equal((await request('/api/appointments?search=Doctor%20B', adminId)).body.pagination.total, 12);
  assert.equal((await request('/api/appointments?departmentId=' + departments[0]._id, adminId)).body.pagination.total, 25);
  const ordered = await request('/api/appointments?sort=appointmentDate&direction=asc&limit=100', adminId);
  assert.deepEqual(ordered.body.data.map((row) => row._id), sorted([...appointments],
    { appointmentDate: 1, startTime: 1, _id: 1 }).map((row) => String(row._id)));
  assert.deepEqual((await request('/api/appointments?page=99', adminId)).body.data, []);
  const empty = await request('/api/appointments?search=nobody', adminId);
  assert.deepEqual(empty.body.pagination, { page: 1, limit: 10, total: 0, totalPages: 0 });
  assert.equal(empty.body.summary.total, 25);
  const beforeInvalid = reads.length;
  for (const query of ['page=0', 'page=1.5', 'limit=101', 'page=10002&limit=100', 'page=1&page=2',
    'status=Unknown', 'status=', 'type=', 'date=2026-02-30', 'date=2026-12-25T00:00:00Z', 'doctorId=bad', 'doctorId=', 'sort=patient',
    'direction=wrong', 'unknown=1', 'search=' + 'x'.repeat(81)]) {
    assert.equal((await request('/api/appointments?' + query, adminId)).status, 400, query);
  }
  assert.equal(reads.length, beforeInvalid);
  assert.equal((await request('/api/appointments/' + appointments[0]._id + '/status', adminId, 'PATCH',
    { status: 'Invalid' })).status, 400);
  t.mock.method(Appointment, 'findById', async (id) => appointments.find((row) => String(row._id) === String(id)));
  t.mock.method(mongoose.connection, 'transaction', async (run) => run({}));
  t.mock.method(ActivityLog.prototype, 'save', async function ({ session }) { assert(session); return this; });
  t.mock.method(Appointment, 'findOneAndUpdate', async (filter, update) => {
    const row = appointments.find((entry) => String(entry._id) === String(filter._id) && entry.status === filter.status);
    if (!row) return null;
    Object.assign(row, update.$set);
    return { ...withRelations(row), populate: async () => {} };
  });
  const changed = await request('/api/appointments/' + appointments[0]._id + '/status', adminId, 'PATCH', { status: 'Confirmed' });
  assert.equal(changed.status, 200);
  assert.equal((await request('/api/appointments?status=Pending', adminId)).body.pagination.total, 8);
});
