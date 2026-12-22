export function patientPagePath({ status, page, limit, search, gender }) {
  const query = new URLSearchParams({ status, page: String(page), limit: String(limit),
    sort: 'createdAt', direction: 'desc' });
  if (search) query.set('search', search);
  if (gender) query.set('gender', gender);
  return '?' + query;
}

export function isCurrentPatientPage(signal, requestKey, currentKey) {
  return !signal.aborted && requestKey === currentKey;
}

export function validPatientPage(result) {
  return Array.isArray(result?.data) && Number.isInteger(result?.pagination?.page) &&
    Number.isInteger(result?.pagination?.limit) && Number.isInteger(result?.pagination?.total) &&
    Number.isInteger(result?.pagination?.totalPages) &&
    ['total', 'active', 'archived'].every((key) => Number.isInteger(result?.summary?.[key]));
}
