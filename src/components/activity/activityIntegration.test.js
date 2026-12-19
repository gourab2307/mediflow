import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import catalog from '../../../server/activity/activityCatalog.js';
import { activityActions, activityRequest, validActivityPage } from './activityApi.js';
import { activityActionLabel, activityIcon, activityRoleLabels, activityRoleStyles,
  safeActivityView } from './activityPresentation.js';

const row = { id: 'activityLog:507f1f77bcf86cd799439011', source: 'activityLog',
  module: 'Clinical', action: 'MedicalRecordRelease', summary: 'Medical record released to patient',
  timestamp: '2026-12-18T12:00:00.000Z', actor: { id: '507f1f77bcf86cd799439012', name: 'Doctor', role: 'doctor' },
  metadata: { clinicalNotes: 'PRIVATE', token: 'PRIVATE' }, entity: { patient: 'PRIVATE' } };
const page = { success: true, count: 1, data: [row], pagination: { page: 1, limit: 10, total: 1, totalPages: 1 } };
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('frontend action filters use every exact backend module and action identifier', () => {
  for (const [module, actions] of Object.entries(catalog.actions)) {
    assert.deepEqual([...activityActions[module]].sort(), Object.keys(actions).sort(), module);
  }
  for (const [module, action] of [
    ['Patient', 'Update'], ['Authentication', 'PatientPasswordChange'],
    ['Clinical', 'MedicalRecordRelease'], ['Clinical', 'ConsultationFinalize'],
    ['Clinical', 'AvailabilityUpdate'], ['Clinical', 'ScheduleExceptionUpsert'],
    ['Clinical', 'ScheduleExceptionDelete'],
  ]) {
    assert.ok(activityActions[module].includes(action));
    assert.equal(validActivityPage({ ...page, data: [{ ...row, module, action }] }), true);
  }
});
test('new actions have readable labels, module-specific icons and role styles', () => {
  assert.equal(activityActionLabel('PatientPasswordChange'), 'Patient password changed');
  assert.equal(activityActionLabel('Update', 'Patient'), 'Patient profile updated');
  assert.equal(activityActionLabel('MedicalRecordRelease'), 'Medical record released');
  assert.equal(activityActionLabel('ConsultationFinalize'), 'Consultation finalized');
  assert.notEqual(activityIcon('Clinical', 'MedicalRecordRelease'), activityIcon('Clinical', 'DoctorUpdate'));
  assert.notEqual(activityIcon('Authentication', 'PatientPasswordChange'), activityIcon('Authentication', 'Login'));
  for (const role of ['admin', 'doctor', 'patient']) {
    assert.equal(typeof activityRoleLabels[role], 'string');
    assert.match(activityRoleStyles[role], /text-mf-/);
  }
});
test('activity display projection excludes clinical content, credentials and internal metadata', () => {
  const view = safeActivityView(row);
  assert.deepEqual(Object.keys(view).sort(), ['action', 'actionLabel', 'actor', 'id', 'module', 'summary', 'timestamp']);
  assert.deepEqual(view.actor, { name: 'Doctor', role: 'doctor' });
  assert.equal(JSON.stringify(view).includes('PRIVATE'), false);
  assert.equal(validActivityPage(page), true);
});
test('server-side action filtering, search and pagination send exact new identifiers', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => { calls.push({ url, options }); return Response.json(page); };
  await activityRequest('token', { module: 'Clinical', action: 'MedicalRecordRelease', role: 'doctor',
    search: 'released', page: 2, limit: 10 }, new AbortController().signal);
  const query = new URL(calls[0].url).searchParams;
  assert.equal(query.get('module'), 'Clinical');
  assert.equal(query.get('action'), 'MedicalRecordRelease');
  assert.equal(query.get('role'), 'doctor');
  assert.equal(query.get('search'), 'released');
  assert.equal(query.get('page'), '2');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer token');
  assert.equal(calls[0].options.cache, 'no-store');
});
