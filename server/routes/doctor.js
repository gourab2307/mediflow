const express = require('express');
const mongoose = require('mongoose');
const { protect, authorize } = require('../middleware/authMiddleware');
const { resolveActiveDoctor } = require('../middleware/doctorAuthorization');
const { snapshotOptions } = require('../analytics/common');
const { doctorOverview, DoctorOverviewError } = require('../doctor/overview');
const { DoctorAppointmentError, readAppointmentFilters, doctorAppointments, doctorAppointmentDetail } = require('../doctor/appointments');
const { readPatientFilters, doctorPatients, doctorPatientDetail, doctorPatientHistory } = require('../doctor/patients');
const { ConsultationError, consultationRead, saveDraft, finalize } = require('../doctor/consultations');
const { MedicalRecordReleaseError, readMedicalRecordRelease, releaseMedicalRecord } = require('../doctor/medicalRecordRelease');
const { DoctorAccessError } = require('../middleware/doctorAuthorization');
const { PrescriptionPdfError, readPrescription, renderPrescriptionPdf } = require('../doctor/prescriptionPdf');
const { ScheduleError, utcDate, exceptionRange, readAvailability, writeAvailability, listExceptions, putException, deleteException } = require('../doctor/scheduling');
const { DoctorSettingsError, doctorProfile, updateProfile, updateAvailabilityStatus } = require('../doctor/settings');
const { changeDoctorPassword } = require('../doctor/password');
const { SettingsError } = require('../settings/settingsValidation');

const router = express.Router();
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.use(protect, authorize('doctor'), resolveActiveDoctor);
router.get('/overview', async (req, res) => {
  if (Object.keys(req.query).length) return res.status(400).json({ success: false, message: 'Doctor overview does not accept query parameters.' });
  const now = new Date();
  try {
    const data = await mongoose.connection.transaction((session) => doctorOverview(req.user._id, session, now), snapshotOptions);
    return res.status(200).json({ success: true, generatedAt: now.toISOString(), timezone: 'UTC', ...data });
  } catch (error) {
    if (error instanceof DoctorOverviewError) return res.status(error.status).json({ success: false, message: error.message });
    if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') return res.status(503).json({ success: false, message: 'Doctor overview timed out. Retry later.' });
    return res.status(500).json({ success: false, message: 'Unable to retrieve doctor overview.' });
  }
});
function sendAppointmentError(res, error) {
  if (error instanceof DoctorAppointmentError) return res.status(error.status).json({ success: false, message: error.message });
  if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') {
    return res.status(503).json({ success: false, message: 'Doctor appointment query timed out. Retry later.' });
  }
  return res.status(500).json({ success: false, message: 'Unable to retrieve doctor appointments.' });
}

router.get('/appointments', async (req, res) => {
  try {
    const filters = readAppointmentFilters(req.query);
    const now = new Date();
    const data = await mongoose.connection.transaction(
      (session) => doctorAppointments(req.user._id, filters, session, now), snapshotOptions
    );
    return res.status(200).json({ success: true, generatedAt: now.toISOString(), ...data });
  } catch (error) { return sendAppointmentError(res, error); }
});

router.get('/appointments/:id', async (req, res) => {
  if (Object.keys(req.query).length) return res.status(400).json({ success: false, message: 'Appointment detail does not accept query parameters.' });
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid appointment ID.' });
  try {
    const data = await mongoose.connection.transaction(
      (session) => doctorAppointmentDetail(req.user._id, new mongoose.Types.ObjectId(req.params.id), session), snapshotOptions
    );
    return res.status(200).json({ success: true, data });
  } catch (error) { return sendAppointmentError(res, error); }
});
function sendPatientError(res, error) {
  if (error instanceof DoctorAppointmentError) return res.status(error.status).json({ success: false, message: error.message });
  if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') {
    return res.status(503).json({ success: false, message: 'Doctor patient query timed out. Retry later.' });
  }
  return res.status(500).json({ success: false, message: 'Unable to retrieve doctor patients.' });
}

