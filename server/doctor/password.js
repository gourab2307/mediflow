const bcrypt = require('bcryptjs');
const User = require('../models/User');
const { getAuthTokenVersion } = require('../middleware/authMiddleware');
const { lockActiveDoctor } = require('../middleware/doctorAuthorization');
const { recordMutation } = require('../activity/recordMutation');
const { SettingsError, passwordFields } = require('../settings/settingsValidation');

async function changeDoctorPassword(actor, doctorId, body, session) {
  const { currentPassword, newPassword } = passwordFields(body);
  await lockActiveDoctor(actor._id, doctorId, session);
  const current = await User.findById(actor._id).select('+password').session(session);
  if (!current || current.role !== 'doctor' || current.isActive !== true) {
    throw new SettingsError(403, 'Doctor account unavailable.');
  }
  if (!await bcrypt.compare(currentPassword, current.password)) {
    throw new SettingsError(403, 'Current password is incorrect.');
  }
  const version = getAuthTokenVersion(current);
  if (version === undefined || version >= Number.MAX_SAFE_INTEGER) {
    throw new SettingsError(409, 'Password change is unavailable.');
  }
  const hash = await bcrypt.hash(newPassword, 12);
  const versionFilter = version === 0
    ? { $or: [{ authTokenVersion: 0 }, { authTokenVersion: { $exists: false } }] }
    : { authTokenVersion: version };
  const changed = await User.updateOne({ _id: current._id, password: current.password, ...versionFilter },
    { $set: { password: hash }, $inc: { authTokenVersion: 1 } }, { session });
  if (changed.matchedCount !== 1) throw new SettingsError(409, 'Account changed. Sign in and retry.');
  await recordMutation(actor, 'Authentication', 'DoctorPasswordChange', 'User', current._id, session);
}

module.exports = { changeDoctorPassword };
