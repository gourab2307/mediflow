const express = require('express');
const mongoose = require('mongoose');
const Appointment = require('../models/Appointment');
const Patient = require('../models/Patient');
const Doctor = require('../models/Doctor');
const Department = require('../models/Department');
const { protect, authorize } = require('../middleware/authMiddleware');

const router = express.Router();
// @route   POST /api/appointments
// @desc    Book a new appointment
// @access  Patient, Admin


router.post(
  '/',
  protect,
  authorize('patient', 'admin'),
  async (req, res) => {
    const session = await mongoose.startSession();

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

      // Check patient ownership
      let patientRecord;

      if (req.user.role === 'patient') {
        patientRecord = await Patient.findOne({
          userId: req.user._id,
        });

        if (!patientRecord || !patientRecord._id.equals(patient)) {
          return res.status(403).json({
            success: false,
            message: 'You can only book appointments for yourself.',
          });
        }
      } else {
        patientRecord = await Patient.findById(patient);
      }

      if (!patientRecord) {
        return res.status(404).json({
          success: false,
          message: 'Patient not found.',
        });
      }

      // Verify doctor and department
      const [doctorRecord, departmentRecord] = await Promise.all([
        Doctor.findById(doctor),
        Department.findById(department),
      ]);

      if (!doctorRecord || doctorRecord.isActive === false) {
        return res.status(404).json({
          success: false,
          message: 'Doctor not found or inactive.',
        });
      }

      if (
        doctorRecord.availabilityStatus !== 'Available' ||
        !departmentRecord ||
        departmentRecord.isActive === false ||
        !doctorRecord.department ||
        !doctorRecord.department.equals(departmentRecord._id)
      ) {
        return res.status(400).json({
          success: false,
          message: 'Doctor or department is unavailable.',
        });
      }

      let createdAppointment;

      await session.withTransaction(async () => {
        // Incrementing the lock forces concurrent bookings
        // for the same doctor to conflict at the database level.
        const lockedDoctor = await Doctor.findOneAndUpdate(
          { _id: doctor, isActive: true },
          { $inc: { bookingLock: 1 } },
          { new: true, session }
        );

        if (!lockedDoctor) {
          throw new Error('DOCTOR_UNAVAILABLE');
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
          throw new Error('APPOINTMENT_CONFLICT');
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

        createdAppointment = appointment;
      });

      return res.status(201).json({
        success: true,
        message: 'Appointment booked successfully.',
        appointment: createdAppointment,
      });
    } catch (error) {
      if (error.message === 'APPOINTMENT_CONFLICT') {
        return res.status(409).json({
          success: false,
          message: 'Doctor already has an appointment during this time.',
        });
      }

      if (error.message === 'DOCTOR_UNAVAILABLE') {
        return res.status(409).json({
          success: false,
          message: 'Doctor is no longer available.',
        });
      }

      console.error('Create appointment error:', error);

      return res.status(500).json({
        success: false,
        message: 'Failed to book appointment.',
      });
    } finally {
      await session.endSession();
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

const updatedAppointment = await Appointment.findOneAndUpdate(
  {
    _id: id,
    status: appointment.status,
  },
  {
    $set: updates,
  },
  {
    new: true,
    runValidators: true,
  }
)
  .populate('patient', 'name age gender phone')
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