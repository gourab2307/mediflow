import assert from 'node:assert/strict';
import test from 'node:test';
import { availableSlotsRequest, bookingWindow, calendarMonth, dateInWindow,
  retainAvailableSlot, shiftMonth, slotPeriod, validSlots } from './patientSlotsApi.js';

const date = '2026-12-18';
const slot = { startTime: '09:00', endTime: '09:30' };
const payload = { success: true, date, timezone: 'UTC', configured: true,
  slotDurationMinutes: 30, slots: [slot], total: 1 };

test('UTC booking window is inclusive and calendar handles month boundaries', () => {
  const window = bookingWindow(new Date('2026-12-18T23:59:59Z'));
  assert.equal(window.first, date);
  assert.equal(window.last, '2027-03-18');
  assert.equal(dateInWindow('2026-12-17', window), false);
  assert.equal(dateInWindow(date, window), true);
  assert.equal(dateInWindow(window.last, window), true);
  assert.equal(dateInWindow('2027-03-19', window), false);
  assert.equal(dateInWindow('2026-02-30', window), false);
  assert.equal(calendarMonth('2027-02').dates.length, 28);
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
});

test('only actual returned slots remain selected', () => {
  assert.deepEqual(retainAvailableSlot(slot, payload), slot);
  assert.equal(retainAvailableSlot(slot, { ...payload, slots: [], total: 0 }), null);
  assert.equal(retainAvailableSlot(slot, { ...payload, configured: false, slots: [], total: 0 }), null);
  assert.equal(retainAvailableSlot(null, payload), null);
  assert.equal(slotPeriod('11:59'), 'Morning');
  assert.equal(slotPeriod('12:00'), 'Afternoon');
  assert.equal(slotPeriod('17:00'), 'Evening');
  assert.equal(validSlots({ ...payload, configured: false, slotDurationMinutes: null, slots: [], total: 0 }, date), true);
  assert.equal(validSlots({ ...payload, total: 2 }, date), false);
});

test('slot request rejects empty, unavailable and stale responses', async () => {
  const original = globalThis.fetch;
  const today = new Date().toISOString().slice(0, 10);
  const empty = { ...payload, date: today, slots: [], total: 0 };
  try {
    globalThis.fetch = async () => ({ ok: true, json: async () => empty });
    assert.equal((await availableSlotsRequest('doctor', today, 'token', new AbortController().signal)).total, 0);
    globalThis.fetch = async () => ({ ok: false, status: 409 });
    await assert.rejects(availableSlotsRequest('doctor', today, 'token', new AbortController().signal),
      (error) => error.status === 409);
    let resolveFetch;
    globalThis.fetch = () => new Promise((resolve) => { resolveFetch = resolve; });
    const controller = new AbortController();
    const pending = availableSlotsRequest('doctor', today, 'token', controller.signal);
    controller.abort();
    resolveFetch({ ok: true, json: async () => empty });
    await assert.rejects(pending);
  } finally { globalThis.fetch = original; }
});
