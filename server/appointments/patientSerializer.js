// Patient responses are intentionally independent of the Appointment schema shape.
// New internal fields cannot become patient-visible through Mongoose serialization.
function patientAppointment(appointment) {
  const doctor = appointment.doctor;
  const department = appointment.department;
  return {
    _id: appointment._id,
    doctor: doctor ? { _id: doctor._id, name: doctor.name, specialization: doctor.specialization } : null,
    department: department ? { _id: department._id, name: department.name } : null,
    appointmentDate: appointment.appointmentDate,
    startTime: appointment.startTime,
    endTime: appointment.endTime,
    type: appointment.type,
    status: appointment.status,
    reason: appointment.reason,
  };
}

module.exports = { patientAppointment };
