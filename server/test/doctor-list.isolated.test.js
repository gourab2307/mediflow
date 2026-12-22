const assert = require('node:assert/strict');
const { test } = require('node:test');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { loadApp } = require('./helpers/start-integration-app');
const ActivityLog = require('../models/ActivityLog');

test('admin doctor list is bounded, filtered and compatible with active doctor selection', async (t) => {
  const oldSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  t.after(() => { if (oldSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = oldSecret; });
  const app = loadApp();
  const { User, Doctor, Department } = mongoose.models;
  const adminId = new mongoose.Types.ObjectId();
  const patientId = new mongoose.Types.ObjectId();
  const departmentIds = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
  const departments = departmentIds.map((_id, index) => ({ _id, name: index ? 'Cardiology [B]' : 'General' }));
  const doctors = Array.from({ length: 26 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(), userId: new mongoose.Types.ObjectId(),
    name: index === 25 ? 'Doctor [25]' : `Doctor ${String(index).padStart(2, '0')}`,
    specialization: 'General medicine', qualification: 'MBBS', phone: `98765432${String(index).padStart(2, '0')}`,
    department: departmentIds[index % 2], experience: index, consultationFee: 500 + index,
    isActive: index !== 0, createdAt: new Date('2026-01-01'),
  }));
  const accounts = doctors.map((doctor, index) => ({ _id: doctor.userId,
    email: `doctor${index}@example.test`, name: doctor.name, role: 'doctor' }));
  t.mock.method(User, 'findById', (id) => {
    const account = String(id) === String(adminId) ? { _id: adminId, role: 'admin', isActive: true }
      : String(id) === String(patientId) ? { _id: patientId, role: 'patient', isActive: true }
        : accounts.find((entry) => String(entry._id) === String(id)) ?? null;
    const document = account ? { ...account, async save() { Object.assign(account, this); return this; } } : null;
    return { session() { return this; }, then(resolve, reject) { return Promise.resolve(document).then(resolve, reject); } };
  });
  t.mock.method(User, 'find', ({ email }) => ({ select() { return this; },
    lean: async () => accounts.filter((account) => new RegExp(email.$regex, email.$options).test(account.email)) }));
  t.mock.method(Department, 'find', ({ name }) => ({ select() { return this; },
    lean: async () => departments.filter((department) => new RegExp(name.$regex, name.$options).test(department.name)) }));
  function matches(row, filter) {
    return Object.entries(filter).every(([key, value]) => {
      if (key === '$or') return value.some((clause) => matches(row, clause));
      if (value?.$ne !== undefined) return row[key] !== value.$ne;
      if (value?.$in) return value.$in.some((candidate) => String(candidate) === String(row[key]));
      if (value?.$regex) return new RegExp(value.$regex, value.$options).test(row[key]);
      return String(row[key]) === String(value);
    });
  }
  const reads = [];
  t.mock.method(Doctor, 'find', (filter) => {
    const query = { filter, offset: null, size: null, projection: null, ordering: null,
      select(value) { this.projection = value; return this; }, sort(value) { this.ordering = value; return this; },
      skip(value) { this.offset = value; return this; }, limit(value) { this.size = value; return this; },
      populate() { assert(this.size !== null, 'populate only the requested page'); return this; },
      async lean() {
        reads.push(this);
        assert(this.projection && Number.isInteger(this.offset) && Number.isInteger(this.size));
        const [field, direction] = Object.entries(this.ordering)[0];
        return doctors.filter((row) => matches(row, filter)).sort((a, b) => {
          const left = a[field] instanceof Date ? a[field].getTime() : a[field];
          const right = b[field] instanceof Date ? b[field].getTime() : b[field];
          return (left < right ? -1 : left > right ? 1 : 0) * direction ||
            String(a._id).localeCompare(String(b._id)) * this.ordering._id;
        }).slice(this.offset, this.offset + this.size).map((row) => ({ ...row,
          userId: accounts.find((account) => String(account._id) === String(row.userId)),
          department: departments.find((department) => String(department._id) === String(row.department)) }));
      },
    };
    return query;
  });
  t.mock.method(Doctor, 'countDocuments', async (filter) => doctors.filter((row) => matches(row, filter)).length);
  t.mock.method(Doctor, 'aggregate', (pipeline) => ({ option: async ({ maxTimeMS }) => {
    assert.equal(maxTimeMS, 5000);
    const base = pipeline[0].$match;
    const expression = pipeline[3].$match.$or[0].name;
    const facet = pipeline[4].$facet;
    const rows = doctors.filter((row) => matches(row, base)).filter((row) => {
      const account = accounts.find((entry) => String(entry._id) === String(row.userId));
      const department = departments.find((entry) => String(entry._id) === String(row.department));
      const regex = new RegExp(expression.$regex, expression.$options);
      return [row.name, row.specialization, row.qualification, row.phone, account?.email, department?.name]
        .some((value) => regex.test(value ?? ''));
    });
    const [{ $skip: offset }, { $limit: size }] = facet.data.slice(1, 3);
    const [field, direction] = Object.entries(facet.data[0].$sort)[0];
    rows.sort((a, b) => (a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0) * direction ||
      String(a._id).localeCompare(String(b._id)) * facet.data[0].$sort._id);
    return [{ count: [{ total: rows.length }], data: rows.slice(offset, offset + size).map((row) => ({ ...row,
      userId: accounts.find((account) => String(account._id) === String(row.userId)),
      department: departments.find((department) => String(department._id) === String(row.department)) })) }];
  } }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); });
  const root = `http://127.0.0.1:${server.address().port}`;
  async function get(path, id = adminId) {
    const response = await fetch(root + path, { headers: id ? { Authorization: 'Bearer ' + jwt.sign({ sub: String(id) }, process.env.JWT_SECRET) } : {},
      signal: AbortSignal.timeout(5000) });
    return { status: response.status, body: await response.json() };
  }
  assert.equal((await get('/api/doctors', null)).status, 401);
  assert.equal((await get('/api/doctors', patientId)).status, 403);
  assert.equal((await get('/api/doctors/selector', patientId)).status, 403);
  assert.equal(reads.length, 0);
  const first = await get('/api/doctors');
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.pagination, { page: 1, limit: 10, total: 26, totalPages: 3 });
  assert.deepEqual(first.body.summary, { total: 26, active: 25, inactive: 1 });
  assert.equal(first.body.data.length, 10);
  assert.equal(reads.at(-1).offset, 0);
  assert.equal(reads.at(-1).size, 10);
  assert(!first.body.data[0].userId.password);
  assert.equal((await get('/api/doctors?limit=100')).body.pagination.limit, 100);
  const second = await get('/api/doctors?page=2&limit=10');
  assert.equal(second.body.data.length, 10);
  assert.equal(reads.at(-1).offset, 10);
  assert.equal((await get('/api/doctors?status=inactive')).body.pagination.total, 1);
  assert.equal((await get('/api/doctors?status=active')).body.pagination.total, 25);
  assert.equal((await get('/api/doctors?departmentId=' + departmentIds[0])).body.pagination.total, 13);
  assert.equal((await get('/api/doctors?search=%5B25%5D')).body.pagination.total, 1);
  assert.equal((await get('/api/doctors?search=doctor25%40example.test')).body.pagination.total, 1);
  assert.equal((await get('/api/doctors?search=Cardiology%20%5BB%5D')).body.pagination.total, 13);
  const sorted = await get('/api/doctors?sort=name&direction=asc&limit=100');
  assert.deepEqual(sorted.body.data.map((row) => row.name), doctors.map((row) => row.name).sort());
  const empty = await get('/api/doctors?page=99');
  assert.deepEqual(empty.body.data, []);
  assert.deepEqual(empty.body.pagination, { page: 99, limit: 10, total: 26, totalPages: 3 });
  const selector = await get('/api/doctors/selector?page=2&limit=20');
  assert.equal(selector.body.pagination.total, 25);
  assert.equal(selector.body.data.length, 5);
  assert.equal((await get('/api/doctors/selector?search=%5B25%5D')).body.data[0].name, 'Doctor [25]');
  assert.equal((await get('/api/doctors/selector?search=Doctor%2000')).body.pagination.total, 0);
  const before = reads.length;
  for (const query of ['page=0', 'page=1.5', 'limit=101', 'page=10002&limit=100', 'sort=phone',
    'direction=wrong', 'status=unknown', 'departmentId=invalid', 'page=1&page=2', 'unknown=1',
    'search=' + 'x'.repeat(81)]) assert.equal((await get('/api/doctors?' + query)).status, 400, query);
  assert.equal((await get('/api/doctors/selector?status=all')).status, 400);
  assert.equal(reads.length, before);

  t.mock.method(mongoose.connection, 'transaction', async (run) => run({}));
  t.mock.method(ActivityLog.prototype, 'save', async function ({ session }) { assert(session); return this; });
  t.mock.method(Doctor, 'findById', (id) => {
    const row = doctors.find((doctor) => String(doctor._id) === String(id));
    const query = { populated: false, session() { return this; }, populate() { this.populated = true; return this; },
      then(resolve, reject) {
        const document = row ? { ...row,
          async save() { Object.assign(row, this); return this; },
          async populate() { return this; } } : null;
        if (document && this.populated) {
          document.userId = accounts.find((account) => String(account._id) === String(row.userId));
          document.department = departments.find((department) => String(department._id) === String(row.department));
        }
        return Promise.resolve(document).then(resolve, reject);
      } };
    return query;
  });
  t.mock.method(Doctor, 'findByIdAndUpdate', async (id, updates) => {
    const row = doctors.find((doctor) => String(doctor._id) === String(id));
    Object.assign(row, updates);
    return { ...row, populate: async () => {} };
  });
  t.mock.method(Doctor, 'exists', async ({ _id, isActive }) => doctors.some((row) => String(row._id) === String(_id) && row.isActive === isActive));
  t.mock.method(Department, 'findById', (id) => ({ session: async () => departments.find((row) => String(row._id) === String(id)) }));
  t.mock.method(Department, 'findByIdAndUpdate', async (id, updates) => {
    const row = departments.find((department) => String(department._id) === String(id));
    Object.assign(row, updates);
    return { ...row, populate: async () => {} };
  });
  async function put(path, body) {
    const response = await fetch(root + path, { method: 'PUT',
      headers: { Authorization: 'Bearer ' + jwt.sign({ sub: String(adminId) }, process.env.JWT_SECRET),
        'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
    return { status: response.status, body: await response.json() };
  }
  const updatedDoctor = await put('/api/doctors/' + doctors[25]._id, { consultationFee: 750 });
  assert.equal(updatedDoctor.status, 200);
  assert.equal(doctors[25].consultationFee, 750);
  const assigned = await put('/api/departments/' + departmentIds[0], { headOfDepartment: String(doctors[25]._id) });
  assert.equal(assigned.status, 200);
  assert.equal(String(departments[0].headOfDepartment), String(doctors[25]._id));

  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async (run) => run(), endSession: async () => {},
  }));
  t.mock.method(User, 'exists', async ({ email }) => accounts.some((account) => account.email === email));
  t.mock.method(Department, 'exists', async ({ _id, isActive }) => departments.some((department) =>
    String(department._id) === String(_id) && isActive === true));
  t.mock.method(User, 'create', async ([values], { session }) => {
    assert(session);
    const account = { ...values, _id: new mongoose.Types.ObjectId(), isActive: true };
    accounts.push(account);
    return [account];
  });
  t.mock.method(Doctor, 'create', async ([values], { session }) => {
    assert(session);
    const row = { ...values, _id: new mongoose.Types.ObjectId(), isActive: true, createdAt: new Date() };
    doctors.push(row);
    return [row];
  });
  t.mock.method(User, 'findByIdAndUpdate', async (id, updates) => {
    const account = accounts.find((entry) => String(entry._id) === String(id));
    if (account) Object.assign(account, updates);
    return account;
  });
  t.mock.method(Department, 'updateMany', async () => ({ modifiedCount: 0 }));
  const bcrypt = require('bcryptjs');
  t.mock.method(bcrypt, 'hash', async () => 'synthetic-hash');
  async function mutate(method, path, body) {
    const response = await fetch(root + path, { method,
      headers: { Authorization: 'Bearer ' + jwt.sign({ sub: String(adminId) }, process.env.JWT_SECRET),
        ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(5000) });
    return { status: response.status, body: await response.json() };
  }
  const created = await mutate('POST', '/api/doctors', { name: 'New doctor', email: 'newdoctor@example.test',
    password: 'synthetic-password', specialization: 'General medicine', qualification: 'MBBS',
    experience: 4, phone: '9876543299', department: String(departmentIds[0]), consultationFee: 600 });
  assert.equal(created.status, 201);
  assert.equal((await get('/api/doctors?search=New%20doctor')).body.pagination.total, 1);
  const createdId = created.body.data._id;
  assert.equal((await mutate('DELETE', '/api/doctors/' + createdId)).status, 200);
  assert.equal((await get('/api/doctors?status=inactive')).body.pagination.total, 2);
  assert.equal((await mutate('PATCH', '/api/doctors/' + createdId + '/reactivate')).status, 200);
  assert.equal((await get('/api/doctors?status=active')).body.pagination.total, 26);
});
