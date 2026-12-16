const valid = (value) => Number.isSafeInteger(value) && value >= 0;

export function activeAlertCount(alerts) {
  if (!valid(alerts?.inventory?.total) || !valid(alerts?.appointments?.count)) return null;
  return BigInt(alerts.inventory.total) + BigInt(alerts.appointments.count);
}

export function alertSnapshotIsStale(generatedAt, now = Date.now()) {
  const time = Date.parse(generatedAt);
  return !Number.isFinite(time) || now - time > 5 * 60 * 1000;
}
