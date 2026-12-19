const express = require('express');
const mongoose = require('mongoose');
const { protect, authorize } = require('../middleware/authMiddleware');
const { resolveActivePatient } = require('../middleware/patientAuthorization');
const { snapshotOptions } = require('../analytics/common');
const { patientOverview, PatientOverviewError } = require('../patient/overview');
const { PatientDoctorError, readDoctorFilters, patientDoctors, patientDoctorDetail, patientDepartments } = require('../patient/doctors');
const { bookAppointment, AppointmentBookingError } = require('../appointments/bookAppointment');
const { patientAppointment } = require('../appointments/patientSerializer');
const { PatientAppointmentError, readPatientAppointmentFilters, patientAppointments, patientAppointmentDetail } = require('../patient/appointments');
const { PatientMedicalRecordError, readMedicalRecordFilters, patientMedicalRecords, patientMedicalRecordDetail } = require('../patient/medicalRecords');
const { readPatientPrescriptionPdf } = require('../patient/prescriptionPdf');
const { PrescriptionPdfError, renderPrescriptionPdf } = require('../doctor/prescriptionPdf');
const { BillingError } = require('../billing/calculations');
const { PDFDocument } = require('pdfkit');
const Payment = require('../models/Payment');
const { readInvoicePdf, readReceiptPdf } = require('../billing/pdfRecords');
const { sendDocument, invoicePdfBytes, receiptPdfBytes } = require('../billing/pdfDownloads');
const { UnsupportedPdfTextError } = require('../billing/pdfLayout');
const { invoiceBalance } = require('../billing/calculations');
const { readInvoiceFilters, readPaymentFilters, patientBillingSummary, patientInvoices,
  patientInvoiceDetail, patientPayments, patientPaymentDetail } = require('../patient/billing');
const { PatientProfileError, safeProfile, updatePatientProfile } = require('../patient/profile');
const { changePatientPassword } = require('../patient/password');
const { SettingsError } = require('../settings/settingsValidation');
const Appointment = require('../models/Appointment');
const { canTransition, transitionAppointment, AppointmentStatusConflictError } = require('../appointments/statusTransition');

const router = express.Router();
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.use(protect, authorize('patient'), resolveActivePatient);

router.post('/settings/password', async (req, res) => {
  if (Object.keys(req.query).length) {
    return res.status(400).json({ success: false, message: 'Password change does not accept query parameters.' });
  }
  try {
    await mongoose.connection.transaction(
      (session) => changePatientPassword(req.user, req.body, session), snapshotOptions);
    return res.status(200).json({ success: true, message: 'Password changed. Sign in again on all devices.' });
  } catch (error) {
    if (error instanceof SettingsError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    if (error.hasErrorLabel?.('TransientTransactionError')) {
      return res.status(409).json({ success: false, message: 'Account changed. Sign in and retry.' });
    }
    if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') {
      return res.status(503).json({ success: false, message: 'Password change timed out. Retry later.' });
    }
    return res.status(500).json({ success: false, message: 'Unable to change password.' });
  }
});

let activePatientBillingPdfs = 0;
function patientBillingPdf(handler) {
  return async (req, res) => {
    if (Object.keys(req.query).length) {
      return res.status(400).json({ success: false, message: 'PDF download does not accept query parameters.' });
    }
    if (activePatientBillingPdfs >= 4) {
      return res.status(503).json({ success: false, message: 'PDF downloads are busy. Retry later.' });
    }
    activePatientBillingPdfs++;
    try { return await handler(req, res); }
    catch (error) {
      if (error instanceof UnsupportedPdfTextError) {
        return res.status(422).json({ success: false, message: error.message });
      }
      return sendPatientBillingError(res, error);
    } finally { activePatientBillingPdfs--; }
  };
}

router.get('/billing/invoices/:id/pdf', patientBillingPdf(async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) {
    return res.status(400).json({ success: false, message: 'Invalid invoice ID.' });
  }
  const invoice = await readInvoicePdf(new mongoose.Types.ObjectId(req.params.id), req.patientProfile._id);
  if (!invoice) return res.status(404).json({ success: false, message: 'Invoice not found.' });
  const bytes = await invoicePdfBytes(invoice, { PDFDocument, BillingError, invoiceBalance, patientCopy: true });
  if (!res.destroyed) return sendDocument(res, bytes, 'invoice', invoice.invoiceNumber);
}));

