export const itemCategories = ['Medicine', 'Medical Equipment', 'Consumable', 'Other'];
export const itemStockStatuses = ['In Stock', 'Low Stock', 'Out of Stock', 'Archived', 'Unknown'];
export const itemFieldLimits = { name: 160, sku: 64, stockUnit: 40, manufacturer: 160, description: 1000 };
export const itemSearchLimit = 100;

export function itemDraft(item) {
  return {
    name: item?.name ?? '',
    sku: item?.sku ?? '',
    category: item?.category ?? '',
    stockUnit: item?.stockUnit ?? '',
    manufacturer: item?.manufacturer ?? '',
    description: item?.description ?? '',
    reorderLevel: item ? String(item.reorderLevel ?? '') : '0',
    tracksExpiry: item?.tracksExpiry === true,
  };
}

export function prepareItem(draft, original, locked) {
  const editing = Boolean(original);
  const errors = {};
  const values = {};
  for (const [key, limit] of Object.entries(itemFieldLimits)) {
    if ((editing && key === 'sku') || (locked && key === 'stockUnit')) continue;
    const trimmed = draft[key].trim();
    if (['name', 'sku', 'stockUnit'].includes(key) && !trimmed) errors[key] = 'This field is required.';
    if (draft[key].length > limit) errors[key] = 'Use at most ' + limit + ' characters.';
    values[key] = key === 'sku' ? trimmed.toUpperCase() : trimmed;
  }
  if (!editing && values.sku && !/^[A-Z0-9][A-Z0-9._-]*$/.test(values.sku)) {
    errors.sku = 'Start with a letter or number. Use only letters, numbers, periods, underscores or hyphens.';
  }
  if (values.sku?.length > itemFieldLimits.sku) errors.sku = 'Use at most 64 characters after normalization.';
  if (!itemCategories.includes(draft.category)) errors.category = 'Choose a category.';
  values.category = draft.category;
  const rawReorderLevel = draft.reorderLevel.trim();
  const reorderLevel = Number(rawReorderLevel);
  if (!/^\d+$/.test(rawReorderLevel) || !Number.isSafeInteger(reorderLevel)) {
    errors.reorderLevel = 'Enter a whole number from 0 to 9,007,199,254,740,991.';
  }
  values.reorderLevel = reorderLevel;
  if (!locked) values.tracksExpiry = draft.tracksExpiry;

  if (!editing) return { errors, values };
  // An edit saves only fields changed by this administrator, including after a details refresh.
  for (const key of Object.keys(errors)) {
    if (draft[key] === original[key]) delete errors[key];
  }
  return {
    errors,
    values: Object.fromEntries(Object.entries(values).filter(([key, value]) =>
      draft[key] !== original[key] && String(value) !== String(original[key]))),
  };
}
