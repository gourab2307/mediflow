import assert from 'node:assert/strict';
import { test } from 'node:test';
import { doctorPagePath, doctorSelectorChoices, isCurrentDoctorPage, validDoctorPage } from './doctorDirectoryQuery.js';

test('doctor page query preserves current filters and deterministic sorting', () => {
  const query = new URLSearchParams(doctorPagePath({ page: 2, limit: 10, search: 'Doctor [25]',
    status: 'active', departmentId: '507f1f77bcf86cd799439011' }).slice(1));
  assert.deepEqual(Object.fromEntries(query), { page: '2', limit: '10', sort: 'createdAt', direction: 'desc',
    status: 'active', search: 'Doctor [25]', departmentId: '507f1f77bcf86cd799439011' });
});

test('stale or cancelled doctor pages cannot replace a newer request', () => {
  const old = new AbortController();
  assert.equal(isCurrentDoctorPage(old.signal, 'search-one', 'search-two'), false);
  old.abort();
  assert.equal(isCurrentDoctorPage(old.signal, 'search-one', 'search-one'), false);
  assert.equal(isCurrentDoctorPage(new AbortController().signal, 'search-two', 'search-two'), true);
});

test('selector keeps an assigned doctor beyond the first page without duplicating current choices', () => {
  const choices = Array.from({ length: 20 }, (_, index) => ({ _id: String(index), name: `Doctor ${index}` }));
  const selected = { _id: '25', name: 'Doctor 25' };
  assert.deepEqual(doctorSelectorChoices(choices, selected, selected._id), [selected, ...choices]);
  assert.equal(doctorSelectorChoices(choices, choices[0], choices[0]._id).length, 20);
});

test('doctor list requires pagination and summary metadata', () => {
  const result = { data: [], pagination: { page: 1, total: 0, totalPages: 0 },
    summary: { total: 0, active: 0, inactive: 0 } };
  assert.equal(validDoctorPage(result), true);
  assert.equal(validDoctorPage({ ...result, summary: null }), false);
});
