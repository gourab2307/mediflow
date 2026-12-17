import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyWeek, formFromAvailability, validateAvailability, availabilityPayload, validAvailability,
  doctorAvailabilityRead, doctorAvailabilitySave } from './doctorAvailabilityApi.js';

const configured = (revision = 1) => ({ configured: true, timezone: 'UTC', revision, slotDurationMinutes: 30,
  weeklyHours: emptyWeek(), updatedAt: '2026-12-17T00:00:00.000Z' });

test('unconfigured state remains distinct from a saved all-off week', () => {
  const absent = { configured: false, timezone: 'UTC', revision: 0, slotDurationMinutes: null, weeklyHours: null, updatedAt: null };
  assert.equal(validAvailability(absent), true);
  assert.deepEqual(formFromAvailability(absent), { slotDurationMinutes: 30, weeklyHours: emptyWeek() });
  assert.equal(validAvailability(configured()), true);
});

test('seven UTC days, interval ordering, adjacency, bounds and slot duration', () => {
  const form = formFromAvailability(configured());
  form.weeklyHours[1].intervals = [{ startTime: '09:00', endTime: '12:00' }, { startTime: '12:00', endTime: '17:00' }];
  assert.equal(validateAvailability(form), '');
  assert.equal(availabilityPayload(form, 2).expectedRevision, 2);
  form.weeklyHours[1].intervals[1].startTime = '11:59';
  assert.match(validateAvailability(form), /cannot overlap/);
  form.weeklyHours[1].intervals[1].startTime = '12:00';
  form.weeklyHours[1].intervals[0].startTime = '9:00';
  assert.match(validateAvailability(form), /HH:mm/);
  form.weeklyHours[1].intervals[0].startTime = '09:00';
  form.slotDurationMinutes = 121;
  assert.match(validateAvailability(form), /5 to 120/);
  form.slotDurationMinutes = 30;
  form.weeklyHours[1].intervals = Array.from({ length: 9 }, () => ({ startTime: '09:00', endTime: '10:00' }));
  assert.match(validateAvailability(form), /eight intervals/);
});

test('revisioned save serializes only allowed fields and rejects stale success response', async () => {
  const original = globalThis.fetch;
  let sent;
  globalThis.fetch = async (_, init) => { sent = JSON.parse(init.body); return { ok: true, status: 200,
    json: async () => ({ success: true, data: configured(3) }) }; };
  try {
    const data = await doctorAvailabilitySave('token', formFromAvailability(configured()), 2, new AbortController().signal);
    assert.equal(data.revision, 3);
    assert.deepEqual(Object.keys(sent).sort(), ['expectedRevision', 'slotDurationMinutes', 'timezone', 'weeklyHours']);
    await assert.rejects(() => doctorAvailabilitySave('token', formFromAvailability(configured()), 1, new AbortController().signal), /unexpected revision/);
  } finally { globalThis.fetch = original; }
});

test('appointment conflict exposes safe UTC time and retains 409 status', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 409, json: async () => ({ success: false,
    conflict: { date: '2026-12-18', startTime: '10:00', endTime: '10:30', appointmentId: 'opaque' } }) });
  try {
    await assert.rejects(() => doctorAvailabilityRead('token', new AbortController().signal), (error) =>
      error.status === 409 && error.conflict.date === '2026-12-18');
  } finally { globalThis.fetch = original; }
});