router.get('/patients', async (req, res) => {
  try {
    const filters = readPatientFilters(req.query);
    const now = new Date();
    const data = await mongoose.connection.transaction(
      (session) => doctorPatients(req.user._id, filters, session, now), snapshotOptions
    );
    return res.status(200).json({ success: true, generatedAt: now.toISOString(), ...data });
  } catch (error) { return sendPatientError(res, error); }
});

router.get('/patients/:id/history', async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid patient ID.' });
  try {
    const filters = readPatientFilters(req.query, true);
    const now = new Date();
    const data = await mongoose.connection.transaction(
      (session) => doctorPatientHistory(req.user._id, new mongoose.Types.ObjectId(req.params.id), filters, session, now), snapshotOptions
    );
    return res.status(200).json({ success: true, generatedAt: now.toISOString(), ...data });
  } catch (error) { return sendPatientError(res, error); }
});

router.get('/patients/:id', async (req, res) => {
  if (Object.keys(req.query).length) return res.status(400).json({ success: false, message: 'Patient detail does not accept query parameters.' });
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid patient ID.' });
  try {
    const now = new Date();
    const data = await mongoose.connection.transaction(
      (session) => doctorPatientDetail(req.user._id, new mongoose.Types.ObjectId(req.params.id), session, now), snapshotOptions
    );
    return res.status(200).json({ success: true, generatedAt: now.toISOString(), timezone: 'UTC', data });
  } catch (error) { return sendPatientError(res, error); }
});
function sendConsultationError(res, error) {
  if (error instanceof ConsultationError || error instanceof DoctorAppointmentError) return res.status(error.status).json({ success: false, message: error.message });
  if (error instanceof DoctorAccessError) return res.status(403).json({ success: false, message: error.message });
  if (error.name === 'ValidationError' || error.name === 'CastError') return res.status(400).json({ success: false, message: 'Invalid consultation data.' });
  if (error.code === 11000 || error.hasErrorLabel?.('TransientTransactionError')) {
    return res.status(409).json({ success: false, message: 'Consultation changed. Refresh and retry.' });
  }
  if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') {
    return res.status(503).json({ success: false, message: 'Consultation query timed out. Retry later.' });
  }
  return res.status(500).json({ success: false, message: 'Unable to process consultation.' });
}

function consultationId(req, res) {
  if (!mongoose.isObjectIdOrHexString(req.params.appointmentId)) {
    res.status(400).json({ success: false, message: 'Invalid appointment ID.' });
    return null;
  }
  if (Object.keys(req.query).length) {
    res.status(400).json({ success: false, message: 'Consultations do not accept query parameters.' });
    return null;
  }
  return new mongoose.Types.ObjectId(req.params.appointmentId);
}

router.get('/consultations/:appointmentId', async (req, res) => {
  const id = consultationId(req, res); if (!id) return;
  try {
    const data = await mongoose.connection.transaction(
      (session) => consultationRead(req.user._id, id, session), snapshotOptions);
    return res.status(200).json({ success: true, data });
  } catch (error) { return sendConsultationError(res, error); }
});

function sendReleaseError(res, error) {
  if (error instanceof MedicalRecordReleaseError || error instanceof DoctorAppointmentError || error instanceof DoctorAccessError) {
    return res.status(error.status).json({ success: false, message: error.message });
  }
  if (error.code === 11000 || error.hasErrorLabel?.('TransientTransactionError')) {
    return res.status(409).json({ success: false, message: 'Medical record release changed. Refresh and retry.' });
  }
  if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') {
    return res.status(503).json({ success: false, message: 'Medical record release timed out. Retry later.' });
  }
  return res.status(500).json({ success: false, message: 'Unable to process medical record release.' });
}

