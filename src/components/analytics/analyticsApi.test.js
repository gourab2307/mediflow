import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { analyticsRequest, validOverview, validPatients, validAppointments, validClinical, validFinancial, validInventory } from './analyticsApi.js';
// This published synthetic example is the server's documented successful contract.
const documentation = await readFile(new URL('../../../server/analytics/overview-api.md', import.meta.url), 'utf8');
const fixture = JSON.parse(documentation.match(/```json\n([\s\S]+?)\n```/)[1]);
const range = Object.fromEntries(['from', 'to', 'interval'].map((key) => [key, fixture.range[key]]));
test('documented Overview contract is accepted; missing nested fields fail safely', () => {
  assert.equal(validOverview(fixture, range), true);
  for (const mutate of [
    (v) => { delete v.currentSnapshot.inventory; },
    (v) => { v.periodMetrics.appointments.scheduled = -1; },
    (v) => { v.currentSnapshot.financial.totalOutstandingPaise = Number.MAX_SAFE_INTEGER + 1; },
    (v) => { v.breakdowns.departments.rows = null; },
    (v) => { v.trends[0].metrics.financial.collectedPaise = '0'; },
    (v) => { v.range.from = '2000-01-01'; },
  ]) { const value = structuredClone(fixture); mutate(value); assert.equal(validOverview(value, range), false); }
});
test('unavailable money remains null; a genuine zero is accepted', () => {
  const value = structuredClone(fixture);
  value.currentSnapshot.inventory.valuation.physicalCostPaise = null;
  value.currentSnapshot.inventory.valuation.incompleteFields = ['physicalCostPaise'];
  value.periodMetrics.financial.billedPaise = 0;
  assert.equal(validOverview(value, range), true);
});
test('API uses authenticated no-store GET and actual query field names', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const request = new URL(url);
    assert.equal(request.pathname, '/api/analytics/overview');
    assert.deepEqual(Object.fromEntries(request.searchParams), range);
    assert.equal(options.headers.Authorization, 'Bearer dummy-isolated-token');
    assert.equal(options.cache, 'no-store');
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json(fixture);
  });
  assert.deepEqual(await analyticsRequest(range, 'dummy-isolated-token', new AbortController().signal), fixture);
});
test('authorization/resource errors use safe messages, never raw server diagnostics', async (t) => {
  for (const status of [400, 401, 403, 500, 503]) {
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ message: 'INTERNAL DIAGNOSTIC' }, { status }));
    await assert.rejects(analyticsRequest(range, 'dummy-isolated-token', new AbortController().signal), (error) => error.status === status && !error.message.includes('INTERNAL'));
    fetch.mock.restore();
  }
});
test('transport failure and unreadable or incomplete responses terminate usefully', async (t) => {
  for (const response of [() => { throw new TypeError('PRIVATE transport diagnostics'); }, () => new Response('not JSON'), () => Response.json({ success: true })]) {
    const fetch = t.mock.method(globalThis, 'fetch', response);
    await assert.rejects(analyticsRequest(range, 'dummy-isolated-token', new AbortController().signal), (error) => Boolean(error.message) && !error.message.includes('PRIVATE'));
    fetch.mock.restore();
  }
});
test('caller cancellation propagates without being relabeled as a network failure', async (t) => {
  const controller = new AbortController(); controller.abort();
  t.mock.method(globalThis, 'fetch', async () => { throw controller.signal.reason; });
  await assert.rejects(analyticsRequest(range, 'dummy-isolated-token', controller.signal), (error) => error.name === 'AbortError');
});

const patientDocs = await readFile(new URL('../../../server/analytics/patient-appointment-api.md', import.meta.url), 'utf8');
const patientFixture = JSON.parse(patientDocs.match(/```json\n([\s\S]+?)\n```/)[1]);
const patientRange = { from: patientFixture.range.from, to: patientFixture.range.to, interval: patientFixture.range.interval };

