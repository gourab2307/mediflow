const assert = require('node:assert/strict');
const { test } = require('node:test');
const mongoose = require('mongoose');
const DoctorAvailability = require('../models/DoctorAvailability');
const DoctorScheduleException = require('../models/DoctorScheduleException');

const id = () => new mongoose.Types.ObjectId();
const week = () => Array.from({ length: 7 }, (_, weekday) => ({ weekday, intervals: [] }));
const validAvailability = () => ({ doctor: id(), weeklyHours: week() });
const validException = () => ({ doctor: id(), date: new Date('2026-12-16T00:00:00.000Z'), fullDay: true });
const invalid = async (Model, value) => Boolean(await new Model(value).validate().then(() => null, (error) => error));

test('weekly UTC availability supports breaks, days off and safe defaults', async () => {
  const value = validAvailability();
  value.weeklyHours[1].intervals = [{ startTime: '09:00', endTime: '12:00' }, { startTime: '13:00', endTime: '17:00' }];
  const schedule = new DoctorAvailability(value);
  await schedule.validate();
  assert.equal(schedule.timezone, 'UTC');
  assert.equal(schedule.slotDurationMinutes, 30);
  assert.equal(schedule.revision, 0);
  assert.deepEqual(schedule.weeklyHours[0].intervals, []);
});

test('weekly availability rejects malformed and overlapping intervals and incomplete weeks', async () => {
  for (const intervals of [
    [{ startTime: '09:00', endTime: '09:00' }],
    [{ startTime: '25:00', endTime: '26:00' }],
    [{ startTime: '10:00', endTime: '09:00' }],
    [{ startTime: '09:00', endTime: '12:00' }, { startTime: '11:59', endTime: '14:00' }],
    [{ startTime: '13:00', endTime: '14:00' }, { startTime: '09:00', endTime: '12:00' }],
    Array.from({ length: 9 }, (_, index) => ({ startTime: `0${index}:00`, endTime: `0${index}:30` })),
  ]) {
    const value = validAvailability(); value.weeklyHours[0].intervals = intervals;
    assert.equal(await invalid(DoctorAvailability, value), true, JSON.stringify(intervals));
  }
  for (const days of [week().slice(0, 6), [...week().slice(0, 6), { weekday: 5, intervals: [] }],
    [...week()].reverse(), {}]) {
    assert.equal(await invalid(DoctorAvailability, { doctor: id(), weeklyHours: days }), true);
  }
  for (const [field, value] of [['slotDurationMinutes', 4], ['slotDurationMinutes', 121], ['slotDurationMinutes', 7.5],
    ['slotDurationMinutes', '30'], ['revision', -1], ['revision', 1.5], ['revision', Number.MAX_SAFE_INTEGER + 1],
    ['revision', '2'], ['timezone', 'Asia/Kolkata'], ['doctor', null]]) {
    assert.equal(await invalid(DoctorAvailability, { ...validAvailability(), [field]: value }), true, field);
  }
});

test('schedule exceptions validate normalized UTC dates, full days and bounded blocks', async () => {
  const fullDay = new DoctorScheduleException(validException());
  await fullDay.validate();
  assert.equal(fullDay.revision, 0);
  await new DoctorScheduleException({ ...validException(), fullDay: false, blockedIntervals: [
    { startTime: '09:00', endTime: '10:00' }, { startTime: '10:00', endTime: '11:00' }], reason: 'Leave' }).validate();
  for (const values of [
    { date: new Date('2026-12-16T01:00:00Z') }, { date: '2026-12-16' }, { date: new Date('invalid') },
    { fullDay: false }, { fullDay: true, blockedIntervals: [{ startTime: '09:00', endTime: '10:00' }] },
    { fullDay: false, blockedIntervals: [{ startTime: '09:00', endTime: '11:00' }, { startTime: '10:00', endTime: '12:00' }] },
    { fullDay: false, blockedIntervals: Array.from({ length: 17 }, (_, index) => ({ startTime: `${String(index).padStart(2, '0')}:00`, endTime: `${String(index).padStart(2, '0')}:30` })) },
    { reason: 'x'.repeat(501) }, { doctor: null }, { revision: -1 },
    { revision: 1.5 }, { revision: Number.MAX_SAFE_INTEGER + 1 }, { revision: '2' },
  ]) assert.equal(await invalid(DoctorScheduleException, { ...validException(), ...values }), true, JSON.stringify(values));
});

test('availability and exception unique lookup indexes are declared', () => {
  assert.ok(DoctorAvailability.schema.indexes().some(([keys, options]) => keys.doctor === 1 && options.unique));
  assert.ok(DoctorScheduleException.schema.indexes().some(([keys, options]) => keys.doctor === 1 && keys.date === 1 && options.unique));
  assert.ok(DoctorScheduleException.schema.indexes().some(([keys]) => keys.date === 1 && keys.doctor === 1));
});
