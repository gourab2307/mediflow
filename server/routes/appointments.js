const express = require('express');
const mongoose = require('mongoose');
const Appointment = require('../models/Appointment');
const Patient = require('../models/Patient');
const User = require('../models/User');
const Doctor = require('../models/Doctor');
const Department = require('../models/Department');
const { protect, authorize, getPatientTokenVersion } = require('../middleware/authMiddleware');
const { recordMutation } = require('../activity/recordMutation');

const router = express.Router();

class AppointmentBookingError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// @route   POST /api/appointments
// @desc    Book a new appointment
// @access  Patient, Admin


router.post(
  '/',
  protect,
  authorize('patient', 'admin'),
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
      const patientFilter = selfBooking
        ? { _id: patient, userId: req.user._id }
        : { _id: patient };

      const createdAppointment = await mongoose.connection.transaction(async (session) => {
        const patientRecord = await Patient.findOne(patientFilter).session(session).lean();
        if (!patientRecord) {
          throw selfBooking
            ? new AppointmentBookingError(403, 'You can only book appointments for yourself.')
            : new AppointmentBookingError(404, 'Patient not found.');
        }
        if (patientRecord.isArchived === true) {
          throw new AppointmentBookingError(409, 'Appointments cannot be booked for an archived patient.');
        }

        const { bookingVersion = 0 } = patientRecord;
        if (
          !Number.isSafeInteger(bookingVersion) ||
          bookingVersion < 0 ||
          bookingVersion >= Number.MAX_SAFE_INTEGER
        ) {
          throw new AppointmentBookingError(409, 'Patient booking version is invalid or has reached its limit.');
        }

        // Archiving writes to this same patient document. Always lock the patient first.
        const patientLock = await Patient.updateOne(
          { ...patientFilter, isArchived: { $ne: true } },
          { $inc: { bookingVersion: 1 } },
          { session }
        );
        if (patientLock.matchedCount === 0) {
          throw new AppointmentBookingError(409, 'Patient is no longer available for booking.');
        }

        if (selfBooking) {
          const account = await User.findById(patientRecord.userId)
            .select('role isActive patientArchiveSuspended patientTokenVersion')
            .session(session)
            .lean();

          if (
            !account ||
            account.role !== 'patient' ||
            account.isActive === false ||
            account.patientArchiveSuspended === true
          ) {
            throw new AppointmentBookingError(403, 'This patient account is no longer allowed to book appointments.');
          }

          // protect verified the JWT against this request's user snapshot before booking began.
          const verifiedVersion = getPatientTokenVersion(req.user);
          const currentVersion = getPatientTokenVersion(account);
          if (verifiedVersion === undefined || verifiedVersion !== currentVersion) {
            throw new AppointmentBookingError(401, 'Invalid or expired authentication token. Please log in again.');
          }
        }

        const doctorRecord = await Doctor.findById(doctor).session(session);
        if (!doctorRecord || doctorRecord.isActive === false) {
          throw new AppointmentBookingError(404, 'Doctor not found or inactive.');
        }

        const departmentRecord = await Department.findById(department).session(session);
        if (
          doctorRecord.availabilityStatus !== 'Available' ||
          !departmentRecord ||
          departmentRecord.isActive === false ||
          !doctorRecord.department ||
          !doctorRecord.department.equals(departmentRecord._id)
        ) {
          throw new AppointmentBookingError(400, 'Doctor or department is unavailable.');
        }

        // The doctor lock serializes overlapping bookings for that doctor.
        const lockedDoctor = await Doctor.findOneAndUpdate(
          { _id: doctor, isActive: true },
          { $inc: { bookingLock: 1 } },
          { new: true, session }
        );

        if (!lockedDoctor) {
          throw new AppointmentBookingError(409, 'Doctor is no longer available.');
        }

        // Check for overlapping appointments inside transaction
        const conflictingAppointment = await Appointment.findOne({
          doctor,
          appointmentDate: appointmentDay,
          status: { $in: ['Pending', 'Confirmed'] },
          startTime: { $lt: endTime },
          endTime: { $gt: startTime },
        }).session(session);

        if (conflictingAppointment) {
          throw new AppointmentBookingError(409, 'Doctor already has an appointment during this time.');
        }

        const [appointment] = await Appointment.create(
          [
            {
              patient,
              doctor,
              department,
              bookedBy: req.user._id,
              appointmentDate: appointmentDay,
              startTime,
              endTime,
              type: type || 'In-Person',
              reason: reason.trim(),
            },
          ],
          { session }
        );
        await recordMutation(req.user, 'Appointment', 'Create', 'Appointment', appointment._id, session);

        return appointment;
      }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });

      return res.status(201).json({
        success: true,
        message: 'Appointment booked successfully.',
        appointment: createdAppointment,
      });
    } catch (error) {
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
  async (req, res) => {
    try {
      let filter = {};

      // Patients can see only their own appointments
      if (req.user.role === 'patient') {
        const patientRecord = await Patient.findOne({
          userId: req.user._id,
        });

        if (!patientRecord) {
          return res.status(404).json({
            success: false,
            message: 'Patient profile not found.',
          });
        }

        filter.patient = patientRecord._id;
      }

      // Doctors can see only appointments assigned to them
      if (req.user.role === 'doctor') {
        const doctorRecord = await Doctor.findOne({
          userId: req.user._id,
        });

        if (!doctorRecord) {
          return res.status(404).json({
            success: false,
            message: 'Doctor profile not found.',
          });
        }

        filter.doctor = doctorRecord._id;
      }

      // Admins have no additional filter and can see all appointments
      const appointments = await Appointment.find(filter)
        .populate('patient', 'name age gender phone')
        .populate('doctor', 'name specialization')
        .populate('department', 'name')
        .sort({ appointmentDate: -1, startTime: -1 });

      return res.status(200).json({
        success: true,
        count: appointments.length,
        data: appointments,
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
        const patientRecord = await Patient.findOne({
          userId: req.user._id,
        });

        if (
          !patientRecord ||
          !appointment.patient.equals(patientRecord._id)
        ) {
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
        const doctorRecord = await Doctor.findOne({
          userId: req.user._id,
        });

        if (
          !doctorRecord ||
          !appointment.doctor.equals(doctorRecord._id)
        ) {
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
      const validTransitions = {
        Pending: ['Confirmed', 'Rejected', 'Cancelled'],
        Confirmed: ['Completed', 'Cancelled'],
        Rejected: [],
        Completed: [],
        Cancelled: [],
      };

      if (!validTransitions[appointment.status]?.includes(status)) {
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

      if (status === 'Completed' && !consultationNotes?.trim()) {
        return res.status(400).json({
          success: false,
          message: 'Consultation notes are required to complete an appointment.',
        });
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
const updates = {
  status,
};

if (status === 'Completed') {
  updates.consultationNotes = consultationNotes.trim();
}

if (status === 'Cancelled') {
  updates.cancellationReason = cancellationReason.trim();
}

const updatedAppointment = await mongoose.connection.transaction(async (session) => {
  const updated = await Appointment.findOneAndUpdate(
    { _id: id, status: appointment.status },
    { $set: updates },
    { new: true, runValidators: true, session }
  );
  if (updated) await recordMutation(req.user, 'Appointment', 'StatusChange', 'Appointment', updated._id, session);
  return updated;
});
await updatedAppointment?.populate('patient', 'name age gender phone')
  .populate('doctor', 'name specialization')
  .populate('department', 'name');

if (!updatedAppointment) {
  return res.status(409).json({
    success: false,
    message: 'Appointment was modified by another request. Please refresh and try again.',
  });
}

      return res.status(200).json({
        success: true,
        message: `Appointment ${status.toLowerCase()} successfully.`,
        appointment: updatedAppointment,
      });
    } catch (error) {
      console.error('Update appointment status error:', error);

      return res.status(500).json({
        success: false,
        message: 'Failed to update appointment status.',
      });
    }
  }
);


module.exports = router;