test('Patients routes to the authenticated aggregate endpoint and validates its own shape', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).pathname, '/api/analytics/patients');
    assert.deepEqual(Object.fromEntries(new URL(url).searchParams), patientRange);
    assert.equal(options.headers.Authorization, 'Bearer dummy-isolated-token');
    assert.equal(options.cache, 'no-store');
    return Response.json(patientFixture);
  });
  const signal = new AbortController().signal;
  assert.deepEqual(await analyticsRequest(patientRange, 'dummy-isolated-token', signal, 'patients'), patientFixture);
  assert.equal(validPatients(fixture, patientRange), false);
  assert.equal(validPatients(patientFixture, { ...patientRange, from: '2026-01-02' }), false);
  await assert.rejects(analyticsRequest({ ...patientRange, interval: 'weekly' }, 'dummy-isolated-token', signal), { status: 400 });
  assert.equal(fetch.mock.callCount(), 1);
});

test('Patients accepts partial weekly buckets and validates effective dates and Monday anchors', () => {
  const weekly = { from: '2025-12-31', to: '2026-01-06', interval: 'weekly' };
  const value = structuredClone(patientFixture);
  Object.assign(value.range, weekly);
  const metrics = value.trends[0].metrics;
  function row(period, end, from, to) {
    const midnight = (date) => date + 'T00:00:00.000Z';
    return { period, start: midnight(period), endExclusive: midnight(end), effectiveStart: midnight(from), effectiveEndExclusive: midnight(to), metrics };
  }
  value.trends = [row('2025-12-29', '2026-01-05', '2025-12-31', '2026-01-05'), row('2026-01-05', '2026-01-12', '2026-01-05', '2026-01-07')];
  assert.equal(validPatients(value, weekly), true);
  value.trends[0].effectiveStart = value.trends[0].start;
  assert.equal(validPatients(value, weekly), false);
  value.trends[0] = row('2025-12-31', '2026-01-07', '2025-12-31', '2026-01-07');
  assert.equal(validPatients(value, weekly), false);
});

test('Patients preserves unknown and zero demographic counts and rejects missing values or broken reconciliation', () => {
  const value = structuredClone(patientFixture);
  value.breakdowns.gender = { Male: 0, Female: 0, Other: 0, Unknown: 2 };
  value.breakdowns.ageBands.Unknown = 1;
  value.breakdowns.ageBands['61+'] = 0;
  value.dataQuality.unknownGender = 2;
  value.dataQuality.unknownAge = 1;
  value.periodMetrics.firstCompleted = 0;
  value.periodMetrics.unclassifiedCompletedPatients = 1;
  value.dataQuality.classificationComplete = false;
  assert.equal(validPatients(value, patientRange), true);
  for (const key of Object.keys(value.breakdowns.gender)) value.breakdowns.gender[key] = 0;
  value.currentSnapshot = { ...value.currentSnapshot, total: 0, active: 0, archived: 0 };
  value.breakdowns.ageBands['18–30'] = 0;
  value.breakdowns.ageBands.Unknown = 0;
  value.dataQuality.unknownAge = 0;
  value.dataQuality.unknownGender = 0;
  value.trends = [];
  assert.equal(validPatients(value, patientRange), true);
  value.periodMetrics.unclassifiedCompletedPatients = 0;
  assert.equal(validPatients(value, patientRange), false);
  value.periodMetrics.unclassifiedCompletedPatients = 1;
  value.breakdowns.gender.Unknown = null;
  assert.equal(validPatients(value, patientRange), false);
});

test('an obsolete Patients response is rejected even if its transport completes after cancellation', async (t) => {
  const controller = new AbortController();
  let release;
  t.mock.method(globalThis, 'fetch', () => new Promise((resolve) => { release = resolve; }));
  const obsolete = analyticsRequest(patientRange, 'dummy-isolated-token', controller.signal, 'patients');
  controller.abort();
  release(Response.json(patientFixture));
  await assert.rejects(obsolete, { name: 'AbortError' });
});

