const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomBytes } = require('node:crypto');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Appointment = require('../models/Appointment');
const Doctor = require('../models/Doctor');
const router = require('../routes/analytics');
const { clinicalMetrics } = require('../analytics/clinicalMetrics');
const { readDateRange } = require('../analytics/dateRange');
const { oid, date, mockAggregations, request, assertResources } = require('./helpers/analytics-fixtures');
const range = readDateRange({ from: '2026-01-01', to: '2026-01-03' });
const appointment = (doctor, department, patient, status = 'Completed', appointmentDate = date('2026-01-02')) =>
  ({ doctor, department, patient, status, appointmentDate });

function fixture() {
  const [d1, d2, inactiveDepartment, currentDepartment, patient, secondPatient, missingDoctor, missingDepartment, u1, u2] = Array.from({ length: 10 }, oid);
  return { d1, d2, inactiveDepartment, currentDepartment, patient, secondPatient, missingDoctor, missingDepartment,
    data: {
      doctors: [
        { _id: d1, name: 'Same professional name', isActive: false, department: currentDepartment, userId: u1, phone: 'PRIVATE', bio: 'PRIVATE' },
        { _id: d2, name: 'Same professional name', isActive: true, department: currentDepartment, userId: u2 },
      ],
      users: [{ _id: u1, role: 'doctor', isActive: false }, { _id: u2, role: 'doctor', isActive: true }],
      departments: [{ _id: inactiveDepartment, name: 'Historical department', isActive: false }, { _id: currentDepartment, name: 'Current department', isActive: true }],
      patients: [{ _id: patient, isArchived: true, name: 'PRIVATE' }],
      appointments: [
        appointment(d1, inactiveDepartment, patient), appointment(d1, inactiveDepartment, patient),
        appointment(d2, currentDepartment, patient, 'Pending'), appointment(d2, currentDepartment, secondPatient, 'Confirmed'),
        appointment(d2, currentDepartment, secondPatient, 'Cancelled'), appointment(d2, currentDepartment, secondPatient, 'Rejected'),
        appointment(missingDoctor, missingDepartment, patient, 'unsupported'), appointment(null, null, null),
        appointment('invalid', 'invalid', 'invalid', 'Pending'),
        appointment(d1, inactiveDepartment, patient, 'Pending', date('2025-12-31T23:59:59.999Z')),
        appointment(d1, inactiveDepartment, patient, 'Pending', date('2026-01-04')),
        { doctor: d1, status: 'Completed', appointmentDate: 'invalid', reason: 'PRIVATE' },
      ],
    },
  };
}

test('clinical empty populations reconcile, zero-fill and preserve null percentages', async (t) => {
  const calls = mockAggregations(t, {});
  const result = await clinicalMetrics(range);
  assert.equal(result.currentSnapshot.doctors.total, 0);
  assert.equal(result.currentSnapshot.departments.total, 0);
  assert.equal(result.periodMetrics.scheduled, 0);
  assert.deepEqual(result.periodMetrics.completionRate, { numerator: 0, denominator: 0, percentage: null });
  assert.deepEqual(result.breakdowns.doctors.rows, []);
  assert.equal(result.breakdowns.doctors.other, null);
  assert.equal(result.breakdowns.doctors.ranking.totalGroups, 0);
  assert.equal(result.trends.length, 3);
  assert.ok(result.trends.every((r) => r.metrics.scheduled === 0));
  assertResources(calls, undefined);
});

test('current directory counts use profiles and explicit flags; linked account issues stay separate', async (t) => {
  const users = [
    { _id: oid(), role: 'doctor', isActive: true }, { _id: oid(), role: 'doctor', isActive: false },
    { _id: oid(), role: 'admin', isActive: true }, { _id: oid(), role: 'doctor' },
  ];
  const data = { users, doctors: [
    { _id: oid(), isActive: true, userId: users[0]._id }, { _id: oid(), isActive: true, userId: users[1]._id },
    { _id: oid(), isActive: false, userId: users[0]._id }, { _id: oid(), isActive: false, userId: users[2]._id },
    { _id: oid(), userId: users[3]._id }, { _id: oid(), isActive: 'true', userId: oid() }, { _id: oid(), userId: 'invalid' },
  ], departments: [{ isActive: true }, { isActive: false }, {}, { isActive: 'true' }] };
  const calls = mockAggregations(t, data);
  const session = {};
  const result = await clinicalMetrics(range, session, { now: date('2026-02-01') });
  const { doctors, departments } = result.currentSnapshot;
  assert.deepEqual([doctors.total, doctors.active, doctors.inactive, doctors.unknownStatus], [7, 2, 2, 3]);
  assert.deepEqual(doctors.linkedAccounts, { active: 2, inactive: 1, unknownStatus: 1, missingReference: 1, missingAccount: 1, roleMismatch: 1, activityMismatch: 2 });
  assert.deepEqual(departments, { total: 4, active: 1, inactive: 1, unknownStatus: 2 });
  assert.equal(result.currentSnapshot.evaluatedAt, '2026-02-01T00:00:00.000Z');
  const otherPeriod = await clinicalMetrics(readDateRange({ from: '2020-01-01', to: '2020-01-03' }), session, { now: date('2026-02-01') });
  assert.deepEqual(otherPeriod.currentSnapshot, result.currentSnapshot);
  assertResources(calls, session);
});

