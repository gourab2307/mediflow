export function doctorPagePath({ page, limit, search, status, departmentId }) {
  const query = new URLSearchParams({ page: String(page), limit: String(limit),
    sort: 'createdAt', direction: 'desc', status });
  if (search) query.set('search', search);
  if (departmentId) query.set('departmentId', departmentId);
  return '?' + query;
}

export function isCurrentDoctorPage(signal, requestKey, currentKey) {
  return !signal.aborted && requestKey === currentKey;
}

export function validDoctorPage(result) {
  return Array.isArray(result?.data) && Number.isInteger(result?.pagination?.page) &&
    Number.isInteger(result?.pagination?.total) && Number.isInteger(result?.pagination?.totalPages) &&
    ['total', 'active', 'inactive'].every((key) => Number.isInteger(result?.summary?.[key]));
}

export function doctorSelectorChoices(choices, selected, selectedId) {
  if (!selected || !selectedId || choices.some((doctor) => doctor._id === selectedId)) return choices;
  return [selected, ...choices];
}
