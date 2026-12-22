const NEW_PASSWORD_MIN_CHARACTERS = 8;
const NEW_PASSWORD_MAX_BYTES = 72;
const LOGIN_PASSWORD_MAX_BYTES = 1024;

function validNewPassword(value) {
  return typeof value === 'string' && Array.from(value).length >= NEW_PASSWORD_MIN_CHARACTERS &&
    Buffer.byteLength(value, 'utf8') <= NEW_PASSWORD_MAX_BYTES;
}

function validLoginPassword(value) {
  return typeof value === 'string' && value.length > 0 &&
    Buffer.byteLength(value, 'utf8') <= LOGIN_PASSWORD_MAX_BYTES;
}

module.exports = { validNewPassword, validLoginPassword, LOGIN_PASSWORD_MAX_BYTES };