const appointmentFixture = JSON.parse([...patientDocs.matchAll(/```json\n([\s\S]+?)\n```/g)][1][1]);
const appointmentRange = Object.fromEntries(['from', 'to', 'interval'].map((key) => [key, appointmentFixture.range[key]]));

test('Appointments uses its own authenticated endpoint and accepts daily, weekly and monthly dates', async (t) => {
  const signal = new AbortController().signal;
  const buckets = {
    daily: ['2026-01-03', '2026-01-03', '2026-01-04'],
    weekly: ['2025-12-29', '2025-12-29', '2026-01-05'],
    monthly: ['2026-01', '2026-01-01', '2026-02-01'],
  };
  for (const [interval, [period, start, end]] of Object.entries(buckets)) {
    const range = { ...appointmentRange, interval };
    const value = structuredClone(appointmentFixture);
    value.range.interval = interval;
    Object.assign(value.trends[0], { period, start: start + 'T00:00:00.000Z', endExclusive: end + 'T00:00:00.000Z' });
    const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
      const request = new URL(url);
      assert.equal(request.pathname, '/api/analytics/appointments');
      assert.deepEqual(Object.fromEntries(request.searchParams), range);
      assert.equal(options.headers.Authorization, 'Bearer dummy-isolated-token');
      assert.equal(options.cache, 'no-store');
      return Response.json(value);
    });
    assert.deepEqual(await analyticsRequest(range, 'dummy-isolated-token', signal, 'appointments'), value);
    fetch.mock.restore();
  }
});

test('Appointments preserves exact server rates, including zero and empty denominators', () => {
  const value = structuredClone(appointmentFixture);
  assert.equal(validAppointments(value, appointmentRange), true);
  assert.equal(value.periodMetrics.completionRate.percentage, 66.67);
  assert.equal(value.periodMetrics.cancellationRate.percentage, 0);
  function zeroCounts(row) {
    for (const key of Object.keys(row)) row[key] = 0;
  }
  for (const group of [value.breakdowns.outcomes, value.breakdowns.types, value.trends[0].metrics]) zeroCounts(group);
  for (const [key, metric] of Object.entries(value.periodMetrics)) {
    value.periodMetrics[key] = typeof metric === 'number' ? 0 : { numerator: 0, denominator: 0, percentage: null };
  }
  assert.equal(validAppointments(value, appointmentRange), true);
  value.periodMetrics.finalizedCompletionRate.percentage = 0;
  assert.equal(validAppointments(value, appointmentRange), false);
});

test('Appointments accepts Unknown counts in distributions and trend buckets and requires reconciliation', () => {
  const value = structuredClone(appointmentFixture);
  value.periodMetrics.pending = 0;
  Object.assign(value.breakdowns.outcomes, { Pending: 0, Unknown: 1 });
  Object.assign(value.breakdowns.types, { Teleconsultation: 0, Unknown: 1 });
  Object.assign(value.trends[0].metrics, { Pending: 0, Unknown: 1 });
  Object.assign(value.dataQuality, { unknownStatus: 1, unknownType: 1 });
  assert.equal(validAppointments(value, appointmentRange), true);
  value.trends[0].metrics.Unknown = 0;
  assert.equal(validAppointments(value, appointmentRange), false);
  value.trends[0].metrics.Unknown = 1;
  value.breakdowns.types.Unknown = 0;
  assert.equal(validAppointments(value, appointmentRange), false);
});

test('an aborted Appointments response is ignored even if the transport finishes', async (t) => {
  const controller = new AbortController();
  let release;
  t.mock.method(globalThis, 'fetch', () => new Promise((resolve) => { release = resolve; }));
  const request = analyticsRequest(appointmentRange, 'dummy-isolated-token', controller.signal, 'appointments');
  controller.abort();
  release(Response.json(appointmentFixture));
  await assert.rejects(request, { name: 'AbortError' });
});

