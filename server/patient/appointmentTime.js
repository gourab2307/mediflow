const DAY_MS = 86_400_000;

function utcAppointmentWindow(now) {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const tomorrow = new Date(today.getTime() + DAY_MS);
  const time = now.toISOString().slice(11, 16);
  // A slot beginning in the current UTC minute is no longer in the future.
  const futureStart = { $or: [
    { appointmentDate: { $gte: tomorrow } },
    { appointmentDate: { $gte: today, $lt: tomorrow }, startTime: { $gt: time } },
  ] };
  return { today, tomorrow, futureStart };
}

module.exports = { DAY_MS, utcAppointmentWindow };