test('doctor/department workload retains stable references, inactive history and appointment department', async (t) => {
  const f = fixture();
  mockAggregations(t, f.data);
  const result = await clinicalMetrics(range);
  assert.equal(result.periodMetrics.scheduled, 9);
  assert.equal(result.periodMetrics.completed, 3);
  assert.deepEqual(result.breakdowns.outcomes, { Pending: 2, Confirmed: 1, Completed: 3, Cancelled: 1, Rejected: 1, Unknown: 1 });
  const doctors = result.breakdowns.doctors.rows;
  const first = doctors.find((r) => r.id === f.d1.toString());
  const second = doctors.find((r) => r.id === f.d2.toString());
  assert.equal(first.name, second.name);
  assert.notEqual(first.id, second.id);
  assert.equal(first.directoryStatus, 'inactive');
  assert.equal(first.scheduled, 2);
  assert.equal(first.distinctPatients, 1);
  assert.equal(first.distinctCompletedPatients, 1);
  assert.equal(first.completionRate.percentage, 100);
  assert.equal(second.distinctPatients, 2);
  assert.equal(second.completionRate.percentage, 0);
  const historical = result.breakdowns.departments.rows.find((r) => r.id === f.inactiveDepartment.toString());
  assert.equal(historical.scheduled, 2);
  assert.equal(historical.directoryStatus, 'inactive');
  assert.equal(historical.distinctPatients, 1);
  assert.equal(result.periodMetrics.distinctPatients, 2);
  assert.equal(result.periodMetrics.distinctCompletedPatients, 1);
  assert.ok(doctors.reduce((sum, r) => sum + r.distinctPatients, 0) > result.periodMetrics.distinctPatients);
  for (const dimension of ['doctors', 'departments']) {
    const breakdown = result.breakdowns[dimension];
    assert.equal(breakdown.rows.reduce((sum, r) => sum + r.scheduled, 0), 9);
    assert.equal(breakdown.diagnostics.missingOrInvalidReferenceAppointments, 2);
    assert.equal(breakdown.diagnostics.danglingReferenceAppointments, 1);
    assert.equal(breakdown.rows.find((r) => r.id === null).scheduled, 2);
    assert.equal(breakdown.rows.filter((r) => r.attribution === 'danglingReference').length, 1);
  }
  assert.equal(result.dataQuality.unknownStatus, 1);
  assert.equal(result.dataQuality.missingPatientReferences, 2);
  assert.equal(result.dataQuality.missingCompletedPatientReferences, 1);
  assert.equal(result.dataQuality.invalidAppointmentDates, 1);
  assert.ok(!JSON.stringify(result).includes('PRIVATE'));
  assert.ok(!JSON.stringify(result).includes(f.patient.toString()));
  assert.ok(!JSON.stringify(result).includes(f.secondPatient.toString()));
});

test('bounded ranking returns exact additive Other counts and unavailable distinct counts', async (t) => {
  const patient = oid();
  const data = { appointments: Array.from({ length: 25 }, () => appointment(oid(), oid(), patient)) };
  mockAggregations(t, data);
  const result = await clinicalMetrics(range);
  for (const key of ['doctors', 'departments']) {
    const ranking = result.breakdowns[key];
    assert.equal(ranking.rows.length, 20);
    assert.equal(ranking.ranking.totalGroups, 25);
    assert.equal(ranking.ranking.omittedGroups, 5);
    assert.equal(ranking.other.scheduled, 5);
    assert.equal(ranking.other.outcomes.Completed, 5);
    assert.equal(ranking.other.distinctPatients, null);
    assert.equal(ranking.other.distinctCompletedPatients, null);
    assert.equal(ranking.rows.reduce((sum, r) => sum + r.scheduled, 0) + ranking.other.scheduled, 25);
    assert.deepEqual(ranking.rows.map((r) => r.id), [...ranking.rows.map((r) => r.id)].sort());
  }
  assert.equal(result.periodMetrics.distinctPatients, 1);
});