const clinicalDocs = await readFile(new URL('../../../server/analytics/clinical-api.md', import.meta.url), 'utf8');
const clinicalFixture = JSON.parse(clinicalDocs.match(/```json\n([\s\S]+?)\n```/)[1]);
const clinicalRange = { from: '2026-01-03', to: '2026-01-03', interval: 'daily' };

test('Clinical Activity uses its documented authenticated endpoint and rejects obsolete responses', async (t) => {
  const controller = new AbortController();
  let release;
  t.mock.method(globalThis, 'fetch', (url, options) => {
    assert.equal(new URL(url).pathname, '/api/analytics/clinical-activity');
    assert.deepEqual(Object.fromEntries(new URL(url).searchParams), clinicalRange);
    assert.equal(options.headers.Authorization, 'Bearer dummy-isolated-token');
    assert.equal(options.cache, 'no-store');
    return new Promise((resolve) => { release = resolve; });
  });
  const load = () => analyticsRequest(clinicalRange, 'dummy-isolated-token', controller.signal, 'clinical');
  const request = load();
  release(Response.json(clinicalFixture));
  assert.deepEqual(await request, clinicalFixture);
  const obsolete = load();
  controller.abort();
  release(Response.json(clinicalFixture));
  await assert.rejects(obsolete, { name: 'AbortError' });
});

test('Clinical Activity accepts supported weekly and monthly buckets with clipped boundaries', () => {
  for (const [interval, period, start, end] of [
    ['weekly', '2025-12-29', '2025-12-29', '2026-01-05'],
    ['monthly', '2026-01', '2026-01-01', '2026-02-01'],
  ]) {
    const value = structuredClone(clinicalFixture);
    value.range.interval = interval;
    Object.assign(value.trends[0], { period, start: start + 'T00:00:00.000Z', endExclusive: end + 'T00:00:00.000Z' });
    assert.equal(validClinical(value, { ...clinicalRange, interval }), true);
  }
});

test('Clinical rankings preserve attribution, unknown directory states and nonadditive distinct counts', () => {
  const value = structuredClone(clinicalFixture);
  const { doctors, departments } = value.breakdowns;
  doctors.rows[0].directoryStatus = 'unknownStatus';
  Object.assign(departments.rows[0], { id: null, attribution: 'missingOrInvalidReference', directoryStatus: null });
  departments.diagnostics.missingOrInvalidReferenceAppointments = 2;
  const omitted = doctors.rows.pop();
  doctors.other = { ...omitted, name: 'Other', distinctPatients: null, distinctCompletedPatients: null };
  Object.assign(doctors.ranking, { returnedGroups: 1, omittedGroups: 1 });
  assert.equal(value.periodMetrics.distinctPatients, 1);
  assert.equal(validClinical(value, clinicalRange), true);
  doctors.other.distinctPatients = 1;
  assert.equal(validClinical(value, clinicalRange), false);
  doctors.other.distinctPatients = null;
  doctors.ranking.limit = 21;
  assert.equal(validClinical(value, clinicalRange), false);
});

test('Clinical Activity accepts empty rankings and an unavailable completion rate', () => {
  const value = structuredClone(clinicalFixture);
  value.periodMetrics = { scheduled: 0, completed: 0, distinctPatients: 0, distinctCompletedPatients: 0,
    completionRate: { numerator: 0, denominator: 0, percentage: null } };
  for (const status of Object.keys(value.breakdowns.outcomes)) value.breakdowns.outcomes[status] = 0;
  for (const key of ['doctors', 'departments']) {
    value.breakdowns[key].rows = [];
    Object.assign(value.breakdowns[key].ranking, { totalGroups: 0, returnedGroups: 0, omittedGroups: 0 });
  }
  value.trends[0].metrics = { scheduled: 0, completed: 0 };
  assert.equal(validClinical(value, clinicalRange), true);
});

