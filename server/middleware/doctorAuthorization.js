const Doctor = require('../models/Doctor');

class DoctorAccessError extends Error {
  constructor(message = 'Doctor profile is inactive or unavailable.') { super(message); this.status = 403; }
}

async function resolveActiveDoctor(req, res, next) {
  if (!req.user || req.user.role !== 'doctor') {
    return res.status(403).json({ success: false, message: 'Doctor access required.' });
  }
  try {
    const doctor = await Doctor.findOne({ userId: req.user._id })
      .select('_id userId name specialization department availabilityStatus isActive');
    if (!doctor) return res.status(404).json({ success: false, message: 'Doctor profile not found.' });
    if (doctor.isActive !== true) return res.status(403).json({ success: false, message: 'Doctor profile is inactive.' });
    req.doctorProfile = doctor;
    return next();
  } catch {
    return res.status(500).json({ success: false, message: 'Unable to verify doctor access.' });
  }
}

function resolveDoctorForAppointment(req, res, next) {
  return req.user?.role === 'doctor' ? resolveActiveDoctor(req, res, next) : next();
}

// The write participates in the same transaction as the appointment and audit
// record. A concurrent profile deactivation conflicts with this write.
async function lockActiveDoctor(userId, doctorId, session) {
  const result = await Doctor.updateOne({ _id: doctorId, userId, isActive: true },
    { $inc: { bookingLock: 1 } }, { session });
  if (result.matchedCount !== 1) throw new DoctorAccessError();
}

module.exports = { resolveActiveDoctor, resolveDoctorForAppointment, lockActiveDoctor, DoctorAccessError };
