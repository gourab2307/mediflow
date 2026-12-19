const Patient = require('../models/Patient');
const Doctor = require('../models/Doctor');
const { readHospitalIssuer } = require('../settings/hospitalIssuer');
const { patientMedicalRecordDetail, PatientMedicalRecordError } = require('./medicalRecords');

async function readPatientPrescriptionPdf(userId, releaseId, session) {
  // This read resolves ownership from the authenticated User and reads only the
  // immutable release snapshot. No Consultation document is queried.
  const release = await patientMedicalRecordDetail(userId, releaseId, session);
  if (!release.prescriptions.length) {
    throw new PatientMedicalRecordError(404, 'Prescription not found.');
  }
  const [patient, doctor, issuer] = await Promise.all([
    Patient.findOne({ userId }).select('name age gender').session(session).maxTimeMS(5000).lean(),
    Doctor.findById(release.doctor?.id).select('name specialization qualification')
      .session(session).maxTimeMS(5000).lean(),
    readHospitalIssuer(session),
  ]);
  if (!patient || !doctor) throw new PatientMedicalRecordError(404, 'Prescription not found.');
  return {
    appointment: { appointmentDate: release.consultationDate },
    consultation: { diagnosis: release.diagnosis,
      treatmentRecommendations: release.treatmentRecommendations,
      prescriptions: release.prescriptions, followUpDate: release.followUpDate },
    doctor, patient, issuer, releasedAt: release.releasedAt,
  };
}

module.exports = { readPatientPrescriptionPdf };
