const { validNewPassword, validLoginPassword } = require('../validation/password');

class SettingsError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const limits = { name: 160, address: 500, phone: 40, email: 254 };
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const phonePattern = /^[+\d][\d\s()+.-]*$/;

function fields(input, allowed, { profile = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
    !Object.keys(input).length || Object.keys(input).some((key) => !allowed.includes(key))) {
    throw new SettingsError(400, 'Provide only supported settings fields.');
  }
  return Object.fromEntries(Object.entries(input).map(([key, raw]) => {
    if (typeof raw !== 'string') throw new SettingsError(400, key + ' must be text.');
    const value = raw.trim();
    const limit = key === 'name' && profile ? 120 : limits[key];
    if (value.length > limit || (key === 'name' && !value) ||
      (key === 'email' && value && !emailPattern.test(value)) ||
      (key === 'phone' && value && !phonePattern.test(value))) {
      throw new SettingsError(400, 'Invalid ' + key + '.');
    }
    return [key, key === 'email' ? value.toLowerCase() : value];
  }));
}

function passwordFields(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
    Object.keys(input).length !== 2 || !Object.hasOwn(input, 'currentPassword') || !Object.hasOwn(input, 'newPassword')) {
    throw new SettingsError(400, 'Provide currentPassword and newPassword only.');
  }
  const { currentPassword, newPassword } = input;
  if (!validLoginPassword(currentPassword) || !validNewPassword(newPassword) || currentPassword === newPassword) {
    throw new SettingsError(400, 'Provide a different password of at least 8 characters and at most 72 UTF-8 bytes.');
  }
  return { currentPassword, newPassword };
}

module.exports = { SettingsError, fields, passwordFields };
