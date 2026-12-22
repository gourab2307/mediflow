export function appointmentPagePath({ page, limit, search, status, doctorId, departmentId, date }) {
  const query = new URLSearchParams({ page: String(page), limit: String(limit), sort: 'appointmentDate', direction: 'desc' });
  if (search) query.set('search', search);
  if (status !== 'All') query.set('status', status);
  if (doctorId !== 'All') query.set('doctorId', doctorId);
  if (departmentId !== 'All') query.set('departmentId', departmentId);
  if (date) query.set('date', date);
  return '?' + query;
}

export function isCurrentAppointmentPage(signal, requestKey, currentKey) {
  return !signal.aborted && requestKey === currentKey;
}

export function validAppointmentPage(result) {
  return Array.isArray(result?.data) && Number.isInteger(result?.pagination?.page) &&
    Number.isInteger(result?.pagination?.total) && Number.isInteger(result?.pagination?.totalPages) &&
    ['total', 'Pending', 'Confirmed', 'Completed', 'Cancelled', 'Rejected']
      .every((key) => Number.isInteger(result?.summary?.[key]));
}
