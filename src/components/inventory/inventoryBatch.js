export const expiryTones = {
  'Not Tracked': 'neutral', Valid: 'accent', 'Expiring Soon': 'warn', Expired: 'danger', 'Missing Required Expiry': 'warn',
};
export const availabilityTones = {
  Available: 'accent', Depleted: 'neutral', Quarantined: 'violet', Expired: 'danger', Unavailable: 'warn',
};
export const defaultExpiryWindow = 30;
export const maxExpiryWindow = 365;
export const quarantineReasonLimit = 500;

export function batchQuarantineBlocker(batch) {
  if (batch.item?.isArchived === true) return 'Reactivate the linked item before changing quarantine.';
  if (!batch.item) return 'The linked inventory item is unavailable.';
  if (batch.item.isArchived !== false) return 'The linked item’s active status is unavailable.';
  if (!Number.isSafeInteger(batch.onHandQuantity) || batch.onHandQuantity <= 0) {
    return 'Quarantine changes require a batch with positive physical stock.';
  }
  return '';
}

export function quarantineSnapshot(batch) {
  return [batch.isQuarantined, batch.quarantinedAt, batch.quarantinedBy, batch.quarantineReason,
    batch.onHandQuantity, batch.usableQuantity, batch.item?.isArchived, batch.availability, batch.expiryStatus];
}