const financialDocs = await readFile(new URL('../../../server/analytics/financial-inventory-api.md', import.meta.url), 'utf8');
const financialFixture = JSON.parse(financialDocs.match(/```json\n([\s\S]+?)\n```/)[1]);
const financialRange = { from: '2026-01-02', to: '2026-01-02', interval: 'daily' };

test('Financial loads the authenticated endpoint and rejects Weekly before fetching', async (t) => {
  const signal = new AbortController().signal;
  const fetch = t.mock.method(globalThis, 'fetch', (url, options) => {
    const request = new URL(url);
    assert.equal(request.pathname, '/api/analytics/financial');
    assert.deepEqual(Object.fromEntries(request.searchParams), financialRange);
    assert.equal(options.headers.Authorization, 'Bearer dummy-isolated-token');
    assert.equal(options.cache, 'no-store');
    return Response.json(financialFixture);
  });
  assert.deepEqual(await analyticsRequest(financialRange, 'dummy-isolated-token', signal, 'financial'), financialFixture);
  await assert.rejects(analyticsRequest({ ...financialRange, interval: 'weekly' }, 'dummy-isolated-token', signal, 'financial'), { status: 400 });
  assert.equal(fetch.mock.callCount(), 1);
});

test('Financial validates clipped Monthly buckets, legacy payment methods, historical attribution and Other', () => {
  const value = structuredClone(financialFixture);
  value.range.interval = 'monthly';
  Object.assign(value.trends[0], { period: '2026-01', start: '2026-01-01T00:00:00.000Z', endExclusive: '2026-02-01T00:00:00.000Z' });
  value.breakdowns.paymentMethods.push({ method: 'Other', amountPaise: 0, transactionCount: 0 });
  const group = value.breakdowns.billedByDepartment;
  group.other = { name: 'Other', amountPaise: group.rows[1].amountPaise, count: group.rows[1].count };
  group.rows.pop();
  Object.assign(group.ranking, { returnedGroups: 1, omittedGroups: 1 });
  const range = { ...financialRange, interval: 'monthly' };
  assert.equal(validFinancial(value, range), true);
  group.other.count = 0;
  assert.equal(validFinancial(value, range), false);
});

test('Financial preserves safe-integer amounts, zero rate and rejects incomplete monetary fields', () => {
  const value = structuredClone(financialFixture);
  value.currentSnapshot.totalCollectedPaise = Number.MAX_SAFE_INTEGER;
  value.currentSnapshot.collectionRatePercent = 0;
  assert.equal(validFinancial(value, financialRange), true);
  value.currentSnapshot.totalCollectedPaise = null;
  assert.equal(validFinancial(value, financialRange), false);
  value.currentSnapshot.totalCollectedPaise = 0;
  assert.equal(validFinancial(value, financialRange), true);
  value.breakdowns.invoiceStatusDistribution[0].status = 'Paid';
  assert.equal(validFinancial(value, financialRange), false);
});

test('Financial integrity errors use a safe fixed message and obsolete replies cannot complete', async (t) => {
  const controller = new AbortController();
  let release;
  t.mock.method(globalThis, 'fetch', () => new Promise((resolve) => { release = resolve; }));
  const load = () => analyticsRequest(financialRange, 'dummy-isolated-token', controller.signal, 'financial');
  const invalid = load();
  release(Response.json({ message: 'A billing dashboard metric exceeds the supported integer range.' }, { status: 500 }));
  await assert.rejects(invalid, /recorded amounts could not be validated/);
  const privateError = load();
  release(Response.json({ message: 'private internal error' }, { status: 500 }));
  await assert.rejects(privateError, { message: 'Unable to retrieve Analytics. Please retry.' });
  const obsolete = load();
  controller.abort();
  release(Response.json(financialFixture));
  await assert.rejects(obsolete, { name: 'AbortError' });
});