for (const interval of ['daily', 'weekly', 'monthly']) test('clinical ' + interval + ' trends honor boundaries and fill absent periods', async (t) => {
  const data = { appointments: [appointment(oid(), oid(), oid(), 'Completed', date('2026-01-02')),
    appointment(oid(), oid(), oid(), 'Pending', date('2026-03-03T23:59:59.999Z')),
    appointment(oid(), oid(), oid(), 'Completed', date('2026-03-04'))] };
  mockAggregations(t, data);
  const result = await clinicalMetrics(readDateRange({ from: '2026-01-02', to: '2026-03-03', interval }));
  assert.equal(result.periodMetrics.scheduled, 2);
  assert.equal(result.trends.reduce((sum, r) => sum + r.metrics.completed, 0), 1);
  assert.equal(result.trends[0].effectiveStart, '2026-01-02T00:00:00.000Z');
  assert.equal(result.trends.at(-1).effectiveEndExclusive, '2026-03-04T00:00:00.000Z');
  assert.ok(result.trends.some((r) => r.metrics.scheduled === 0));
});

test('professional display names are bounded, current and private fields never escape', async (t) => {
  const id = oid();
  mockAggregations(t, { doctors: [{ _id: id, name: '🩺'.repeat(200), phone: 'PRIVATE', email: 'PRIVATE', isActive: true }],
    appointments: [appointment(id, null, oid())] });
  const result = await clinicalMetrics(range);
  assert.equal(Array.from(result.breakdowns.doctors.rows[0].name).length, 160);
  assert.ok(!JSON.stringify(result).includes('PRIVATE'));
});

test('clinical aggregation failures and unsafe count results fail rather than fabricate totals', async (t) => {
  mockAggregations(t, {});
  t.mock.method(Doctor, 'aggregate', () => { throw new Error('synthetic failure'); });
  await assert.rejects(clinicalMetrics(range), /synthetic failure/);
  t.mock.method(Doctor, 'aggregate', () => ({ option() { return this; },
    then(resolve, reject) { return Promise.resolve([{ total: 9007199254740992n }]).then(resolve, reject); },
  }));
  await assert.rejects(clinicalMetrics(range), /integer range/);
});

test('clinical HTTP enforces admin authorization, strict query contract and a private snapshot', async (t) => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  t.after(() => { delete process.env.JWT_SECRET; });
  const accounts = ['admin', 'doctor', 'patient', 'admin'].map((role, i) => ({ _id: oid(), role, isActive: i !== 3 }));
  const tokens = accounts.map((a) => jwt.sign({ sub: a._id.toString() }, process.env.JWT_SECRET));
  t.mock.method(User, 'findById', async (id) => accounts.find((a) => a._id.equals(id)));
  const calls = mockAggregations(t, {});
  const session = {};
  let transactions = 0;
  t.mock.method(mongoose.connection, 'transaction', async (fn, options) => {
    transactions++;
    assert.equal(options.readConcern.level, 'snapshot');
    return fn(session);
  });
  assert.equal((await request(router, '/clinical-activity')).status, 401);
  assert.equal((await request(router, '/clinical-activity', 'invalid')).status, 401);
  for (const token of tokens.slice(1)) assert.equal((await request(router, '/clinical-activity', token)).status, 403);
  for (const query of ['rankLimit=100', 'interval=weekly&interval=daily', 'from=2026-02-30&to=2026-03-01', 'from=2026-01-01',
    'from=2026-02-01&to=2026-01-01', 'interval=yearly', 'from=2020-01-01&to=2026-01-01']) {
    assert.equal((await request(router, '/clinical-activity?' + query, tokens[0])).status, 400, query);
  }
  const response = await request(router, '/clinical-activity?from=2026-01-01&to=2026-01-03', tokens[0]);
  assert.equal(response.status, 200);
  assert.equal(response.cache, 'private, no-store');
  assert.equal(response.body.range.dateBases['clinical.workload'], 'Appointment.appointmentDate');
  assert.equal(response.body.range.timezone, 'UTC');
  assert.equal(response.body.generatedAt, response.body.currentSnapshot.evaluatedAt);
  assert.equal(transactions, 1);
  assertResources(calls, session);
  t.mock.method(Appointment, 'aggregate', () => { throw new Error('PRIVATE database failure'); });
  const failure = await request(router, '/clinical-activity', tokens[0]);
  assert.equal(failure.status, 500);
  assert.deepEqual(failure.body, { success: false, message: 'Unable to retrieve analytics.' });
});
