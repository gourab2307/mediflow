export function doctorInitials(name) {
  const parts = String(name ?? '').trim().replace(/^dr\.?\s+/i, '').split(/\s+/).filter(Boolean);
  return parts.length ? (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts.at(-1)[0]).toUpperCase() : 'DR';
}

export function doctorDescriptor(specialization, department) {
  const first = String(specialization ?? '').trim();
  const second = String(department ?? '').trim();
  if (!first) return second;
  if (!second || first.localeCompare(second, undefined, { sensitivity: 'base' }) === 0) return first;
  return `${first} · ${second}`;
}