router.get('/consultations/:appointmentId/release', async (req, res) => {
  const id = consultationId(req, res); if (!id) return;
  try {
    const data = await mongoose.connection.transaction(
      (session) => readMedicalRecordRelease(req.user._id, id, session), snapshotOptions);
    return res.status(200).json({ success: true, data });
  } catch (error) { return sendReleaseError(res, error); }
});

router.post('/consultations/:appointmentId/release', async (req, res) => {
  const id = consultationId(req, res); if (!id) return;
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).length !== 1 || body.confirmRelease !== true) {
    return res.status(400).json({ success: false, message: 'Confirm release with { "confirmRelease": true } only.' });
  }
  try {
    const result = await mongoose.connection.transaction(
      (session) => releaseMedicalRecord(req.user, id, session), snapshotOptions);
    return res.status(result.created ? 201 : 200).json({ success: true, data: result.data });
  } catch (error) { return sendReleaseError(res, error); }
});

router.put('/consultations/:appointmentId/draft', async (req, res) => {
  const id = consultationId(req, res); if (!id) return;
  try {
    const data = await mongoose.connection.transaction(
      (session) => saveDraft(req.user, id, req.body, session), snapshotOptions);
    return res.status(200).json({ success: true, data });
  } catch (error) { return sendConsultationError(res, error); }
});