router.get('/billing/payments/:id/receipt/pdf', patientBillingPdf(async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) {
    return res.status(400).json({ success: false, message: 'Invalid payment ID.' });
  }
  const paymentId = new mongoose.Types.ObjectId(req.params.id);
  const payment = await Payment.findById(paymentId).select('invoice').maxTimeMS(5000).lean();
  if (!payment) return res.status(404).json({ success: false, message: 'Payment not found.' });
  const invoice = await readReceiptPdf(payment.invoice, paymentId, req.patientProfile._id);
  if (!invoice?.payment) return res.status(404).json({ success: false, message: 'Payment not found.' });
  const bytes = await receiptPdfBytes(invoice, { PDFDocument, patientCopy: true });
  if (!res.destroyed) return sendDocument(res, bytes, 'receipt', invoice.payment.receiptNumber);
}));

function sendPatientBillingError(res, error) {
  if (error instanceof BillingError) {
    return res.status(error.status).json({ success: false, message: error.status < 500
      ? error.message : 'Patient billing amounts are unavailable. Retry later.' });
  }
  if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') {
    return res.status(503).json({ success: false, message: 'Patient billing query timed out. Retry later.' });
  }
  return res.status(500).json({ success: false, message: 'Unable to retrieve patient billing.' });
}

router.get('/billing/summary', async (req, res) => {
  if (Object.keys(req.query).length) {
    return res.status(400).json({ success: false, message: 'Billing summary does not accept query parameters.' });
  }
  try {
    const data = await mongoose.connection.transaction(
      (session) => patientBillingSummary(req.user._id, session), snapshotOptions);
    return res.status(200).json({ success: true, data });
  } catch (error) { return sendPatientBillingError(res, error); }
});

router.get('/billing/invoices', async (req, res) => {
  try {
    const filters = readInvoiceFilters(req.query);
    const data = await mongoose.connection.transaction(
      (session) => patientInvoices(req.user._id, filters, session), snapshotOptions);
    return res.status(200).json({ success: true, ...data });
  } catch (error) { return sendPatientBillingError(res, error); }
});

router.get('/billing/invoices/:id', async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) {
    return res.status(400).json({ success: false, message: 'Invalid invoice ID.' });
  }
  if (Object.keys(req.query).length) {
    return res.status(400).json({ success: false, message: 'Invoice detail does not accept query parameters.' });
  }
  try {
    const data = await mongoose.connection.transaction(
      (session) => patientInvoiceDetail(req.user._id, req.params.id, session), snapshotOptions);
    return res.status(200).json({ success: true, data });
  } catch (error) { return sendPatientBillingError(res, error); }
});

router.get('/billing/payments', async (req, res) => {
  try {
    const filters = readPaymentFilters(req.query);
    const data = await mongoose.connection.transaction(
      (session) => patientPayments(req.user._id, filters, session), snapshotOptions);
    return res.status(200).json({ success: true, ...data });
  } catch (error) { return sendPatientBillingError(res, error); }
});

router.get('/billing/payments/:id', async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) {
    return res.status(400).json({ success: false, message: 'Invalid payment ID.' });
  }
  if (Object.keys(req.query).length) {
    return res.status(400).json({ success: false, message: 'Payment detail does not accept query parameters.' });
  }
  try {
    const data = await mongoose.connection.transaction(
      (session) => patientPaymentDetail(req.user._id, req.params.id, session), snapshotOptions);
    return res.status(200).json({ success: true, data });
  } catch (error) { return sendPatientBillingError(res, error); }
});

