const mongoose = require('mongoose');
const Appointment = require('../models/Appointment');
const Patient = require('../models/Patient');
const User = require('../models/User');
const Doctor = require('../models/Doctor');
const Department = require('../models/Department');
const DoctorAvailability = require('../models/DoctorAvailability');
const DoctorScheduleException = require('../models/DoctorScheduleException');
const { AvailableSlotsError, validateSlotDate, blockedByException, isBookableSlot } = require('../doctor/availableSlots');
const { getPatientTokenVersion } = require('../middleware/authMiddleware');
const { recordMutation } = require('../activity/recordMutation');

class AppointmentBookingError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function bookAppointment(req, fields, appointmentDay, { requireConfiguredSchedule = false, deriveDepartment = false } = {}) {
  const { patient, doctor, department, startTime, endTime, type, reason } = fields;
  const selfBooking = req.user.role === 'patient';
  const patientFilter = selfBooking
    ? { _id: req.patientProfile._id, userId: req.user._id }
    : { _id: patient };
  if (selfBooking && patient !== String(req.patientProfile._id)) {
    throw new AppointmentBookingError(403, 'You can only book appointments for yourself.');
  }
  return mongoose.connection.transaction(async (session) => {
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

    const selectedDepartment = deriveDepartment ? doctorRecord.department : department;
    const departmentRecord = await Department.findById(selectedDepartment).session(session);
    if (
      doctorRecord.availabilityStatus !== 'Available' ||
      !departmentRecord ||
      departmentRecord.isActive === false ||
      !doctorRecord.department ||
      !doctorRecord.department.equals(departmentRecord._id)
    ) {
      throw new AppointmentBookingError(deriveDepartment ? 409 : 400, 'Doctor or department is unavailable.');
    }

    // The doctor lock serializes overlapping bookings for that doctor.
    const lockedDoctor = await Doctor.findOneAndUpdate(
      { _id: doctor, isActive: true },
      { $inc: { bookingLock: 1 } },
      { returnDocument: 'after', session }
    );

    if (!lockedDoctor) {
      throw new AppointmentBookingError(409, 'Doctor is no longer available.');
    }

    // Schedule reads occur after the doctor lock in this booking transaction.
    const availability = await DoctorAvailability.findOne({ doctor })
      .select('timezone weeklyHours slotDurationMinutes').session(session).maxTimeMS(5000).lean();
    if (requireConfiguredSchedule && !availability) {
      throw new AppointmentBookingError(409, 'The doctor has no configured booking schedule.');
    }
    const scheduleException = await DoctorScheduleException.findOne({ doctor, date: appointmentDay })
      .select('fullDay blockedIntervals').session(session).maxTimeMS(5000).lean();
    const requestedSlot = { startTime, endTime };
    if (blockedByException(requestedSlot, scheduleException)) {
      throw new AppointmentBookingError(409, 'The requested appointment slot is unavailable.');
    }
    const bookingNow = new Date();
    if (availability) {
      try { validateSlotDate(appointmentDay.toISOString().slice(0, 10), bookingNow); }
      catch (error) {
        if (error instanceof AvailableSlotsError || error.status === 400) {
          throw new AppointmentBookingError(409, 'The requested appointment slot is unavailable.');
        }
        throw error;
      }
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
    if (availability && !isBookableSlot(availability, appointmentDay, requestedSlot,
      { exception: scheduleException, appointments: [], now: bookingNow })) {
      throw new AppointmentBookingError(409, 'The requested appointment slot is unavailable.');
    }

    const [appointment] = await Appointment.create(
      [
        {
          patient,
          doctor,
          department: selectedDepartment,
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
}

module.exports = { bookAppointment, AppointmentBookingError };
