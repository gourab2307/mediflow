export const supplierFields = [
  { key: 'name', label: 'Supplier name', limit: 160, required: true },
  { key: 'code', label: 'Supplier code', limit: 64, required: true },
  { key: 'contactPerson', label: 'Contact person', limit: 160 },
  { key: 'email', label: 'Email', limit: 254, type: 'email' },
  { key: 'phone', label: 'Phone', limit: 40, type: 'tel' },
  { key: 'address', label: 'Address', limit: 500, multiline: true },
  { key: 'notes', label: 'Notes', limit: 1000, multiline: true },
];

export function supplierDraft(supplier) {
  return Object.fromEntries(supplierFields.map(({ key }) => [key, supplier?.[key] ?? '']));
}

const normalize = (key, text) => {
  const trimmed = text.trim();
  if (key === 'code') return trimmed.toUpperCase();
  if (key === 'email') return trimmed.toLowerCase();
  return trimmed;
};

export function prepareSupplier(draft, original) {
  const values = {};
  const errors = {};
  for (const { key, limit, required } of supplierFields) {
    if (original && (key === 'code' || draft[key] === original[key])) continue;
    const value = normalize(key, draft[key]);
    if (original && value === normalize(key, original[key])) continue;
    if (required && !value) errors[key] = 'This field is required.';
    else if (draft[key].length > limit || value.length > limit) errors[key] = 'Use at most ' + limit + ' characters.';
    else if (key === 'code' && !/^[A-Z0-9][A-Z0-9._-]*$/.test(value)) {
      errors.code = 'Start with a letter or number. Use letters, numbers, periods, underscores or hyphens.';
    } else if (key === 'email' && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      errors.email = 'Enter a valid email address.';
    }
    if (value || required || original) values[key] = value;
  }
  return { values, errors };
}
