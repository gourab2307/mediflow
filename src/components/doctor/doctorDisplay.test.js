import test from 'node:test';
import assert from 'node:assert/strict';
import { doctorDescriptor, doctorInitials } from './doctorDisplay.js';

test('doctor identity formatting excludes title and duplicate specialty', () => {
  assert.equal(doctorInitials('Dr. Asha Rao'), 'AR');
  assert.equal(doctorInitials('Dr Asha'), 'AS');
  assert.equal(doctorInitials(''), 'DR');
  assert.equal(doctorDescriptor('General', 'general'), 'General');
  assert.equal(doctorDescriptor('Cardiology', 'Medicine'), 'Cardiology · Medicine');
});
