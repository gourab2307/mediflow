const assert = require('node:assert/strict');
const { test } = require('node:test');
const mongoose = require('mongoose');
const Department = require('../models/Department');
const Doctor = require('../models/Doctor');
const DoctorAvailability = require('../models/DoctorAvailability');
const User = require('../models/User');
const { normalizeIndianMobile } = require('../validation/indianMobile');
const { targets, profileFor, planSeed, validateProfiles, main } = require('../scripts/seedDemoHospital');

test('fictional catalogue has 10 departments, 28 unique valid doctor and schedule profiles', async () => {
  validateProfiles();
  assert.equal(targets.length, 10);
  assert.equal(targets.reduce((sum, row) => sum + row[1], 0), 28);
  const names = new Set();
  const emails = new Set();
  for (const department of targets) for (let index = 0; index < department[1]; index++) {
    const profile = profileFor(department, index);
    names.add(profile.name); emails.add(profile.email);
    assert.equal(normalizeIndianMobile(profile.phone), profile.phone);
    assert.match(profile.name, /\(Demo\)$/);
    assert.match(profile.email, /@example\.test$/);
    assert.equal(profile.weeklyHours.length, 7);
    assert.ok(profile.consultationFee >= 400 && profile.consultationFee <= 1500);
    await new Doctor({ userId: new mongoose.Types.ObjectId(), department: new mongoose.Types.ObjectId(),
      ...profile }).validate();
    await new DoctorAvailability({ doctor: new mongoose.Types.ObjectId(), timezone: 'UTC',
      slotDurationMinutes: 30, weeklyHours: profile.weeklyHours }).validate();
  }
  assert.equal(names.size, 28);
  assert.equal(emails.size, 28);
});

test('planning counts existing doctors, creates only deficits and is idempotent', () => {
  const departments = [{ _id: 'cardiology-id', name: 'Cardiology', isActive: true },
    { _id: 'medicine-id', name: 'General Medicine', isActive: true }];
  const doctors = [{ department: 'cardiology-id' }, { department: 'cardiology-id' },
    { department: 'medicine-id' }];
  const users = [{ email: profileFor(targets[0], 0).email }];
  const plan = planSeed(departments, doctors, users);
  assert.equal(plan.find((row) => row.name === 'Cardiology').create.length, 1);
  assert.equal(plan.find((row) => row.name === 'Cardiology').needsHead, true);
  assert.notEqual(plan.find((row) => row.name === 'Cardiology').create[0].email, users[0].email);
  assert.equal(plan.find((row) => row.name === 'General Medicine').create.length, 3);
  assert.equal(plan.find((row) => row.name === 'Neurology').existingCount, 0);
  assert.equal(plan.reduce((sum, row) => sum + row.create.length, 0), 25);
  const allDepartments = targets.map((row, index) => ({ _id: `id-${index}`, name: row[0], isActive: true }));
  const allDoctors = targets.flatMap((row, index) => Array.from({ length: row[1] }, () => ({ department: `id-${index}` })));
  assert.equal(planSeed(allDepartments, allDoctors, []).every((row) => row.create.length === 0), true);
  assert.equal(planSeed(allDepartments, allDoctors, []).every((row) => row.needsHead), true);
  assert.equal(planSeed(allDepartments.map((row) => ({ ...row, headOfDepartment: 'existing-head' })), allDoctors, [])
    .every((row) => !row.needsHead), true);
  assert.throws(() => planSeed([{ _id: 'a', name: 'Cardiology' }, { _id: 'b', name: 'cardiology' }], [], []), /Duplicate/);
  assert.throws(() => planSeed([{ _id: 'a', name: 'Cardiology', isActive: false }], [], []), /Inactive/);
  assert.throws(() => planSeed([{ _id: 'a', name: 'Other' }], [], []), /outside the target/);
  assert.throws(() => planSeed([{ _id: 'a', name: 'Cardiology' }],
    Array.from({ length: 4 }, () => ({ department: 'a' })), []), /exceeds the target/);
});

test('default dry-run reads existing records without any writes', async (t) => {
  const previousUri = process.env.MONGODB_URI;
  process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/synthetic';
  t.after(() => {
    if (previousUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previousUri;
  });
  const connected = t.mock.method(mongoose, 'connect', async (uri, options) => {
    assert.equal(uri, 'mongodb://127.0.0.1:1/synthetic');
    assert.equal(options.autoIndex, false);
    assert.equal(options.autoCreate, false);
  });
  t.mock.method(mongoose, 'disconnect', async () => {});
  const query = (data) => ({ select() { return this; }, session() { return this; }, async lean() { return data; } });
  t.mock.method(Department, 'find', () => query([]));
  t.mock.method(Doctor, 'find', () => query([]));
  t.mock.method(User, 'find', () => query([]));
  const departmentCreate = t.mock.method(Department, 'create', () => { throw new Error('Dry-run wrote a department.'); });
  const doctorCreate = t.mock.method(Doctor, 'create', () => { throw new Error('Dry-run wrote a doctor.'); });
  const userCreate = t.mock.method(User, 'create', () => { throw new Error('Dry-run wrote an account.'); });
  const scheduleCreate = t.mock.method(DoctorAvailability, 'create', () => { throw new Error('Dry-run wrote a schedule.'); });
  t.mock.method(console, 'log', () => {});
  await main();
  assert.equal(connected.mock.callCount(), 1);
  for (const method of [departmentCreate, doctorCreate, userCreate, scheduleCreate]) assert.equal(method.mock.callCount(), 0);
});

test('apply requires the exact explicit confirmation before connecting', async (t) => {
  const connected = t.mock.method(mongoose, 'connect', async () => { throw new Error('Unexpected connection.'); });
  await assert.rejects(main(['--apply']), /--confirm=SEED_DEMO_HOSPITAL/);
  await assert.rejects(main(['--apply', '--confirm=wrong']), /--confirm=SEED_DEMO_HOSPITAL/);
  assert.equal(connected.mock.callCount(), 0);
});
