export const adminCommands = Object.freeze([
  { page: 'Overview', label: 'Overview', keywords: 'dashboard hospital snapshot' },
  { page: 'Patients', label: 'Patients', keywords: 'register patient profiles' },
  { page: 'Doctors', label: 'Doctors', keywords: 'manage clinicians physician' },
  { page: 'Appointments', label: 'Appointments', keywords: 'schedule bookings' },
  { page: 'Departments', label: 'Departments', keywords: 'clinical teams' },
  { page: 'Billing', label: 'Billing', keywords: 'invoices payments revenue' },
  { page: 'Inventory', label: 'Inventory', keywords: 'stock batches suppliers alerts' },
  { page: 'Analytics', label: 'Analytics', keywords: 'reports trends exports' },
  { page: 'Activity Logs', label: 'Activity Logs', keywords: 'audit history actions' },
  { page: 'Settings', label: 'Settings', keywords: 'profile security hospital appearance' },
]);

export function searchCommands(query) {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return adminCommands.filter((command) => terms.every((term) =>
    (command.label + ' ' + command.keywords).toLocaleLowerCase().includes(term)));
}
