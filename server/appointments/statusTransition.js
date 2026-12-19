const mongoose = require('mongoose');
const Appointment = require('../models/Appointment');
const { lockActiveDoctor } = require('../middleware/doctorAuthorization');
const { recordMutation } = require('../activity/recordMutation');

const validTransitions = Object.freeze({
  Pending: ['Confirmed', 'Rejected', 'Cancelled'],
  Confirmed: ['Completed', 'Cancelled'],
  Rejected: [], Completed: [], Cancelled: [],
});

class AppointmentStatusConflictError extends Error {}

function canTransition(current, next) {
  return validTransitions[current]?.includes(next) === true;
}

async function transitionAppointment(req, appointment, status, cancellationReason) {
  const updates = { status };
  if (status === 'Cancelled') updates.cancellationReason = cancellationReason ?? '';
  return mongoose.connection.transaction(async (session) => {
    if (req.user.role === 'doctor') await lockActiveDoctor(req.user._id, req.doctorProfile._id, session);
    const updated = await Appointment.findOneAndUpdate(
      { _id: appointment._id, status: appointment.status,
        ...(req.user.role === 'doctor' ? { doctor: req.doctorProfile._id } : {}),
        ...(req.user.role === 'patient' ? { patient: req.patientProfile._id } : {}) },
      { $set: updates },
      { returnDocument: 'after', runValidators: true, session }
    );
    if (!updated) throw new AppointmentStatusConflictError();
    await recordMutation(req.user, 'Appointment', 'StatusChange', 'Appointment', updated._id, session);
    return updated;
  });
}

module.exports = { canTransition, transitionAppointment, AppointmentStatusConflictError };
