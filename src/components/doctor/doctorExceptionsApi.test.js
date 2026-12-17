import test from 'node:test';
import assert from 'node:assert/strict';
import { doctorExceptionDelete, doctorExceptionList, doctorExceptionSave, exceptionPayload,
  monthRange, utcDate, validateException } from './doctorExceptionsApi.js';

const record = { date: '2026-12-18', revision: 1, fullDay: true, blockedIntervals: [], reason: 'Personal', updatedAt: '2026-12-17T00:00:00Z' };

test('UTC month and exception dates are validated', () => {
  assert.deepEqual(monthRange('2028-02'), { from: '2028-02-01', to: '2028-02-29' });
  assert.equal(utcDate('2026-02-29'), false);
  assert.equal(utcDate('2026-12-18'), true);
});

test('full and partial leave enforce backend interval and reason limits', () => {
  assert.equal(validateException({ fullDay: true, blockedIntervals: [], reason: '' }), '');
  const partial = { fullDay: false, blockedIntervals: [
    { startTime: '09:00', endTime: '10:00' }, { startTime: '10:00', endTime: '11:00' }], reason: 'Visit' };
  assert.equal(validateException(partial), '');
  assert.equal(exceptionPayload(partial, 2).expectedRevision, 2);
  partial.blockedIntervals[1].startTime = '09:30';
  assert.match(validateException(partial), /cannot overlap/);
  partial.blockedIntervals[1].startTime = '10:00';
  partial.fullDay = true;
  assert.match(validateException(partial), /cannot include/);
  partial.fullDay = false;
  partial.reason = 'x'.repeat(501);
  assert.match(validateException(partial), /500/);
});

test('month read, revisioned write and delete use authenticated endpoint contracts', async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    if (init.method === 'DELETE') return { ok: true, json: async () => ({ success: true, data: { date: record.date, deleted: true } }) };
    if (init.method === 'PUT') return { ok: true, json: async () => ({ success: true, data: { ...record, revision: 2 } }) };
    return { ok: true, json: async () => ({ success: true, timezone: 'UTC', from: '2026-12-01', to: '2026-12-31', data: [record] }) };
  };
  try {
    const signal = new AbortController().signal;
    assert.equal((await doctorExceptionList('token', '2026-12', signal)).length, 1);
    assert.equal((await doctorExceptionSave('token', record.date, record, 1, signal)).revision, 2);
    assert.deepEqual(await doctorExceptionDelete('token', record.date, 2, signal), { date: record.date, deleted: true });
    assert.match(calls[0].url, /\?from=2026-12-01&to=2026-12-31$/);
    assert.equal(calls[1].init.headers.Authorization, 'Bearer token');
    assert.deepEqual(JSON.parse(calls[1].init.body), { expectedRevision: 1, fullDay: true, blockedIntervals: [], reason: 'Personal' });
    assert.match(calls[2].url, /expectedRevision=2$/);
  } finally { globalThis.fetch = original; }
});

test('409 carries safe appointment conflict without clinical details', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 409, json: async () => ({ success: false,
    conflict: { date: '2026-12-18', startTime: '10:00', endTime: '10:30', reason: 'private' } }) });
  try {
    await assert.rejects(() => doctorExceptionSave('token', record.date, record, 1, new AbortController().signal), (error) =>
      error.status === 409 && error.conflict.date === record.date && !Object.hasOwn(error.conflict, 'reason'));
  } finally { globalThis.fetch = original; }
});
