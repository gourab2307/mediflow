export const appointmentSeries = [
  { key: 'booked', label: 'Booked · creation date', color: 'var(--color-accent)', read: (row) => row.metrics.appointments.booked },
  { key: 'scheduled', label: 'Scheduled · appointment date', color: 'var(--color-info)', dash: '6 4', read: (row) => row.metrics.appointments.scheduled },
];
export const revenueSeries = [
  { key: 'billed', label: 'Amount billed · issue date', color: 'var(--color-accent)', read: (row) => row.metrics.financial.billedPaise },
  { key: 'collected', label: 'Collected · payment date', color: 'var(--color-violet)', dash: '6 4', read: (row) => row.metrics.financial.collectedPaise },
];
export function chartRows(trends) {
  return trends.map((row) => ({ ...row, metrics: { appointments: row.appointments, financial: row.financial } }));
}
export function moduleTarget(module, action) {
  if (module === 'Clinical' && action?.startsWith('Department')) return 'Departments';
  return { Patient: 'Patients', Appointment: 'Appointments', Clinical: 'Doctors', Billing: 'Billing',
    Inventory: 'Inventory', Administration: 'Settings', Authentication: 'Activity Logs' }[module] ?? 'Activity Logs';
}
