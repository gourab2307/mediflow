const assert = require('node:assert/strict');
const { test } = require('node:test');
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { randomBytes } = require('node:crypto');
const User = require('../models/User');
const Patient = require('../models/Patient');
const HospitalSettings = require('../models/HospitalSettings');
const router = require('../routes/analytics');
const { readDateRange } = require('../analytics/dateRange');
const { reportRegistry } = require('../reporting/reportRegistry');
const { readExportRequest } = require('../reporting/reportDownloads');
const { createReportDocument } = require('../reporting/reportDocument');
const { renderCsv, escapeCsv, sanitizeText } = require('../reporting/reportCsv');
const { reportFixtures, parseCsv } = require('./helpers/report-export-fixtures');
const { oid, mockAggregations } = require('./helpers/analytics-fixtures');

const now = new Date('2026-01-03T00:00:00Z');
const ids = ['overview', 'patients', 'appointments', 'clinical-activity', 'financial', 'inventory'];
const query = { format: 'csv', from: '2026-01-01', to: '2026-01-03' };
const requestPath = (type, queryString = new URLSearchParams(query)) => '/reports/' + type + '/export?' + queryString;

function documentFor(type, data) {
  const { from, to, interval } = data.range;
  const range = readDateRange({ from, to, interval });
  return createReportDocument(reportRegistry[type], data, range, now);
}

test('registry exports all six documented shapes with allowlisted sections and columns', () => {
  assert.deepEqual(Object.keys(reportRegistry), ids);
  for (const [type, data] of Object.entries(reportFixtures())) {
    data.currentSnapshot.patientName = 'PRIVATE';
    data.periodMetrics.phone = 'PRIVATE';
    data.dataQuality.invoiceId = 'PRIVATE';
    data.trends[0].metrics.receiptNumber = 'PRIVATE';
    const document = documentFor(type, data);
    const text = renderCsv(document).toString('utf8');
    const rows = parseCsv(text);
    assert.ok(rows.some((row) => row.metric === 'Report type' && row.value === type));
    assert.ok(rows.some((row) => row.section === 'Trends' && row.start_utc === data.trends[0].effectiveStart));
    assert.ok(rows.some((row) => row.section === 'Metric definitions' && row.date_basis));
    assert.doesNotMatch(text, /PRIVATE|\b[0-9a-f]{24}\b/);
    assert.equal(text.charCodeAt(0), 0xFEFF);
  }
});

test('strict export validation retains defaults, correct interval sets and safe filenames', () => {
  for (const type of ids) {
    const result = readExportRequest(type, { format: 'csv' }, now);
    assert.equal(result.range.bucketCount, 30);
    assert.equal(result.filename, `mediflow-${type}-2025-12-05-to-2026-01-03.csv`);
    assert.equal(readExportRequest(type, { ...query, interval: 'monthly' }, now).range.interval, 'monthly');
    if (['patients', 'appointments', 'clinical-activity'].includes(type)) {
      assert.equal(readExportRequest(type, { ...query, interval: 'weekly' }, now).range.interval, 'weekly');
    } else assert.throws(() => readExportRequest(type, { ...query, interval: 'weekly' }, now), { status: 400 });
  }
  assert.throws(() => readExportRequest('__proto__', query, now), { status: 404 });
  for (const bad of [{}, { format: 'xlsx' }, { format: ['csv', 'csv'] }, { format: 'csv', token: 'no' },
    { ...query, from: '2026-02-30' }, { ...query, from: '2025-01-01' }, { format: 'csv', to: '2026-01-01' },
    { ...query, interval: { key: 'daily' } }]) {
    assert.throws(() => readExportRequest('overview', bad, now), { status: 400 });
  }
});

