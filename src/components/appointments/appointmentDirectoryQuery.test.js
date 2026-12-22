import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appointmentPagePath, isCurrentAppointmentPage, validAppointmentPage } from './appointmentDirectoryQuery.js';
import { doctorSelectorChoices } from '../doctor/doctorDirectoryQuery.js';

test('appointment page sends only current server-side filters and UTC date text', () => {
  const query = new URLSearchParams(appointmentPagePath({ page: 3, limit: 10, search: 'Patient [A]',
    status: 'Confirmed', doctorId: 'doctor-id', departmentId: 'department-id', date: '2026-12-25' }).slice(1));
  assert.deepEqual(Object.fromEntries(query), { page: '3', limit: '10', sort: 'appointmentDate',
    direction: 'desc', search: 'Patient [A]', status: 'Confirmed', doctorId: 'doctor-id',
    departmentId: 'department-id', date: '2026-12-25' });
  const clear = new URLSearchParams(appointmentPagePath({ page: 1, limit: 10, search: '',
    status: 'All', doctorId: 'All', departmentId: 'All', date: '' }).slice(1));
  assert.equal(clear.has('status'), false);
  assert.equal(clear.has('doctorId'), false);
});

test('stale or cancelled appointment results cannot replace a newer page', () => {
  const old = new AbortController();
  assert.equal(isCurrentAppointmentPage(old.signal, 'old', 'new'), false);
  old.abort();
  assert.equal(isCurrentAppointmentPage(old.signal, 'old', 'old'), false);
  assert.equal(isCurrentAppointmentPage(new AbortController().signal, 'new', 'new'), true);
});

test('appointment list metadata and beyond-page doctor choices remain available', () => {
  const result = { data: [], pagination: { page: 1, total: 0, totalPages: 0 },
    summary: { total: 0, Pending: 0, Confirmed: 0, Completed: 0, Cancelled: 0, Rejected: 0 } };
  assert.equal(validAppointmentPage(result), true);
  assert.equal(validAppointmentPage({ ...result, pagination: null }), false);
  const choices = Array.from({ length: 20 }, (_, index) => ({ _id: String(index), name: String(index) }));
  const selected = { _id: '25', name: 'Doctor 25' };
  assert.equal(doctorSelectorChoices(choices, selected, selected._id)[0], selected);
});