router.post('/consultations/:appointmentId/finalize', async (req, res) => {
  const id = consultationId(req, res); if (!id) return;
  try {
    const data = await mongoose.connection.transaction(
      (session) => finalize(req.user, id, req.body, session), snapshotOptions);
    return res.status(200).json({ success: true, data: data.consultation, replayed: data.replayed });
  } catch (error) { return sendConsultationError(res, error); }
});
let activePrescriptionPdfs = 0;
router.get('/consultations/:appointmentId/prescription/pdf', async (req, res) => {
  const id = consultationId(req, res); if (!id) return;
  if (activePrescriptionPdfs >= 4) return res.status(503).json({ success: false, message: 'PDF downloads are busy. Retry later.' });
  activePrescriptionPdfs++;
  try {
    const record = await mongoose.connection.transaction(
      (session) => readPrescription(req.user._id, id, session), snapshotOptions);
    const bytes = await renderPrescriptionPdf(record);
    if (res.destroyed) return;
    return res.status(200).set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="mediflow-prescription-${id}.pdf"`,
      'Content-Length': String(bytes.length),
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Expose-Headers': 'Content-Disposition',
    }).end(bytes);
  } catch (error) {
    if (error instanceof PrescriptionPdfError) return res.status(error.status).json({ success: false, message: error.message });
    return sendConsultationError(res, error);
  } finally { activePrescriptionPdfs--; }
});
function sendScheduleError(res, error) {
  if (error instanceof ScheduleError) return res.status(error.status).json({ success: false, message: error.message,
    ...(error.conflict ? { conflict: error.conflict } : {}) });
  if (error instanceof DoctorAppointmentError || error instanceof DoctorAccessError) return res.status(error.status).json({ success: false, message: error.message });
  if (error.code === 11000 || error.hasErrorLabel?.('TransientTransactionError')) {
    return res.status(409).json({ success: false, message: 'Schedule changed. Refresh and retry.' });
  }
  if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') return res.status(503).json({ success: false, message: 'Schedule query timed out. Retry later.' });
  return res.status(500).json({ success: false, message: 'Unable to process doctor schedule.' });
}
function noQuery(req, res) {
  if (!Object.keys(req.query).length) return false;
  res.status(400).json({ success: false, message: 'This schedule operation does not accept query parameters.' });
  return true;
}
router.get('/availability', async (req, res) => {
  if (noQuery(req, res)) return;
  try {
    const data = await mongoose.connection.transaction((session) => readAvailability(req.user._id, session), snapshotOptions);
    return res.status(200).json({ success: true, data });
  } catch (error) { return sendScheduleError(res, error); }
});
router.put('/availability', async (req, res) => {
  if (noQuery(req, res)) return;
  try {
    const data = await mongoose.connection.transaction((session) => writeAvailability(req.user, req.body, session), snapshotOptions);
    return res.status(200).json({ success: true, data });
  } catch (error) { return sendScheduleError(res, error); }
});
router.get('/availability/exceptions', async (req, res) => {
  try {
    const range = exceptionRange(req.query);
    const data = await mongoose.connection.transaction((session) => listExceptions(req.user._id, range, session), snapshotOptions);
    return res.status(200).json({ success: true, ...data });
  } catch (error) { return sendScheduleError(res, error); }
});
router.put('/availability/exceptions/:date', async (req, res) => {
  if (noQuery(req, res)) return;
  try {
    const date = utcDate(req.params.date);
    const data = await mongoose.connection.transaction((session) => putException(req.user, date, req.body, session), snapshotOptions);
    return res.status(200).json({ success: true, data });
  } catch (error) { return sendScheduleError(res, error); }
});
router.delete('/availability/exceptions/:date', async (req, res) => {
  if (Object.keys(req.query).length !== 1 || typeof req.query.expectedRevision !== 'string' ||
    !/^(0|[1-9]\d*)$/.test(req.query.expectedRevision) ||
    !Number.isSafeInteger(Number(req.query.expectedRevision))) {
    return res.status(400).json({ success: false, message: 'Provide expectedRevision as a non-negative integer.' });
  }
  try {
    const date = utcDate(req.params.date);
    const data = await mongoose.connection.transaction((session) =>
      deleteException(req.user, date, Number(req.query.expectedRevision), session), snapshotOptions);
    return res.status(200).json({ success: true, data });
  } catch (error) { return sendScheduleError(res, error); }
});
function sendDoctorSettingsError(res, error) {
  if (error instanceof DoctorSettingsError || error instanceof DoctorAccessError) {
    return res.status(error.status).json({ success: false, message: error.message });
  }
  if (error.hasErrorLabel?.('TransientTransactionError')) {
    return res.status(409).json({ success: false, message: 'Doctor settings changed. Refresh and retry.' });
  }
  if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') {
    return res.status(503).json({ success: false, message: 'Doctor settings query timed out. Retry later.' });
  }
  return res.status(500).json({ success: false, message: 'Unable to process doctor settings.' });
}
router.get('/settings/profile', async (req, res) => {
  if (noQuery(req, res)) return;
  try {
    const data = await mongoose.connection.transaction((session) => doctorProfile(req.user._id, session), snapshotOptions);
    return res.status(200).json({ success: true, data });
  } catch (error) { return sendDoctorSettingsError(res, error); }
});
router.put('/settings/profile', async (req, res) => {
  if (noQuery(req, res)) return;
  try {
    const data = await mongoose.connection.transaction((session) =>
      updateProfile(req.user, req.doctorProfile._id, req.body, session), snapshotOptions);
    return res.status(200).json({ success: true, data });
  } catch (error) { return sendDoctorSettingsError(res, error); }
});
router.patch('/settings/availability-status', async (req, res) => {
  if (noQuery(req, res)) return;
  try {
    const data = await mongoose.connection.transaction((session) =>
      updateAvailabilityStatus(req.user, req.doctorProfile._id, req.body, session), snapshotOptions);
    return res.status(200).json({ success: true, data });
  } catch (error) { return sendDoctorSettingsError(res, error); }
});
router.post('/settings/password', async (req, res) => {
  if (noQuery(req, res)) return;
  try {
    await mongoose.connection.transaction((session) =>
      changeDoctorPassword(req.user, req.doctorProfile._id, req.body, session));
    return res.status(200).json({ success: true, message: 'Password changed. Sign in again on all devices.' });
  } catch (error) {
    if (error instanceof SettingsError) return res.status(error.status).json({ success: false, message: error.message });
    return sendDoctorSettingsError(res, error);
  }
});
module.exports = router;
