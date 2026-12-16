import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adminCommands, searchCommands } from './adminSearch.js';
import { activeAlertCount, alertSnapshotIsStale } from './dashboardAlerts.js';

test('command palette finds only real admin destinations and keywords', () => {
  assert.equal(adminCommands.length, 10);
  assert.deepEqual(searchCommands('stock').map((row) => row.page), ['Inventory']);
  assert.deepEqual(searchCommands('hospital appearance').map((row) => row.page), ['Settings']);
  assert.deepEqual(searchCommands('payment').map((row) => row.page), ['Billing']);
  assert.deepEqual(searchCommands('patient record').map((row) => row.page), []);
});

test('notification badge counts active alerts, not unread records', () => {
  assert.equal(activeAlertCount({ inventory: { total: 5 }, appointments: { count: 3 } }), 8n);
  assert.equal(activeAlertCount({ inventory: { total: 0 }, appointments: { count: 0 } }), 0n);
  assert.equal(activeAlertCount({ inventory: { total: null }, appointments: { count: 0 } }), null);
  assert.equal(alertSnapshotIsStale('2026-01-01T00:00:00.000Z', Date.parse('2026-01-01T00:06:00.000Z')), true);
  assert.equal(alertSnapshotIsStale('2026-01-01T00:00:00.000Z', Date.parse('2026-01-01T00:04:00.000Z')), false);
});
