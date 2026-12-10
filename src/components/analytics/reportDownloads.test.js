import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportUrl, reportError, reportFailure, reportIntervals, reportTypes, requestReport, safeFilename, startReportDownload } from './reportDownloads.js';

const range = { from: '2026-01-01', to: '2026-01-03', interval: 'daily' };
test('six report routes and interval sets use validated UTC parameters', () => {
  assert.deepEqual(reportTypes.map((item) => item.id), ['overview', 'patients', 'appointments', 'clinical-activity', 'financial', 'inventory']);
  for (const report of reportTypes) for (const format of ['pdf', 'csv']) {
    const url = new URL(exportUrl(report.id, format, range));
    assert.equal(url.pathname, `/api/analytics/reports/${report.id}/export`);
    assert.deepEqual(Object.fromEntries(url.searchParams), { format, ...range });
    assert.equal(reportError(report.id, format, range), '');
  }
  assert.deepEqual(reportIntervals('clinical-activity'), ['daily', 'weekly', 'monthly']);
  assert.deepEqual(reportIntervals('overview'), ['daily', 'monthly']);
  assert.match(reportError('overview', 'pdf', { ...range, interval: 'weekly' }), /supported reporting interval/);
  assert.match(reportError('patients', 'csv', { ...range, from: '2026-02-30' }), /valid UTC/);
  assert.match(reportError('patients', 'csv', { ...range, from: '2026-01-04' }), /on or before/);
  assert.match(reportError('patients', 'csv', { ...range, to: '2026-05-01' }), /92/);
  assert.match(reportError('unknown', 'pdf', range), /supported report/);
});
test('server filename must be safe and retain the selected extension', () => {
  assert.equal(safeFilename('attachment; filename="mediflow-financial-2026-01-01-to-2026-01-03.pdf"', 'financial', 'pdf', range), 'mediflow-financial-2026-01-01-to-2026-01-03.pdf');
  for (const header of ['attachment; filename="../../bad.pdf"', 'attachment; filename="bad.csv"', 'attachment; filename="bad\n.pdf"', 'inline; filename="bad.pdf"', 'attachment; filename*=UTF-8\'\'bad.pdf']) {
    assert.equal(safeFilename(header, 'financial', 'pdf', range), 'mediflow-financial-2026-01-01-to-2026-01-03.pdf');
  }
});
test('authenticated binary download rejects JSON and sanitized errors', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).searchParams.get('format'), 'pdf');
    assert.equal(options.headers.Authorization, 'Bearer synthetic-token');
    assert.equal(options.cache, 'no-store');
    return new Response(new Blob(['%PDF-1.7 body']), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="safe.pdf"' } });
  });
  const config = { type: 'financial', format: 'pdf', range };
  const signal = new AbortController().signal;
  assert.equal((await requestReport(config, 'synthetic-token', signal)).filename, 'safe.pdf');
  fetch.mock.mockImplementation(async () => Response.json({ success: false, message: 'PRIVATE' }, { status: 500 }));
  await assert.rejects(requestReport(config, 'synthetic-token', signal), { status: 500, message: reportFailure(500).message });
  fetch.mock.mockImplementation(async () => Response.json({ success: false }, { status: 200 }));
  await assert.rejects(requestReport(config, 'synthetic-token', signal), /unexpected file type/);
  fetch.mock.mockImplementation(async () => new Response(new Blob(['%PDF-']), { headers: { 'Content-Type': 'application/pdf' } }));
  const controller = new AbortController();
  const pending = requestReport(config, 'synthetic-token', controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
});
test('CSV accepts Unicode and Blob URLs are revoked after clicking', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(new Blob(['\uFEFFsection,value\r\nनाम,1\r\n']), { headers: { 'Content-Type': 'text/csv; charset=utf-8' } }));
  const result = await requestReport({ type: 'patients', format: 'csv', range }, 'token', new AbortController().signal);
  assert.match(await result.blob.text(), /नाम/);
  const events = [];
  const environment = { URL: { createObjectURL: () => { events.push('create'); return 'blob:synthetic'; }, revokeObjectURL: () => events.push('revoke') },
    document: { createElement: () => ({ click: () => events.push('click'), remove: () => events.push('remove') }), body: { append: () => events.push('append') } },
    setTimeout: (callback) => { callback(); } };
  startReportDownload(result.blob, result.filename, environment);
  assert.deepEqual(events, ['create', 'append', 'click', 'remove', 'revoke']);
});
test('frontend error guidance distinguishes configuration, sign-in, CSV fallback and retry', () => {
  for (const status of [400, 401, 403, 404, 413, 422, 503, 500]) assert.ok(reportFailure(status).advice);
  assert.match(reportFailure(422).advice, /CSV/);
  assert.match(reportFailure(503).advice, /Retry/);
  assert.match(reportFailure(400).advice, /Change/);
});
