const Patient = require('../models/Patient');
const User = require('../models/User');
const { getPatientTokenVersion } = require('../middleware/authMiddleware');
const { recordMutation } = require('../activity/recordMutation');
const { normalizeIndianMobile } = require('../validation/indianMobile');

class PatientProfileError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const controls = /[\x00-\x1f\x7f]/;
const fields = ['name', 'phone', 'age', 'gender'];

function profileChanges(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(body)) ||
      Object.keys(body).length === 0 || Object.keys(body).some((key) => !fields.includes(key))) {
    throw new PatientProfileError(400, 'Provide only name, phone, age or gender.');
  }
  const changes = {};
  for (const [field, raw] of Object.entries(body)) {
    if (field === 'age') {
      if (!Number.isSafeInteger(raw) || raw < 0 || raw > 150) {
        throw new PatientProfileError(400, 'Age must be a whole number from 0 to 150.');
      }
      changes.age = raw;
    } else if (field === 'gender') {
      if (!['Male', 'Female', 'Other'].includes(raw)) {
        throw new PatientProfileError(400, 'Please select a valid gender.');
      }
      changes.gender = raw;
    } else {
      if (typeof raw !== 'string') throw new PatientProfileError(400, `Invalid ${field}.`);
      const value = raw.trim();
      if (!value || controls.test(value) ||
          (field === 'name' && value.length > 120) ||
          (field === 'phone' && !normalizeIndianMobile(value))) {
        throw new PatientProfileError(400, `Invalid ${field}.`);
      }
      changes[field] = field === 'phone' ? normalizeIndianMobile(value) : value;
    }
  }
  return changes;
}

function safeProfile(patient, account) {
  return { id: patient._id, name: patient.name, age: patient.age,
    gender: patient.gender, phone: patient.phone,
    email: account.email, role: account.role };
}

async function updatePatientProfile(user, body, session) {
  const changes = profileChanges(body);
  const patient = await Patient.findOne({ userId: user._id })
    .select('_id userId name age gender phone isArchived bookingVersion')
    .session(session).maxTimeMS(5000).lean();
  if (!patient) throw new PatientProfileError(404, 'Patient profile not found.');
  if (patient.isArchived) throw new PatientProfileError(403, 'Patient profile is archived.');
  const changed = Object.entries(changes).some(([field, value]) => patient[field] !== value);
  const account = await User.findById(user._id)
    .select('_id name email role isActive patientArchiveSuspended patientTokenVersion')
    .session(session).maxTimeMS(5000).lean();
  if (!account || account.role !== 'patient' || account.isActive === false ||
      account.patientArchiveSuspended === true) {
    throw new PatientProfileError(403, 'Patient account is unavailable.');
  }
  const verifiedVersion = getPatientTokenVersion(user);
  if (verifiedVersion === undefined || verifiedVersion !== getPatientTokenVersion(account)) {
    throw new PatientProfileError(401, 'Invalid or expired authentication token. Please log in again.');
  }
  const accountNameChanged = changes.name !== undefined && account.name !== changes.name;
  if (changed || accountNameChanged) {
    const version = patient.bookingVersion ?? 0;
    if (!Number.isSafeInteger(version) || version < 0 || version >= Number.MAX_SAFE_INTEGER) {
      throw new PatientProfileError(409, 'Patient profile is unavailable for update.');
    }
    const lock = await Patient.updateOne({ _id: patient._id, userId: user._id,
      isArchived: { $ne: true }, bookingVersion: version },
    { $inc: { bookingVersion: 1 } }, { session });
    if (lock.matchedCount !== 1) throw new PatientProfileError(409, 'Patient profile changed. Refresh and retry.');
  }
  if (changed) {
    const updated = await Patient.updateOne({ _id: patient._id, userId: user._id,
      isArchived: { $ne: true } }, { $set: changes }, { session, runValidators: true });
    if (updated.matchedCount !== 1) throw new PatientProfileError(409, 'Patient profile changed. Refresh and retry.');
  }
  if (accountNameChanged) {
    const updated = await User.updateOne({ _id: user._id, role: 'patient', isActive: true,
      patientArchiveSuspended: { $ne: true } },
    { $set: { name: changes.name } }, { session, runValidators: true });
    if (updated.matchedCount !== 1) throw new PatientProfileError(409, 'Patient account changed. Refresh and retry.');
  }
  if (changed || accountNameChanged) {
    await recordMutation(user, 'Patient', 'Update', 'Patient', patient._id, session);
  }
  return safeProfile({ ...patient, ...changes }, { ...account, name: changes.name ?? account.name });
}

module.exports = { PatientProfileError, profileChanges, safeProfile, updatePatientProfile };
