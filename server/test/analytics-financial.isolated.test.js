const assert = require('node:assert/strict');
const { test } = require('node:test');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { randomBytes } = require('node:crypto');
const { readDateRange } = require('../analytics/dateRange');
const { financialMetrics } = require('../analytics/financialMetrics');
const { billingSummary, billingAnalytics, readAnalyticsRange } = require('../billing/analytics');
const User = require('../models/User');
const Invoice = require('../models/Invoice');
const analyticsRouter = require('../routes/analytics');
const billingRouter = require('../routes/billing');
const { financialFixture, id, day, referenceTime } = require('./helpers/reporting-fixtures');
const { mockAggregations, request, assertResources } = require('./helpers/analytics-fixtures');
const range = readDateRange({ from: '2026-01-01', to: '2026-01-02' });

test('financial empty datasets retain Billing zero-value summary and bounded empty trends', async (t) => {
  mockAggregations(t, {});
  const result = await financialMetrics(range);
  assert.equal(result.currentSnapshot.totalBilledPaise, 0);
  assert.equal(result.currentSnapshot.totalCollectedPaise, 0);
  assert.equal(result.currentSnapshot.collectionRatePercent, 0);
  assert.equal(result.periodMetrics.successfulPaymentCount, 0);
  assert.equal(result.trends.length, 2);
  assert.equal(result.breakdowns.billedByDoctor.other, null);
});

test('financial authoritative amounts, dates, zero-value invoices, Void collections and current balances reconcile', async (t) => {
  const data = financialFixture();
  const calls = mockAggregations(t, data);
  const session = {};
  const result = await financialMetrics(range, session, { now: referenceTime });
  assert.deepEqual(result.periodMetrics, { currency: 'INR', billedPaise: 1100, collectedPaise: 1200,
    issuedInvoiceCount: 3, allInvoiceCount: 4, voidInvoiceCount: 1, successfulPaymentCount: 4 });
  assert.equal(result.currentSnapshot.totalBilledPaise, 2200);
  assert.equal(result.currentSnapshot.totalCollectedPaise, 1300);
  assert.equal(result.currentSnapshot.totalOutstandingPaise, 1000);
  assert.equal(result.currentSnapshot.collectedOnVoidInvoicesPaise, 100);
  assert.equal(result.currentSnapshot.collectionRatePercent, 54.55);
  assert.deepEqual([result.currentSnapshot.paidInvoices, result.currentSnapshot.partiallyPaidInvoices, result.currentSnapshot.unpaidInvoices, result.currentSnapshot.voidInvoices], [2, 1, 2, 1]);
  assert.deepEqual(result.trends.map((r) => [r.metrics.billedPaise, r.metrics.collectedPaise]), [[600, 200], [500, 1000]]);
  assert.deepEqual(result.breakdowns.paymentMethods.map((r) => r.amountPaise), [200, 300, 600, 100]);
  assert.equal(result.breakdowns.billedByDoctor.rows.length, 2);
  assert.equal(result.breakdowns.billedByDoctor.rows[0].name, 'Historical professional');
  assert.equal(result.breakdowns.billedByDepartment.dataQuality.danglingReferenceCount, 1);
  assert.equal(result.breakdowns.collectedByDepartment.totalAmountPaise, 1200);
  assert.ok(!JSON.stringify(result).includes('PRIVATE'));
  assertResources(calls, session);
  const other = await financialMetrics(readDateRange({ from: '2025-12-01', to: '2025-12-02' }), session, { now: referenceTime });
  assert.deepEqual(other.currentSnapshot, result.currentSnapshot);
});

for (const interval of ['daily', 'monthly']) test('financial ' + interval + ' zero filling and clipped boundaries', async (t) => {
  mockAggregations(t, financialFixture());
  const result = await financialMetrics(readDateRange({ from: '2025-12-31', to: '2026-02-02', interval }));
  assert.equal(result.trends[0].effectiveStart, '2025-12-31T00:00:00.000Z');
  assert.equal(result.trends.at(-1).effectiveEndExclusive, '2026-02-03T00:00:00.000Z');
  assert.equal(result.trends.at(-1).metrics.collectedPaise, 0);
});

test('financial missing references and top-20 rankings retain exact Other amounts', async (t) => {
  const data = financialFixture();
  data.payments = [];
  data.invoices = Array.from({ length: 25 }, (_, n) => ({ ...data.invoices[1], _id: id(100 + n), doctor: id(200 + n), department: id(300 + n), totalAmountPaise: 1 }));
  data.invoices.push({ ...data.invoices[0], _id: id(999), doctor: null, department: 'bad', issuedAt: day('2026-01-01'), totalAmountPaise: 2 });
  mockAggregations(t, data);
  const result = await financialMetrics(range);
  for (const key of ['billedByDoctor', 'billedByDepartment']) {
    const ranking = result.breakdowns[key];
    assert.equal(ranking.rows.length, 20);
    assert.equal(ranking.ranking.omittedGroups, 6);
    assert.equal(ranking.other.amountPaise, 6);
    assert.equal(ranking.rows.reduce((sum, r) => sum + r.amountPaise, 0) + ranking.other.amountPaise, 27);
    assert.equal(ranking.rows[0].id, null);
    assert.equal(ranking.dataQuality.missingReferenceCount, 1);
  }
});