test('CSV formula protection and quoting work independently and together', () => {
  for (const value of ['=1+1', '+1', '-2', '@SUM(1)', '\ttext', '\rtext', '\ntext', ' \u200B\u0000=1', ' \tline']) {
    assert.equal(sanitizeText(value), "'" + value);
  }
  const name = ' \t=नाम,"quoted"\r\nnext';
  assert.equal(escapeCsv(name), '" \t=नाम,""quoted""\r\nnext"');
  const data = reportFixtures().financial;
  data.breakdowns.billedByDoctor.rows[0].name = name;
  data.breakdowns.billedByDoctor.rows[0].id = 'PRIVATE_DUMMY_IDENTIFIER';
  const document = documentFor('financial', data);
  document.sections.push({ title: 'Test metric', rows: [{ metric: 'Signed numeric', value: '-1', numeric: true }] });
  const text = renderCsv(document).toString('utf8');
  assert.ok(parseCsv(text).some((row) => row.group === "'" + name));
  assert.equal(parseCsv(text).find((row) => row.metric === 'Signed numeric').value, '-1');
  assert.doesNotMatch(text, /PRIVATE_DUMMY_IDENTIFIER/);
});

test('rate numerators, exact paise, zero, unavailable and bounded Other totals remain distinct', () => {
  const fixtures = reportFixtures();
  const stock = fixtures.inventory;
  stock.currentSnapshot.valuation.physicalCostPaise = Number.MAX_SAFE_INTEGER;
  stock.currentSnapshot.valuation.usableCostPaise = null;
  stock.currentSnapshot.valuation.incompleteFields = ['usableCostPaise'];
  stock.breakdowns.issuedByDepartment.other = { count: 1, acquisitionCostPaise: 200, invalidValueCount: 0, valueOverflow: false };
  Object.assign(stock.breakdowns.issuedByDepartment, { totalGroups: 2, omittedGroups: 1 });
  const rows = parseCsv(renderCsv(documentFor('inventory', stock)).toString('utf8'));
  assert.ok(rows.some((row) => row.unit === 'INR' && row.value === '90071992547409.91'));
  assert.ok(rows.some((row) => row.unit === 'INR' && row.value === '0.00' && row.availability === ''));
  assert.ok(rows.some((row) => row.metric === 'Valuation / usable Cost' && row.value === '' && row.availability === 'Unavailable'));
  assert.ok(rows.some((row) => row.group === 'Other' && row.value === '2.00'));
  const rates = parseCsv(renderCsv(documentFor('appointments', fixtures.appointments)).toString('utf8'));
  assert.ok(rates.some((row) => row.unit === 'percent' && row.value === '66.67'));
  assert.ok(rates.some((row) => row.metric.endsWith('numerator') && row.value === '2'));
  assert.throws(() => renderCsv(documentFor('inventory', stock), undefined, 100), { status: 413 });
  stock.breakdowns.issuedByDepartment.rows = Array(21).fill(stock.breakdowns.issuedByDepartment.rows[0]);
  assert.throws(() => documentFor('inventory', stock), { status: 413 });
});