let activePatientPrescriptionPdfs = 0;
router.get('/prescriptions/:id/pdf', async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) {
    return res.status(400).json({ success: false, message: 'Invalid prescription ID.' });
  }
  if (Object.keys(req.query).length) {
    return res.status(400).json({ success: false, message: 'Prescription PDF does not accept query parameters.' });
  }
  if (activePatientPrescriptionPdfs >= 4) {
    return res.status(503).json({ success: false, message: 'PDF downloads are busy. Retry later.' });
  }
  activePatientPrescriptionPdfs++;
  try {
    const record = await mongoose.connection.transaction(
      (session) => readPatientPrescriptionPdf(req.user._id, req.params.id, session), snapshotOptions);
    const bytes = await renderPrescriptionPdf(record);
    if (res.destroyed) return;
    return res.status(200).set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="mediflow-prescription-${req.params.id}.pdf"`,
      'Content-Length': String(bytes.length),
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Expose-Headers': 'Content-Disposition',
    }).send(bytes);
  } catch (error) {
    if (error instanceof PrescriptionPdfError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    return sendMedicalRecordError(res, error);
  } finally { activePatientPrescriptionPdfs--; }
});

router.get('/prescriptions', async (req, res) => {
  try {
    const filters = readMedicalRecordFilters(req.query);
    const data = await mongoose.connection.transaction(
      (session) => patientMedicalRecords(req.user._id, filters, session, true), snapshotOptions);
    return res.status(200).json({ success: true, ...data });
  } catch (error) { return sendMedicalRecordError(res, error); }
});

router.get('/prescriptions/:id', async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) {
    return res.status(400).json({ success: false, message: 'Invalid prescription ID.' });
  }
  if (Object.keys(req.query).length) {
    return res.status(400).json({ success: false, message: 'Prescription detail does not accept query parameters.' });
  }
  try {
    const data = await mongoose.connection.transaction(
      (session) => patientMedicalRecordDetail(req.user._id, req.params.id, session, true), snapshotOptions);
    return res.status(200).json({ success: true, data });
  } catch (error) { return sendMedicalRecordError(res, error); }
});

function sendMedicalRecordError(res, error) {
  if (error instanceof PatientMedicalRecordError) {
    return res.status(error.status).json({ success: false, message: error.message });
  }
  if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') {
    return res.status(503).json({ success: false, message: 'Medical record query timed out. Retry later.' });
  }
  return res.status(500).json({ success: false, message: 'Unable to retrieve medical records.' });
}

router.get('/medical-records', async (req, res) => {
  try {
    const filters = readMedicalRecordFilters(req.query);
    const data = await mongoose.connection.transaction(
      (session) => patientMedicalRecords(req.user._id, filters, session), snapshotOptions);
    return res.status(200).json({ success: true, ...data });
  } catch (error) { return sendMedicalRecordError(res, error); }
});

router.get('/medical-records/:id', async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) {
    return res.status(400).json({ success: false, message: 'Invalid medical record ID.' });
  }
  if (Object.keys(req.query).length) {
    return res.status(400).json({ success: false, message: 'Medical record detail does not accept query parameters.' });
  }
  try {
    const data = await mongoose.connection.transaction(
      (session) => patientMedicalRecordDetail(req.user._id, req.params.id, session), snapshotOptions);
    return res.status(200).json({ success: true, data });
  } catch (error) { return sendMedicalRecordError(res, error); }
});

router.get('/appointments', async (req, res) => {
  try {
    const filters = readPatientAppointmentFilters(req.query);
    const now = new Date();
    const data = await mongoose.connection.transaction(
      (session) => patientAppointments(req.user._id, filters, session, now), snapshotOptions);
    return res.status(200).json({ success: true, generatedAt: now.toISOString(), ...data });
  } catch (error) {
    if (error instanceof PatientAppointmentError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') {
      return res.status(503).json({ success: false, message: 'Patient appointment query timed out. Retry later.' });
    }
    return res.status(500).json({ success: false, message: 'Unable to retrieve patient appointments.' });
  }
});

router.get('/appointments/:id', async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) {
    return res.status(400).json({ success: false, message: 'Invalid appointment ID.' });
  }
  if (Object.keys(req.query).length) {
    return res.status(400).json({ success: false, message: 'Appointment detail does not accept query parameters.' });
  }
  try {
    const data = await mongoose.connection.transaction(
      (session) => patientAppointmentDetail(req.user._id, req.params.id, session), snapshotOptions);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error instanceof PatientAppointmentError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') {
      return res.status(503).json({ success: false, message: 'Appointment detail timed out. Retry later.' });
    }
    return res.status(500).json({ success: false, message: 'Unable to retrieve appointment.' });
  }
});

router.patch('/appointments/:id/cancel', async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) {
    return res.status(400).json({ success: false, message: 'Invalid appointment ID.' });
  }
  if (Object.keys(req.query).length) {
    return res.status(400).json({ success: false, message: 'Cancellation does not accept query parameters.' });
  }
  const body = req.body ?? {};
  if (typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some((field) => field !== 'cancellationReason') ||
      (body.cancellationReason !== undefined &&
        (typeof body.cancellationReason !== 'string' || body.cancellationReason.length > 500))) {
    return res.status(400).json({ success: false, message: 'Provide an optional cancellation reason of at most 500 characters.' });
  }
  try {
    const appointment = await Appointment.findOne({ _id: req.params.id, patient: req.patientProfile._id })
      .select('_id patient status').maxTimeMS(5000);
    if (!appointment) return res.status(404).json({ success: false, message: 'Appointment not found.' });
    if (!canTransition(appointment.status, 'Cancelled')) {
      return res.status(409).json({ success: false, message: 'Appointment cannot be cancelled from its current status.' });
    }
    const updated = await transitionAppointment(req, appointment, 'Cancelled', body.cancellationReason?.trim());
    await updated.populate([
      { path: 'doctor', select: 'name specialization' },
      { path: 'department', select: 'name' },
    ]);
    return res.status(200).json({ success: true, message: 'Appointment cancelled successfully.',
      appointment: patientAppointment(updated) });
  } catch (error) {
    if (error instanceof AppointmentStatusConflictError || error.hasErrorLabel?.('TransientTransactionError')) {
      return res.status(409).json({ success: false, message: 'Appointment changed. Refresh and retry.' });
    }
    if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') {
      return res.status(503).json({ success: false, message: 'Cancellation timed out. Retry later.' });
    }
    return res.status(500).json({ success: false, message: 'Unable to cancel appointment.' });
  }
});

router.post('/appointments', async (req, res) => {
  const fields = ['doctor', 'appointmentDate', 'startTime', 'endTime', 'type', 'reason'];
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some((field) => !fields.includes(field))) {
    return res.status(400).json({ success: false, message: 'Unsupported appointment fields.' });
  }
  const { doctor, appointmentDate, startTime, endTime, type, reason } = body;
  if (!mongoose.isObjectIdOrHexString(doctor)) {
    return res.status(400).json({ success: false, message: 'Invalid doctor ID.' });
  }
  if (typeof appointmentDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(appointmentDate)) {
    return res.status(400).json({ success: false, message: 'Provide a UTC date in YYYY-MM-DD format.' });
  }
  const day = new Date(appointmentDate + 'T00:00:00.000Z');
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== appointmentDate) {
    return res.status(400).json({ success: false, message: 'Provide a real UTC calendar date.' });
  }
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (typeof startTime !== 'string' || typeof endTime !== 'string' ||
      !time.test(startTime) || !time.test(endTime) || startTime >= endTime) {
    return res.status(400).json({ success: false, message: 'Provide ordered UTC start and end times in HH:mm format.' });
  }
  if (type !== undefined && !['In-Person', 'Teleconsultation'].includes(type)) {
    return res.status(400).json({ success: false, message: 'Invalid appointment type.' });
  }
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 500) {
    return res.status(400).json({ success: false, message: 'Reason must be 1 to 500 characters.' });
  }
  try {
    const appointment = await bookAppointment(req, {
      patient: String(req.patientProfile._id), doctor, startTime, endTime, type, reason,
    }, day, { requireConfiguredSchedule: true, deriveDepartment: true });
    await appointment.populate([
      { path: 'doctor', select: 'name specialization' },
      { path: 'department', select: 'name' },
    ]);
    return res.status(201).json({ success: true, message: 'Appointment booked successfully.',
      appointment: patientAppointment(appointment) });
  } catch (error) {
    if (error instanceof AppointmentBookingError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    if (error.hasErrorLabel?.('TransientTransactionError')) {
      return res.status(409).json({ success: false, message: 'The requested appointment slot is unavailable.' });
    }
    if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') {
      return res.status(503).json({ success: false, message: 'Booking validation timed out. Retry later.' });
    }
    return res.status(500).json({ success: false, message: 'Unable to book appointment.' });
  }
});

router.get('/departments', async (req, res) => {
  if (Object.keys(req.query).length) {
    return res.status(400).json({ success: false, message: 'Patient departments do not accept query parameters.' });
  }
  try {
    const data = await patientDepartments();
    return res.status(200).json({ success: true, count: data.length, data });
  } catch (error) {
    if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') {
      return res.status(503).json({ success: false, message: 'Department query timed out. Retry later.' });
    }
    return res.status(500).json({ success: false, message: 'Unable to retrieve departments.' });
  }
});

router.get('/doctors/:id', async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) {
    return res.status(400).json({ success: false, message: 'Invalid doctor ID.' });
  }
  if (Object.keys(req.query).length) {
    return res.status(400).json({ success: false, message: 'Doctor profile does not accept query parameters.' });
  }
  try {
    const data = await mongoose.connection.transaction(
      (session) => patientDoctorDetail(req.params.id, session), snapshotOptions);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error instanceof PatientDoctorError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') {
      return res.status(503).json({ success: false, message: 'Doctor profile query timed out. Retry later.' });
    }
    return res.status(500).json({ success: false, message: 'Unable to retrieve doctor profile.' });
  }
});

router.get('/doctors', async (req, res) => {
  try {
    const filters = readDoctorFilters(req.query);
    const data = await mongoose.connection.transaction(
      (session) => patientDoctors(filters, session), snapshotOptions);
    return res.status(200).json({ success: true, ...data });
  } catch (error) {
    if (error instanceof PatientDoctorError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') {
      return res.status(503).json({ success: false, message: 'Doctor directory timed out. Retry later.' });
    }
    return res.status(500).json({ success: false, message: 'Unable to retrieve doctors.' });
  }
});

router.get('/overview', async (req, res) => {
  if (Object.keys(req.query).length) {
    return res.status(400).json({ success: false, message: 'Patient overview does not accept query parameters.' });
  }
  const now = new Date();
  try {
    const data = await mongoose.connection.transaction(
      (session) => patientOverview(req.user, session, now), snapshotOptions);
    return res.status(200).json({ success: true, generatedAt: now.toISOString(), ...data });
  } catch (error) {
    if (error instanceof PatientOverviewError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') {
      return res.status(503).json({ success: false, message: 'Patient overview timed out. Retry later.' });
    }
    return res.status(500).json({ success: false, message: 'Unable to retrieve patient overview.' });
  }
});

router.get('/profile', (req, res) => {
  if (Object.keys(req.query).length) {
    return res.status(400).json({ success: false, message: 'Patient profile does not accept query parameters.' });
  }
  return res.status(200).json({
    success: true,
    data: safeProfile(req.patientProfile, req.user),
  });
});

router.put('/profile', async (req, res) => {
  if (Object.keys(req.query).length) {
    return res.status(400).json({ success: false, message: 'Patient profile does not accept query parameters.' });
  }
  try {
    const data = await mongoose.connection.transaction(
      (session) => updatePatientProfile(req.user, req.body, session), snapshotOptions);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error instanceof PatientProfileError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    if (error instanceof mongoose.Error.ValidationError) {
      return res.status(400).json({ success: false, message: 'Invalid patient profile data.' });
    }
    if (error.hasErrorLabel?.('TransientTransactionError')) {
      return res.status(409).json({ success: false, message: 'Patient profile changed. Refresh and retry.' });
    }
    if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') {
      return res.status(503).json({ success: false, message: 'Patient profile update timed out. Retry later.' });
    }
    return res.status(500).json({ success: false, message: 'Unable to update patient profile.' });
  }
});

module.exports = router;
