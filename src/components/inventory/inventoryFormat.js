import { money } from '../billing/billingApi.js';

const number = new Intl.NumberFormat('en-IN');
const timestamp = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

export function quantity(value, unit) {
  if (!Number.isSafeInteger(value) || value < 0) return 'Unavailable';
  const known = {
    tablet: ['tablet', 'tablets'], tablets: ['tablet', 'tablets'],
    box: ['box', 'boxes'], boxes: ['box', 'boxes'],
    unit: ['unit', 'units'], units: ['unit', 'units'],
    piece: ['piece', 'pieces'], pieces: ['piece', 'pieces'],
    pack: ['pack', 'packs'], packs: ['pack', 'packs'],
    bottle: ['bottle', 'bottles'], bottles: ['bottle', 'bottles'],
    vial: ['vial', 'vials'], vials: ['vial', 'vials'],
    capsule: ['capsule', 'capsules'], capsules: ['capsule', 'capsules'],
  };
  const forms = typeof unit === 'string' ? known[unit.trim().toLowerCase()] : null;
  const label = forms ? forms[value === 1 ? 0 : 1] : unit;
  return number.format(value) + (label ? ' ' + label : '');
}

export function valueLabel(value) {
  return value == null ? 'Unavailable' : money(value);
}

export function timeLabel(value) {
  return timestamp.format(new Date(value));
}

export function valuationNote(valuation, key) {
  const notes = [];
  if (valuation.incompleteFields.includes(key)) notes.push('Incomplete stock or cost data');
  if (valuation.overflowingFields.includes(key)) notes.push('Exceeds the supported value');
  return notes.join(' · ');
}

export function recordedTime(value) {
  return value && Number.isFinite(Date.parse(value)) ? timeLabel(value) : 'Unavailable';
}

export function unavailableQuantity(physical, usable) {
  return Number.isSafeInteger(physical) && Number.isSafeInteger(usable) && usable >= 0 && physical >= usable
    ? physical - usable : null;
}
