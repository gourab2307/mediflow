import test from 'node:test';
import assert from 'node:assert/strict';
import { doctorBookingStatusChange, doctorBookingStatusRead, validStatusProfile } from './doctorBookingStatusApi.js';

const response = (status) => ({ success: true, data: { doctor: { name: 'Dr Rao', availabilityStatus: status } } });

test('accepts actual settings profile statuses only', () => {
  assert.equal(Boolean(validStatusProfile(response('Available'))), true);
  assert.equal(Boolean(validStatusProfile(response('Unavailable'))), true);
  assert.equal(Boolean(validStatusProfile(response('Away'))), false);
  assert.equal(Boolean(validStatusProfile({ success: true, data: {} })), false);
});

test('reads profile and updates status using authenticated PATCH, returning confirmed status', async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, json: async () => response(init.method === 'PATCH' ? 'Unavailable' : 'Available') };
  };
  try {
    const signal = new AbortController().signal;
    assert.equal(await doctorBookingStatusRead('token', signal), 'Available');
    assert.equal(await doctorBookingStatusChange('token', 'Unavailable', signal), 'Unavailable');
    assert.match(calls[0].url, /\/settings\/profile$/);
    assert.match(calls[1].url, /\/settings\/availability-status$/);
    assert.equal(calls[1].init.method, 'PATCH');
    assert.equal(calls[1].init.headers.Authorization, 'Bearer token');
    assert.deepEqual(JSON.parse(calls[1].init.body), { availabilityStatus: 'Unavailable' });
  } finally { globalThis.fetch = original; }
});

test('does not accept unconfirmed server status or unsupported status', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => response('Available') });
  try {
    await assert.rejects(() => doctorBookingStatusChange('token', 'Unavailable', new AbortController().signal), /did not confirm/);
    assert.throws(() => doctorBookingStatusChange('token', 'Away', new AbortController().signal), /Invalid availability status/);
  } finally { globalThis.fetch = original; }
});

test('authorization and network failures preserve error status and allow refresh', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 403, json: async () => ({ success: false }) });
  try {
    await assert.rejects(() => doctorBookingStatusRead('token', new AbortController().signal), (error) => error.status === 403);
    globalThis.fetch = async () => { throw new TypeError('network'); };
    await assert.rejects(() => doctorBookingStatusRead('token', new AbortController().signal), /Could not reach/);
  } finally { globalThis.fetch = original; }
});
