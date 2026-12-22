const express = require('express');
const mongoose = require('mongoose');
const Appointment = require('../models/Appointment');
const Patient = require('../models/Patient');
const Doctor = require('../models/Doctor');
const Department = require('../models/Department');
const { resolveDoctorForAppointment, DoctorAccessError } = require('../middleware/doctorAuthorization');
const { protect, authorize } = require('../middleware/authMiddleware');
const { AvailableSlotsError } = require('../doctor/availableSlots');
const { canTransition, transitionAppointment, AppointmentStatusConflictError } = require('../appointments/statusTransition');
const { bookAppointment, AppointmentBookingError } = require('../appointments/bookAppointment');
const { resolveActivePatient } = require('../middleware/patientAuthorization');
const { patientAppointment } = require('../appointments/patientSerializer');
const { logFailure } = require('../middleware/operationalErrors');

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


function readListOptions(query) {
  const allowed = ['page', 'limit', 'search', 'status', 'date', 'doctorId', 'patientId', 'departmentId', 'type', 'sort', 'direction'];
  if (Object.keys(query).some((key) => !allowed.includes(key)) ||
      Object.values(query).some((value) => typeof value !== 'string')) return null;
  const number = (value, fallback, maximum) => {
    if (value === undefined) return fallback;
    if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > maximum) return null;
    return Number(value);
  };
  const page = number(query.page, 1, 10000);
  const limit = number(query.limit, 10, 100);
  if (!page || !limit || (page - 1) * limit > 100000 ||
      (query.search !== undefined && (query.search.length > 80 ||
        Array.from(query.search).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127))) ||
      (query.status !== undefined && !['Pending', 'Confirmed', 'Completed', 'Cancelled', 'Rejected'].includes(query.status)) ||
      (query.type !== undefined && !['In-Person', 'Teleconsultation'].includes(query.type)) ||
      !['appointmentDate', 'createdAt', 'startTime'].includes(query.sort ?? 'appointmentDate') ||
      !['asc', 'desc'].includes(query.direction ?? 'desc') ||
      ['doctorId', 'patientId', 'departmentId'].some((key) => query[key] !== undefined && !mongoose.isObjectIdOrHexString(query[key]))) return null;
  let day;
  if (query.date !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(query.date)) return null;
    day = new Date(query.date + 'T00:00:00.000Z');
    if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== query.date) return null;
  }
  return { page, limit, search: query.search?.trim() ?? '', status: query.status, type: query.type,
    day, doctorId: query.doctorId, patientId: query.patientId, departmentId: query.departmentId,
    sort: query.sort ?? 'appointmentDate', direction: query.direction ?? 'desc' };
}

const literalSearch = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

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
      const options = readListOptions(req.query);
      if (!options) return res.status(400).json({ success: false, message: 'Invalid appointment list filters or pagination.' });
      if ((req.user.role === 'patient' && options.patientId) ||
          (req.user.role === 'doctor' && options.doctorId)) {
        return res.status(400).json({ success: false, message: 'Account ownership filters cannot be changed.' });
      }
      const scope = {};

      // Patients can see only their own appointments
      if (req.user.role === 'patient') {
        scope.patient = req.patientProfile._id;
      }

      // Doctors can see only appointments assigned to them
      if (req.user.role === 'doctor') {
        scope.doctor = req.doctorProfile._id;
      }

      // Admins have no additional filter and can see all appointments
      const filter = { ...scope };
      if (options.status) filter.status = options.status;
      if (options.type) filter.type = options.type;
      if (options.doctorId) filter.doctor = new mongoose.Types.ObjectId(options.doctorId);
      if (options.patientId) filter.patient = new mongoose.Types.ObjectId(options.patientId);
      if (options.departmentId) filter.department = new mongoose.Types.ObjectId(options.departmentId);
      if (options.day) filter.appointmentDate = { $gte: options.day,
        $lt: new Date(options.day.getTime() + 86400000) };
      const patientRequest = req.user.role === 'patient';
      const direction = options.direction === 'asc' ? 1 : -1;
      const ordering = options.sort === 'appointmentDate'
        ? { appointmentDate: direction, startTime: direction, _id: direction }
        : { [options.sort]: direction, _id: direction };
      const offset = (options.page - 1) * options.limit;
      const pageRead = options.search ? (async () => {
        const expression = { $regex: literalSearch(options.search), $options: 'i' };
        const [result] = await Appointment.aggregate([
          { $match: filter },
          { $lookup: { from: Patient.collection.name, localField: 'patient', foreignField: '_id', as: 'patientRecord',
            pipeline: [{ $project: { name: 1, age: 1, gender: 1, phone: 1 } }] } },
          { $lookup: { from: Doctor.collection.name, localField: 'doctor', foreignField: '_id', as: 'doctorRecord',
            pipeline: [{ $project: { name: 1, specialization: 1 } }] } },
          { $lookup: { from: Department.collection.name, localField: 'department', foreignField: '_id', as: 'departmentRecord',
            pipeline: [{ $project: { name: 1 } }] } },
          { $match: { $or: ['patientRecord.name', 'doctorRecord.name', 'departmentRecord.name']
            .map((field) => ({ [field]: expression })) } },
          { $facet: { count: [{ $count: 'total' }], data: [
            { $sort: ordering }, { $skip: offset }, { $limit: options.limit },
            { $project: { appointmentDate: 1, startTime: 1, endTime: 1, type: 1, status: 1, reason: 1,
              ...(patientRequest ? {} : { cancellationReason: 1, consultationNotes: 1,
                patient: { $arrayElemAt: ['$patientRecord', 0] } }),
              doctor: { $arrayElemAt: ['$doctorRecord', 0] },
              department: { $arrayElemAt: ['$departmentRecord', 0] } } },
          ] } },
        ]).option({ maxTimeMS: 5000 });
        return { appointments: result?.data ?? [], total: result?.count?.[0]?.total ?? 0 };
      })() : (async () => {
        const query = Appointment.find(filter)
          .select(patientRequest
            ? '_id doctor department appointmentDate startTime endTime type status reason'
            : '_id patient doctor department appointmentDate startTime endTime type status reason cancellationReason consultationNotes')
          .sort(ordering).skip(offset).limit(options.limit);
        if (!patientRequest) query.populate('patient', 'name age gender phone');
        query.populate('doctor', 'name specialization').populate('department', 'name');
        const [appointments, total] = await Promise.all([query.lean(), Appointment.countDocuments(filter)]);
        return { appointments, total };
      })();
      const [{ appointments, total }, statuses] = await Promise.all([
        pageRead,
        Appointment.aggregate([{ $match: scope }, { $group: { _id: '$status', count: { $sum: 1 } } }]).option({ maxTimeMS: 5000 }),
      ]);
      const summary = { total: 0, Pending: 0, Confirmed: 0, Completed: 0, Cancelled: 0, Rejected: 0 };
      for (const row of statuses) {
        summary.total += row.count;
        if (Object.hasOwn(summary, row._id)) summary[row._id] = row.count;
      }

      return res.status(200).json({
        success: true,
        count: appointments.length,
        data: patientRequest ? appointments.map(patientAppointment) : appointments,
        pagination: { page: options.page, limit: options.limit, total, totalPages: Math.ceil(total / options.limit) },
        summary,
      });
    } catch {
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
      logFailure(req, res, 'appointment_status_failed', 'unexpected', 500);

      return res.status(500).json({
        success: false,
        message: 'Failed to update appointment status.',
      });
    }
  }
);


module.exports = router;
