const express = require('express');
const mongoose = require('mongoose');
const Appointment = require('../models/Appointment');
const Patient = require('../models/Patient');
const { resolveDoctorForAppointment, DoctorAccessError } = require('../middleware/doctorAuthorization');
const { protect, authorize } = require('../middleware/authMiddleware');
const { AvailableSlotsError } = require('../doctor/availableSlots');
const { canTransition, transitionAppointment, AppointmentStatusConflictError } = require('../appointments/statusTransition');
const { bookAppointment, AppointmentBookingError } = require('../appointments/bookAppointment');
const { resolveActivePatient } = require('../middleware/patientAuthorization');
const { patientAppointment } = require('../appointments/patientSerializer');

const router = express.Router();

function resolvePatientForAppointment(req, res, next) {
  if (req.user.role !== 'patient') return next();
  res.set('Cache-Control', 'private, no-store');
  return resolveActivePatient(req, res, next);
}

// @route   POST /api/appointments
// @desc    Book a new appointment
// @access  Patient, Admin


router.post(
  '/',
  protect,
  authorize('patient', 'admin'),
  resolvePatientForAppointment,
  async (req, res) => {
    try {
      const {
        patient,
        doctor,
        department,
        appointmentDate,
        startTime,
        endTime,
        type,
        reason,
      } = req.body;

      // Validate required fields
      if (
        !patient ||
        !doctor ||
        !department ||
        !appointmentDate ||
        !startTime ||
        !endTime ||
        !reason?.trim()
      ) {
        return res.status(400).json({
          success: false,
          message: 'Please provide all required appointment details.',
        });
      }

      // Validate MongoDB IDs
      if (
        !mongoose.isValidObjectId(patient) ||
        !mongoose.isValidObjectId(doctor) ||
        !mongoose.isValidObjectId(department)
      ) {
        return res.status(400).json({
          success: false,
          message: 'Invalid patient, doctor or department ID.',
        });
      }

      // Validate time format
      const timeRegex = /^([01]\d|2[0-3]):([0-5]\d)$/;

      if (!timeRegex.test(startTime) || !timeRegex.test(endTime)) {
        return res.status(400).json({
          success: false,
          message: 'Time must be in HH:MM format.',
        });
      }

      if (startTime >= endTime) {
        return res.status(400).json({
          success: false,
          message: 'End time must be later than start time.',
        });
      }

      // Validate appointment type
      if (
        type &&
        !['In-Person', 'Teleconsultation'].includes(type)
      ) {
        return res.status(400).json({
          success: false,
          message: 'Invalid appointment type.',
        });
      }

      // Validate appointment date
      const date = new Date(appointmentDate);

      if (Number.isNaN(date.getTime())) {
        return res.status(400).json({
          success: false,
          message: 'Invalid appointment date.',
        });
      }

      // Normalize date to UTC calendar day
      const appointmentDay = new Date(
        Date.UTC(
          date.getUTCFullYear(),
          date.getUTCMonth(),
          date.getUTCDate()
        )
      );

      const tomorrow = new Date();
      tomorrow.setUTCHours(0, 0, 0, 0);

      const today = new Date(
        Date.UTC(
          tomorrow.getUTCFullYear(),
          tomorrow.getUTCMonth(),
          tomorrow.getUTCDate()
        )
      );

      if (appointmentDay < today) {
        return res.status(400).json({
          success: false,
          message: 'Appointments cannot be booked in the past.',
        });
      }

      const selfBooking = req.user.role === 'patient';
      const createdAppointment = await bookAppointment(req,
        { patient, doctor, department, startTime, endTime, type, reason }, appointmentDay);

      if (selfBooking) await createdAppointment.populate([
        { path: 'doctor', select: 'name specialization' },
        { path: 'department', select: 'name' },
      ]);
      return res.status(201).json({
        success: true,
        message: 'Appointment booked successfully.',
        appointment: selfBooking ? patientAppointment(createdAppointment) : createdAppointment,
      });
    } catch (error) {
      if (error instanceof AvailableSlotsError) {
        return res.status(error.status).json({ success: false, message: 'Doctor availability could not be validated.' });
      }
      if (error.hasErrorLabel?.('TransientTransactionError')) {
        return res.status(409).json({ success: false, message: 'The requested appointment slot is unavailable.' });
      }
      if (error instanceof AppointmentBookingError) {
        return res.status(error.status).json({
          success: false,
          message: error.message,
        });
      }

      console.error('Create appointment error.');

      return res.status(500).json({
        success: false,
        message: 'Failed to book appointment.',
      });
    }
  }
);


// @route   GET /api/appointments
// @desc    Get appointments based on the logged-in user's role
// @access  Patient, Doctor, Admin