test('financial exact safe integers, malformed amounts and overflow fail safely', async (t) => {
  const data = financialFixture(); data.payments = []; data.invoices = [data.invoices[0]];
  mockAggregations(t, data);
  data.invoices[0].totalAmountPaise = Number.MAX_SAFE_INTEGER;
  assert.equal((await financialMetrics(range)).currentSnapshot.totalBilledPaise, Number.MAX_SAFE_INTEGER);
  data.invoices.push({ ...data.invoices[0], _id: id(100), totalAmountPaise: 1 });
  await assert.rejects(financialMetrics(range), /integer range/);
  data.invoices.pop();
  for (const value of [null, '100', -1, 0.5, Infinity, NaN]) {
    data.invoices[0].totalAmountPaise = value;
    await assert.rejects(financialMetrics(range), /incomplete or invalid/);
  }
});

test('Billing extraction preserves complete pre-extraction summary and analytics JSON contracts', async (t) => {
  mockAggregations(t, financialFixture());
  const golden = require('./fixtures/billing-reporting-contract.json');
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  t.after(() => { delete process.env.JWT_SECRET; });
  const account = { _id: id(2000), role: 'admin', isActive: true };
  t.mock.method(User, 'findById', async () => account);
  t.mock.method(mongoose.connection, 'transaction', async (fn) => fn({}));
  const token = jwt.sign({ sub: account._id.toString() }, process.env.JWT_SECRET);
  for (const [key, path] of [['summary', '/summary'], ['analytics', '/analytics?from=2026-01-01&to=2026-01-02&recentLimit=2']]) {
    const response = await request(billingRouter, path, token, '/api/billing');
    delete response.cache;
    assert.deepEqual(response, golden[key]);
  }
  const session = {};
  assert.deepEqual(await billingSummary(session), golden.summary.body.data);
  const result = await billingAnalytics(readAnalyticsRange({ from: '2026-01-01', to: '2026-01-02', recentLimit: '2' }), session);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), golden.analytics.body.data);
});

test('Financial endpoint authorization, interval/query validation, session propagation and safe errors', async (t) => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  t.after(() => { delete process.env.JWT_SECRET; });
  const accounts = ['admin', 'doctor', 'patient', 'admin'].map((role, i) => ({ _id: id(1000 + i), role, isActive: i !== 3 }));
  const tokens = accounts.map((a) => jwt.sign({ sub: a._id.toString() }, process.env.JWT_SECRET));
  t.mock.method(User, 'findById', async (key) => accounts.find((a) => a._id.equals(key)));
  const calls = mockAggregations(t, {}); const session = {};
  t.mock.method(mongoose.connection, 'transaction', async (fn, options) => { assert.equal(options.readConcern.level, 'snapshot'); return fn(session); });
  assert.equal((await request(analyticsRouter, '/financial')).status, 401);
  assert.equal((await request(analyticsRouter, '/financial', 'invalid')).status, 401);
  for (const token of tokens.slice(1)) assert.equal((await request(analyticsRouter, '/financial', token)).status, 403);
  for (const query of ['interval=weekly', 'interval=daily&interval=monthly', 'recentLimit=1', 'from=2026-02-30&to=2026-03-01', 'from=2026-01-01']) {
    const response = await request(analyticsRouter, '/financial?' + query, tokens[0]); assert.equal(response.status, 400);
    if (query === 'interval=weekly') assert.match(response.body.message, /daily.*monthly/);
  }
  const response = await request(analyticsRouter, '/financial?from=2026-01-01&to=2026-01-02', tokens[0]);
  assert.equal(response.status, 200); assert.equal(response.cache, 'private, no-store');
  assert.equal(response.body.range.dateBases['billing.collected'], 'Payment.paymentDate');
  assertResources(calls, session);
  t.mock.method(Invoice, 'aggregate', () => { throw new Error('PRIVATE failure'); });
  assert.deepEqual((await request(analyticsRouter, '/financial', tokens[0])).body, { success: false, message: 'Unable to retrieve analytics.' });
});

test('financial orphan payments stay collected and unattributed; invalid successful amounts remain unavailable', async (t) => {
  const data = financialFixture();
  data.payments.push({ ...data.payments[0], _id: id(9999), invoice: id(8888), amountPaise: 7 });
  mockAggregations(t, data);
  const result = await financialMetrics(range);
  assert.equal(result.currentSnapshot.totalCollectedPaise, 1307);
  assert.equal(result.currentSnapshot.unattributedCollectedPaise, 7);
  assert.equal(result.periodMetrics.collectedPaise, 1207);
  assert.equal(result.breakdowns.collectedByDoctor.rows.find((row) => row.id === null).amountPaise, 7);
  for (const value of [0, null, '100', -1, 0.5]) {
    data.payments.at(-1).amountPaise = value;
    await assert.rejects(financialMetrics(range), /incomplete or invalid/);
  }
});
