const Patient = require('../models/Patient');

async function resolveActivePatient(req, res, next) {
  if (!req.user || req.user.role !== 'patient' || req.user.isActive !== true ||
      req.user.patientArchiveSuspended === true) {
    return res.status(403).json({ success: false, message: 'Patient access required.' });
  }

  try {
    const patient = await Patient.findOne({ userId: req.user._id })
      .select('_id userId name age gender phone isArchived');
    if (!patient) return res.status(404).json({ success: false, message: 'Patient profile not found.' });
    if (patient.isArchived === true) {
      return res.status(403).json({ success: false, message: 'Patient profile is archived.' });
    }
    req.patientProfile = patient;
    return next();
  } catch {
    return res.status(500).json({ success: false, message: 'Unable to verify patient access.' });
  }
}

module.exports = { resolveActivePatient };