test('all export routes authenticate before reading and attach only complete CSV', async (t) => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  t.after(() => { delete process.env.JWT_SECRET; });
  const users = ['admin', 'patient', 'doctor', 'admin'].map((role, i) => ({ _id: oid(), role, isActive: i !== 3 }));
  t.mock.method(User, 'findById', async (id) => users.find((user) => user._id.equals(id)));
  const tokens = users.map(({ _id }) => jwt.sign({ sub: _id.toString() }, process.env.JWT_SECRET));
  const expired = jwt.sign({ sub: users[0]._id.toString() }, process.env.JWT_SECRET, { expiresIn: -60 });
  let transactions = 0;
  t.mock.method(mongoose.connection, 'transaction', async (callback, options) => {
    transactions++;
    assert.equal(options.readConcern.level, 'snapshot');
    return callback({});
  });
  mockAggregations(t, {});
  t.mock.method(HospitalSettings, 'findById', () => ({ lean() { return this; }, session: async () => null }));
  const server = express().use(router).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const fetchReport = (path, token) => fetch('http://127.0.0.1:' + server.address().port + path,
    { headers: token ? { Authorization: 'Bearer ' + token } : {} });
  for (const [token, status] of [[undefined, 401], ['invalid', 401], [expired, 401], ...tokens.slice(1).map((token) => [token, 403])]) {
    const response = await fetchReport(requestPath('overview'), token);
    assert.equal(response.status, status);
    assert.equal(response.headers.get('content-disposition'), null);
  }
  for (const type of ids) {
    const response = await fetchReport(requestPath(type), tokens[0]);
    assert.equal(response.status, 200, type);
    assert.equal(response.headers.get('content-type'), 'text/csv; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('content-disposition'), `attachment; filename="mediflow-${type}-2026-01-01-to-2026-01-03.csv"`);
    assert.ok(parseCsv(await response.text()).length > 10);
  }
  const pdf = await fetchReport(requestPath('appointments', 'format=pdf&from=2026-01-01&to=2026-01-03'), tokens[0]);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal(pdf.headers.get('content-disposition'), 'attachment; filename="mediflow-appointments-2026-01-01-to-2026-01-03.pdf"');
  assert.equal(pdf.headers.get('cache-control'), 'private, no-store');
  assert.equal(pdf.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(transactions, 7);
  assert.equal((await fetchReport(requestPath('overview', 'format=csv&format=csv'), tokens[0])).status, 400);
  assert.equal((await fetchReport(requestPath('unknown'), tokens[0])).status, 404);
  t.mock.method(Patient, 'aggregate', () => { throw new Error('PRIVATE stack'); });
  const bad = await fetchReport(requestPath('patients'), tokens[0]);
  assert.equal(bad.status, 500);
  assert.equal(bad.headers.get('content-disposition'), null);
  assert.doesNotMatch(await bad.text(), /PRIVATE/);

  let release, allAdmitted;
  let admitted = 0;
  const gate = new Promise((resolve) => { release = resolve; });
  const begun = new Promise((resolve) => { allAdmitted = resolve; });
  t.mock.method(mongoose.connection, 'transaction', async (callback) => {
    if (++admitted === 3) allAdmitted();
    await gate;
    return callback({});
  });
  const queued = ['csv', 'pdf', 'csv'].map((format) => fetchReport(requestPath('appointments',
    `format=${format}&from=2026-01-01&to=2026-01-03`), tokens[0]));
  try {
    await begun;
    const busy = await fetchReport(requestPath('appointments', 'format=pdf'), tokens[0]);
    assert.equal(busy.status, 503);
    assert.equal(busy.headers.get('content-disposition'), null);
  } finally {
    release();
    for (const response of await Promise.all(queued)) assert.equal(response.status, 200);
  }
  assert.equal((await fetchReport(requestPath('appointments', 'format=pdf'), tokens[0])).status, 200);
});

test('PDF draws all six normalized reports with numbered A4 pages and no unexpected source fields', async () => {
  const { renderReportPdf } = require('../reporting/reportPdf');
  const { pdfPages } = require('./helpers/report-export-fixtures');
  for (const [type, data] of Object.entries(reportFixtures())) {
    data.currentSnapshot.patientName = 'PRIVATE_PATIENT';
    data.trends[0].metrics.invoiceId = 'PRIVATE_INVOICE';
    const pdf = await renderReportPdf(documentFor(type, data));
    const pages = pdfPages(pdf);
    assert.ok(pages.length > 1, type);
    assert.match(pdf.toString('latin1'), /\/MediaBox \[0 0 595\.28 841\.89\]/);
    for (const [index, page] of pages.entries()) {
      assert.ok(page.includes('Page ' + (index + 1)));
      assert.ok(page.includes('Confidential administrative report'));
      assert.ok(page.includes('MediFlow'));
    }
    assert.match(pages[0], /Report summary/);
    assert.match(pages.join('\n'), /Metric definitions/);
    assert.match(pages.at(-1), /Report limitations/);
    assert.doesNotMatch(pages.join('\n'), /PRIVATE_|\b[0-9a-f]{24}\b/);
  }
});

test('PDF wraps long ranked names, repeats table headers and preserves Other and exact INR', async () => {
  const { renderReportPdf, displayValue } = require('../reporting/reportPdf');
  const { pdfPages } = require('./helpers/report-export-fixtures');
  const data = reportFixtures().financial;
  const group = data.breakdowns.billedByDoctor;
  group.rows = Array.from({ length: 20 }, (_, i) => ({
    ...group.rows[0], name: 'Rank ' + (i + 1) + ' Anaïs D’Silva — ' + 'historical group name '.repeat(5) + 'last-word',
  }));
  Object.assign(group.ranking, { totalGroups: 21, returnedGroups: 20, omittedGroups: 1 });
  group.other = { amountPaise: 12345, count: 1 };
  data.currentSnapshot.totalBilledPaise = Number.MAX_SAFE_INTEGER;
  data.currentSnapshot.totalOutstandingPaise = 0;
  data.currentSnapshot.totalCollectedPaise = null;
  const pages = pdfPages(await renderReportPdf(documentFor('financial', data)));
  const text = pages.join('\n');
  assert.match(text, /INR 9,00,71,99,25,47,409\.91/);
  assert.match(text, /INR 0\.00/);
  assert.match(text, /Unavailable/);
  assert.match(text, /Anaïs D’Silva/);
  assert.match(text, /Other/);
  assert.match(text, /INR 123\.45/);
  assert.equal(text.match(/last-word/g).length >= 20, true);
  assert.ok(pages.some((page) => /Doctor issuance \(continued\)[\s\S]+Metric[\s\S]+Unit and date basis/.test(page)));
  assert.equal(displayValue({ value: '16.67', unit: 'percent', numeric: true }), '16.67%');
  group.rows.push(group.rows[0]);
  assert.throws(() => documentFor('financial', data), { status: 413 });
});

test('PDF validates font coverage and empty reports and fails closed on limits or rendering errors', async () => {
  const { renderReportPdf, pdfText } = require('../reporting/reportPdf');
  const { pdfPages } = require('./helpers/report-export-fixtures');
  const data = reportFixtures().financial;
  data.breakdowns.paymentMethods = [];
  data.breakdowns.billedByDoctor.rows = [];
  const document = documentFor('financial', data);
  assert.match(pdfPages(await renderReportPdf(document)).join('\n'), /No rows for this section/);
  assert.equal(pdfText('Ame\u0301lie\tX\r\nY'), 'Amélie X\nY');
  for (const value of ['नाम', '😀', '₹', 'zero\u200Bwidth']) {
    assert.throws(() => pdfText(value), { status: 422 });
  }
  data.breakdowns.collectedByDoctor.rows[0].name = 'Unsupported 😀';
  await assert.rejects(renderReportPdf(documentFor('financial', data)), { status: 422 });
  await assert.rejects(renderReportPdf(document, undefined, { maxPages: 1 }), { status: 413 });
  await assert.rejects(renderReportPdf(document, undefined, { maxBytes: 250 }), { status: 413 });
  document.sections[0].rows[0].value = 'invalid amount';
  await assert.rejects(renderReportPdf(document), /Invalid exact INR value/);
});

test('PDF layout yields to a deadline or cancellation between row batches', async () => {
  const { renderReportPdf } = require('../reporting/reportPdf');
  const { withReadBudget } = require('../reporting/readBudget');
  const { setImmediate: yieldTurn } = require('node:timers/promises');
  const document = documentFor('overview', reportFixtures().overview);
  const controller = new AbortController();
  const rendering = withReadBudget((budget) => renderReportPdf(document, () => budget.check()), { signal: controller.signal });
  await yieldTurn();
  controller.abort();
  await assert.rejects(rendering, { status: 503 });
  let elapsed = 0;
  await assert.rejects(withReadBudget((budget) => renderReportPdf(document, () => {
    elapsed++;
    budget.check();
  }), { milliseconds: 30, clock: () => elapsed }), { status: 503 });
});