router.get(
  '/',
  protect,
  authorize('patient', 'doctor', 'admin'),
  resolveDoctorForAppointment,
  resolvePatientForAppointment,
  async (req, res) => {
    try {
      let filter = {};

      // Patients can see only their own appointments
      if (req.user.role === 'patient') {
        filter.patient = req.patientProfile._id;
      }

      // Doctors can see only appointments assigned to them
      if (req.user.role === 'doctor') {
        filter.doctor = req.doctorProfile._id;
      }

      // Admins have no additional filter and can see all appointments
      const patientRequest = req.user.role === 'patient';
      const appointments = await (patientRequest
        ? Appointment.find(filter).select('_id doctor department appointmentDate startTime endTime type status reason')
          .populate('doctor', 'name specialization').populate('department', 'name')
        : Appointment.find(filter).populate('patient', 'name age gender phone')
          .populate('doctor', 'name specialization').populate('department', 'name'))
        .sort({ appointmentDate: -1, startTime: -1 });

      return res.status(200).json({
        success: true,
        count: appointments.length,
        data: patientRequest ? appointments.map(patientAppointment) : appointments,
      });
    } catch (error) {
      console.error('Get appointments error:', error);

      return res.status(500).json({
        success: false,
        message: 'Failed to fetch appointments.',
      });
    }
  }
);

// @route   PATCH /api/appointments/:id/status
// @desc    Update appointment status
// @access  Patient, Doctor, Admin

router.patch(
  '/:id/status',
  protect,
  authorize('patient', 'doctor', 'admin'),
  resolveDoctorForAppointment,
  resolvePatientForAppointment,
  async (req, res) => {
    try {
      const { id } = req.params;
      const { status, consultationNotes, cancellationReason } = req.body;

      if (!mongoose.isValidObjectId(id)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid appointment ID.',
        });
      }

      const allowedStatuses = [
        'Confirmed',
        'Rejected',
        'Completed',
        'Cancelled',
      ];

      if (!allowedStatuses.includes(status)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid appointment status.',
        });
      }

      const appointment = await Appointment.findById(id);

      if (!appointment) {
        return res.status(404).json({
          success: false,
          message: 'Appointment not found.',
        });
      }

      // Verify who owns or is assigned to this appointment
      if (req.user.role === 'patient') {
        if (!appointment.patient.equals(req.patientProfile._id)) {
          return res.status(403).json({
            success: false,
            message: 'You can only manage your own appointments.',
          });
        }

        if (status !== 'Cancelled') {
          return res.status(403).json({
            success: false,
            message: 'Patients can only cancel appointments.',
          });
        }
      }

      if (req.user.role === 'doctor') {
        if (!appointment.doctor.equals(req.doctorProfile._id)) {
          return res.status(403).json({
            success: false,
            message: 'You can only manage your assigned appointments.',
          });
        }

        if (status === 'Cancelled') {
          return res.status(403).json({
            success: false,
            message: 'Doctors cannot cancel appointments through this action.',
          });
        }
      }

      // Validate appointment status transitions
      if (!canTransition(appointment.status, status)) {
        return res.status(400).json({
          success: false,
          message: `Cannot change appointment from ${appointment.status} to ${status}.`,
        });
      }

      // Validate optional notes
      if (
        consultationNotes !== undefined &&
        (typeof consultationNotes !== 'string' ||
          consultationNotes.length > 5000)
      ) {
        return res.status(400).json({
          success: false,
          message: 'Consultation notes must be a string of at most 5000 characters.',
        });
      }

      if (
        cancellationReason !== undefined &&
        (typeof cancellationReason !== 'string' ||
          cancellationReason.length > 500)
      ) {
        return res.status(400).json({
          success: false,
          message: 'Cancellation reason must be at most 500 characters.',
        });
      }

      if (status === 'Completed' && req.user.role !== 'doctor') {
        return res.status(403).json({
          success: false,
          message: 'Only the assigned doctor can complete an appointment.',
        });
      }

      if (status === 'Completed') {
        return res.status(409).json({ success: false, message: 'Complete appointments through consultation finalization.' });
      }

      if (
        status === 'Cancelled' &&
        !cancellationReason?.trim()
      ) {
        return res.status(400).json({
          success: false,
          message: 'Please provide a cancellation reason.',
        });
      }

      // Atomically update appointment status
      const updatedAppointment = await transitionAppointment(
        req, appointment, status, status === 'Cancelled' ? cancellationReason.trim() : undefined);

await updatedAppointment.populate([
  ...(req.user.role === 'patient' ? [] : [{ path: 'patient', select: 'name age gender phone' }]),
  { path: 'doctor', select: 'name specialization' },
  { path: 'department', select: 'name' },
]);

      return res.status(200).json({
        success: true,
        message: `Appointment ${status.toLowerCase()} successfully.`,
        appointment: req.user.role === 'patient' ? patientAppointment(updatedAppointment) : updatedAppointment,
      });
    } catch (error) {
      if (error instanceof AppointmentStatusConflictError) {
        return res.status(409).json({ success: false,
          message: 'Appointment was modified by another request. Please refresh and try again.' });
      }
      if (error instanceof DoctorAccessError) {
        return res.status(403).json({ success: false, message: error.message });
      }
      console.error('Update appointment status error:', error);

      return res.status(500).json({
        success: false,
        message: 'Failed to update appointment status.',
      });
    }
  }
);


module.exports = router;
