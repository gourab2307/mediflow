import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isCurrentPatientPage, patientPagePath, validPatientPage } from './patientDirectoryQuery.js';

test('patient list requests contain only bounded current-page filters', () => {
  const query = new URLSearchParams(patientPagePath({ status: 'archived', page: 3, limit: 10,
    search: 'Asha [1]', gender: 'Female' }).slice(1));
  assert.deepEqual(Object.fromEntries(query), { status: 'archived', page: '3', limit: '10',
    sort: 'createdAt', direction: 'desc', search: 'Asha [1]', gender: 'Female' });
  assert.equal(new URLSearchParams(patientPagePath({ status: 'active', page: 1, limit: 10,
    search: '', gender: '' }).slice(1)).has('search'), false);
});

test('outdated and aborted patient-list responses cannot replace the current page', () => {
  const old = new AbortController();
  const current = new AbortController();
  assert.equal(isCurrentPatientPage(old.signal, 'active|1', 'active|2'), false);
  old.abort();
  assert.equal(isCurrentPatientPage(old.signal, 'active|1', 'active|1'), false);
  assert.equal(isCurrentPatientPage(current.signal, 'active|2', 'active|2'), true);
});

test('patient list response requires pagination and summary metadata', () => {
  const result = { data: [], pagination: { page: 9, limit: 10, total: 0, totalPages: 0 },
    summary: { total: 0, active: 0, archived: 0 } };
  assert.equal(validPatientPage(result), true);
  assert.equal(validPatientPage({ ...result, pagination: null }), false);
  assert.equal(validPatientPage({ ...result, summary: null }), false);
});
