const Doctor = require('../models/Doctor');
const User = require('../models/User');
const Department = require('../models/Department');
const { lockActiveDoctor } = require('../middleware/doctorAuthorization');
const { recordMutation } = require('../activity/recordMutation');
const { normalizeIndianMobile } = require('../validation/indianMobile');

class DoctorSettingsError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const controls = /[\x00-\x08\x0b-\x1f\x7f]/;
function plainBody(value, allowed) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
    Object.keys(value).length > 0 && Object.keys(value).every((key) => allowed.includes(key));
}
function profileFields(body) {
  if (!plainBody(body, ['name', 'phone', 'bio'])) throw new DoctorSettingsError(400, 'Provide only name, phone or bio.');
  const changes = {};
  for (const [field, raw] of Object.entries(body)) {
    if (typeof raw !== 'string') throw new DoctorSettingsError(400, `Invalid ${field}.`);
    const value = raw.trim();
    if (controls.test(value) || (field === 'name' && (!value || value.length > 120)) ||
      (field === 'phone' && !normalizeIndianMobile(value)) ||
      (field === 'bio' && value.length > 2000)) throw new DoctorSettingsError(400, `Invalid ${field}.`);
    changes[field] = field === 'phone' ? normalizeIndianMobile(value) : value;
  }
  return changes;
}
function statusField(body) {
  if (!plainBody(body, ['availabilityStatus']) || Object.keys(body).length !== 1 ||
    !['Available', 'Unavailable'].includes(body.availabilityStatus)) {
    throw new DoctorSettingsError(400, 'availabilityStatus must be Available or Unavailable.');
  }
  return body.availabilityStatus;
}
async function currentDoctor(userId, session) {
  const doctor = await Doctor.findOne({ userId }).select('_id userId name phone bio specialization qualification experience consultationFee department availabilityStatus isActive profileImage updatedAt')
    .session(session).maxTimeMS(5000).lean();
  if (!doctor) throw new DoctorSettingsError(404, 'Doctor profile not found.');
  if (doctor.isActive !== true) throw new DoctorSettingsError(403, 'Doctor profile is inactive.');
  return doctor;
}
async function doctorProfile(userId, session) {
  const doctor = await currentDoctor(userId, session);
  const account = await User.findById(userId).select('_id name email role isActive updatedAt')
    .session(session).maxTimeMS(5000).lean();
  if (!account || account.role !== 'doctor' || account.isActive === false) {
    throw new DoctorSettingsError(403, 'Doctor account is unavailable.');
  }
  const department = doctor.department ? await Department.findById(doctor.department).select('_id name')
    .session(session).maxTimeMS(5000).lean() : null;
  return { doctor: { id: doctor._id, name: doctor.name, phone: doctor.phone, bio: doctor.bio ?? '',
    specialization: doctor.specialization, qualification: doctor.qualification, experience: doctor.experience,
    consultationFee: doctor.consultationFee, department: department ? { id: department._id, name: department.name } : null,
    availabilityStatus: doctor.availabilityStatus, profileImage: doctor.profileImage ?? '', updatedAt: doctor.updatedAt },
  account: { id: account._id, name: account.name, email: account.email, role: account.role, updatedAt: account.updatedAt } };
}
async function updateProfile(user, doctorId, body, session) {
  const changes = profileFields(body);
  await lockActiveDoctor(user._id, doctorId, session);
  const doctor = await currentDoctor(user._id, session);
  const account = await User.findById(user._id).select('_id name role isActive').session(session).lean();
  if (!account || account.role !== 'doctor' || account.isActive === false) {
    throw new DoctorSettingsError(403, 'Doctor account is unavailable.');
  }
  const doctorChanged = Object.entries(changes).some(([key, value]) => (doctor[key] ?? '') !== value);
  const accountNameChanged = changes.name !== undefined && account.name !== changes.name;
  if (doctorChanged || accountNameChanged) {
    if (doctorChanged) {
      const updated = await Doctor.updateOne({ _id: doctor._id, userId: user._id, isActive: true },
        { $set: changes }, { session, runValidators: true });
      if (updated.matchedCount !== 1) throw new DoctorSettingsError(409, 'Doctor profile changed. Retry.');
    }
    if (accountNameChanged) {
      const synchronized = await User.updateOne({ _id: user._id, role: 'doctor', isActive: { $ne: false } },
        { $set: { name: changes.name } }, { session, runValidators: true });
      if (synchronized.matchedCount !== 1) throw new DoctorSettingsError(409, 'Doctor account changed. Retry.');
    }
    await recordMutation(user, 'Clinical', 'DoctorSelfProfileUpdate', 'Doctor', doctor._id, session);
  }
  return doctorProfile(user._id, session);
}
async function updateAvailabilityStatus(user, doctorId, body, session) {
  const availabilityStatus = statusField(body);
  await lockActiveDoctor(user._id, doctorId, session);
  const doctor = await currentDoctor(user._id, session);
  if (doctor.availabilityStatus !== availabilityStatus) {
    const changed = await Doctor.updateOne({ _id: doctor._id, userId: user._id, isActive: true,
      availabilityStatus: doctor.availabilityStatus }, { $set: { availabilityStatus } }, { session, runValidators: true });
    if (changed.matchedCount !== 1) throw new DoctorSettingsError(409, 'Doctor availability changed. Retry.');
    await recordMutation(user, 'Clinical', 'DoctorSelfAvailabilityChange', 'Doctor', doctor._id, session);
  }
  return doctorProfile(user._id, session);
}
module.exports = { DoctorSettingsError, profileFields, statusField, doctorProfile, updateProfile, updateAvailabilityStatus };