const inventoryFixture = JSON.parse([...financialDocs.matchAll(/```json\n([\s\S]+?)\n```/g)][1][1]);
const inventoryRange = { from: '2026-01-02', to: '2026-01-02', interval: 'daily' };

test('Inventory routes to the read-only aggregate endpoint and blocks unsupported Weekly before fetch', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    const request = new URL(url);
    assert.equal(request.pathname, '/api/analytics/inventory');
    assert.deepEqual(Object.fromEntries(request.searchParams), inventoryRange);
    assert.equal(options.headers.Authorization, 'Bearer dummy-isolated-token');
    assert.equal(options.cache, 'no-store');
    return Response.json(inventoryFixture);
  });
  const signal = new AbortController().signal;
  assert.deepEqual(await analyticsRequest(inventoryRange, 'dummy-isolated-token', signal, 'inventory'), inventoryFixture);
  await assert.rejects(analyticsRequest({ ...inventoryRange, interval: 'weekly' }, 'dummy-isolated-token', signal, 'inventory'), { status: 400 });
  assert.equal(fetch.mock.callCount(), 1);
});

test('Inventory accepts authoritative partial monthly buckets and different operation and movement counts', () => {
  const value = structuredClone(inventoryFixture);
  value.range.interval = 'monthly';
  Object.assign(value.trends[0], { period: '2026-01', start: '2026-01-01T00:00:00.000Z', endExclusive: '2026-02-01T00:00:00.000Z' });
  assert.notEqual(value.periodMetrics.logicalOperationCount, value.periodMetrics.movementCount);
  assert.equal(validInventory(value, { ...inventoryRange, interval: 'monthly' }), true);
  value.trends[0].metrics.movementCount--;
  assert.equal(validInventory(value, { ...inventoryRange, interval: 'monthly' }), false);
});

test('Inventory preserves null, exact large acquisition values and independent overlapping batch alerts', () => {
  const value = structuredClone(inventoryFixture);
  const { currentSnapshot: snapshot, breakdowns } = value;
  snapshot.valuation.physicalCostPaise = null;
  snapshot.valuation.incompleteFields.push('physicalCostPaise');
  snapshot.valuation.usableCostPaise = Number.MAX_SAFE_INTEGER;
  breakdowns.currentByCategory[0].valuation.physicalCostPaise = null;
  breakdowns.currentByCategory[0].valuation.overflowingFields.push('physicalCostPaise');
  snapshot.expiredBatchCount = snapshot.stockedBatchCount;
  snapshot.quarantinedBatchCount = snapshot.stockedBatchCount;
  assert.equal(validInventory(value, inventoryRange), true);
  snapshot.valuation.usableCostPaise++;
  assert.equal(validInventory(value, inventoryRange), false);
});

test('Inventory preserves Other counts, unattributed groups and unknown ranking costs', () => {
  const value = structuredClone(inventoryFixture);
  const group = value.breakdowns.issuedByDepartment;
  Object.assign(group.rows[0], { departmentId: null, currentName: null, count: 1, acquisitionCostPaise: 200 });
  group.other = { count: 1, acquisitionCostPaise: null, invalidValueCount: 1, valueOverflow: false };
  Object.assign(group, { totalGroups: 2, omittedGroups: 1 });
  Object.assign(value.periodMetrics.movementTotalsByType.Issue, { acquisitionCostPaise: null, invalidValueCount: 1 });
  assert.equal(validInventory(value, inventoryRange), true);
  group.limit++;
  assert.equal(validInventory(value, inventoryRange), false);
});

test('Inventory discards a late response from an aborted tab or range', async (t) => {
  const controller = new AbortController();
  let release;
  t.mock.method(globalThis, 'fetch', () => new Promise((resolve) => { release = resolve; }));
  const obsolete = analyticsRequest(inventoryRange, 'dummy-isolated-token', controller.signal, 'inventory');
  controller.abort();
  release(Response.json(inventoryFixture));
  await assert.rejects(obsolete, { name: 'AbortError' });
});
