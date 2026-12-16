import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appointmentSeries, chartRows, moduleTarget, revenueSeries } from './dashboardView.js';

test('maps dashboard trend fields to Analytics chart readers without changing paise', () => {
  const [row] = chartRows([{ period: '2026-01-01', appointments: { booked: 2, scheduled: 3 },
    financial: { billedPaise: 123456789, collectedPaise: 101 } }]);
  assert.deepEqual(appointmentSeries.map((series) => series.read(row)), [2, 3]);
  assert.deepEqual(revenueSeries.map((series) => series.read(row)), [123456789, 101]);
});

test('activity navigation targets the relevant management module', () => {
  assert.equal(moduleTarget('Clinical', 'DepartmentUpdate'), 'Departments');
  assert.equal(moduleTarget('Clinical', 'DoctorUpdate'), 'Doctors');
  assert.equal(moduleTarget('Billing', 'PaymentRecord'), 'Billing');
  assert.equal(moduleTarget('Unknown'), 'Activity Logs');
});
