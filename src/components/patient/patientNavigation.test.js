import assert from 'node:assert/strict';
import test from 'node:test';
import { canLeavePatientModule, patientInitials, patientNavigation } from './patientNavigation.js';

test('patient navigation has seven distinct, ordered sections', () => {
  assert.deepEqual(patientNavigation.map(({ name }) => name), [
    'Overview', 'Book Appointment', 'My Appointments', 'Medical Records',
    'My Prescriptions', 'Billing & Payments', 'Settings',
  ]);
  assert.equal(new Set(patientNavigation.map(({ name }) => name)).size, 7);
  assert.ok(patientNavigation.every(({ icon }) => typeof icon === 'object' || typeof icon === 'function'));
});

test('navigation guard asks before discarding edits', () => {
  let prompts = 0;
  const confirm = () => { prompts += 1; return false; };
  assert.equal(canLeavePatientModule(() => false, confirm), true);
  assert.equal(prompts, 0);
  assert.equal(canLeavePatientModule(() => true, confirm), false);
  assert.equal(prompts, 1);
  assert.equal(canLeavePatientModule(() => true, () => true), true);
});

test('patient initials safely handle missing and long names', () => {
  assert.equal(patientInitials('Ada Lovelace'), 'AL');
  assert.equal(patientInitials('  Ada  '), 'A');
  assert.equal(patientInitials(''), 'P');
});
