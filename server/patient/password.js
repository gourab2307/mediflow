const bcrypt = require('bcryptjs');
const Patient = require('../models/Patient');
const User = require('../models/User');
const { getAuthTokenVersion, getPatientTokenVersion } = require('../middleware/authMiddleware');
const { SettingsError, passwordFields } = require('../settings/settingsValidation');
const { recordMutation } = require('../activity/recordMutation');

async function changePatientPassword(actor, body, session) {
  const { currentPassword, newPassword } = passwordFields(body);
  const patient = await Patient.findOne({ userId: actor._id })
    .select('_id userId isArchived bookingVersion').session(session).maxTimeMS(5000).lean();
  if (!patient) throw new SettingsError(404, 'Patient profile not found.');
  if (patient.isArchived) throw new SettingsError(403, 'Patient profile is archived.');
  const bookingVersion = patient.bookingVersion ?? 0;
  if (!Number.isSafeInteger(bookingVersion) || bookingVersion < 0 ||
      bookingVersion >= Number.MAX_SAFE_INTEGER) {
    throw new SettingsError(409, 'Patient security update is unavailable.');
  }
  // Archiving and patient booking write this same document. A competing
  // transaction must retry against the updated archive and account state.
  const lock = await Patient.updateOne({ _id: patient._id, userId: actor._id,
    isArchived: { $ne: true }, bookingVersion },
  { $inc: { bookingVersion: 1 } }, { session });
  if (lock.matchedCount !== 1) throw new SettingsError(409, 'Patient profile changed. Retry.');

  const current = await User.findById(actor._id).select('+password').session(session).maxTimeMS(5000);
  if (!current || current.role !== 'patient' || current.isActive !== true ||
      current.patientArchiveSuspended === true) {
    throw new SettingsError(403, 'Patient account unavailable.');
  }
  const patientVersion = getPatientTokenVersion(current);
  const authVersion = getAuthTokenVersion(current);
  if (patientVersion === undefined || authVersion === undefined ||
      patientVersion !== getPatientTokenVersion(actor) ||
      authVersion !== getAuthTokenVersion(actor)) {
    throw new SettingsError(401, 'Invalid or expired authentication token. Please log in again.');
  }
  if (authVersion >= Number.MAX_SAFE_INTEGER) {
    throw new SettingsError(409, 'Password change is unavailable.');
  }
  if (!await bcrypt.compare(currentPassword, current.password)) {
    throw new SettingsError(403, 'Current password is incorrect.');
  }
  const hash = await bcrypt.hash(newPassword, 12);
  const versionFilter = authVersion === 0
    ? { $or: [{ authTokenVersion: 0 }, { authTokenVersion: { $exists: false } }] }
    : { authTokenVersion: authVersion };
  const changed = await User.updateOne({ _id: current._id, role: 'patient', isActive: true,
    patientArchiveSuspended: { $ne: true }, password: current.password, ...versionFilter },
  { $set: { password: hash }, $inc: { authTokenVersion: 1 } }, { session });
  if (changed.matchedCount !== 1) throw new SettingsError(409, 'Account changed. Sign in and retry.');
  await recordMutation(actor, 'Authentication', 'PatientPasswordChange', 'User', current._id, session);
}

module.exports = { changePatientPassword };
