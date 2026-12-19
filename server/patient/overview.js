const Patient = require('../models/Patient');
const Appointment = require('../models/Appointment');
const Doctor = require('../models/Doctor');
const Department = require('../models/Department');
const { patientAppointment } = require('../appointments/patientSerializer');
const { count, statuses } = require('../analytics/aggregation');
const { safeTotal } = require('../analytics/metricMath');
const { utcAppointmentWindow } = require('./appointmentTime');

const LIST_LIMIT = 5;
const queryOptions = { maxTimeMS: 5000 };

class PatientOverviewError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function patientOverview(user, session, now = new Date()) {
  // Recheck the linked profile inside the snapshot so the overview does not mix
  // a pre-archive authorization read with post-archive appointment reads.
  const patient = await Patient.findOne({ userId: user._id })
    .select('_id name age gender phone isArchived').session(session).setOptions(queryOptions).lean();
  if (!patient) throw new PatientOverviewError(404, 'Patient profile not found.');
  if (patient.isArchived === true) throw new PatientOverviewError(403, 'Patient profile is archived.');

  const { futureStart } = utcAppointmentWindow(now);
  const scope = { patient: patient._id };
  const upcomingFilter = { ...scope, status: { $in: ['Pending', 'Confirmed'] }, ...futureStart };
  const historyFilter = { ...scope, $nor: [{ status: { $in: ['Pending', 'Confirmed'] }, ...futureStart }] };
  const projection = '_id doctor department appointmentDate startTime endTime type status reason';

  const statusRows = await Appointment.aggregate([
    { $match: scope }, { $group: { _id: '$status', total: { $sum: 1 } } },
  ]).session(session).option(queryOptions);
  const upcomingTotal = await Appointment.countDocuments(upcomingFilter).session(session).setOptions(queryOptions);
  const upcomingRows = await Appointment.find(upcomingFilter).select(projection)
    .sort({ appointmentDate: 1, startTime: 1, _id: 1 }).limit(LIST_LIMIT)
    .session(session).setOptions(queryOptions).lean();
  const recentRows = await Appointment.find(historyFilter).select(projection)
    .sort({ appointmentDate: -1, startTime: -1, _id: -1 }).limit(LIST_LIMIT)
    .session(session).setOptions(queryOptions).lean();

  const counts = Object.fromEntries(statuses.map((status) => [status.toLowerCase(), 0]));
  let total = 0;
  for (const row of statusRows) {
    const value = count(row.total);
    total = safeTotal([total, value]);
    if (statuses.includes(row._id)) counts[row._id.toLowerCase()] = value;
  }

  const rows = [...upcomingRows, ...recentRows];
  const doctorIds = [...new Set(rows.map((row) => String(row.doctor)).filter((id) => id !== 'undefined' && id !== 'null'))];
  const departmentIds = [...new Set(rows.map((row) => String(row.department)).filter((id) => id !== 'undefined' && id !== 'null'))];
  const doctors = await Doctor.find({ _id: { $in: doctorIds } }).select('_id name specialization')
    .session(session).setOptions(queryOptions).lean();
  const departments = await Department.find({ _id: { $in: departmentIds } }).select('_id name')
    .session(session).setOptions(queryOptions).lean();
  const doctorMap = new Map(doctors.map((row) => [String(row._id), row]));
  const departmentMap = new Map(departments.map((row) => [String(row._id), row]));
  const serialize = (row) => patientAppointment({ ...row,
    doctor: doctorMap.get(String(row.doctor)) ?? null,
    department: departmentMap.get(String(row.department)) ?? null,
  });
  const upcoming = upcomingRows.map(serialize);

  return {
    patient: { id: patient._id, name: patient.name, age: patient.age, gender: patient.gender,
      phone: patient.phone, email: user.email, role: user.role },
    timezone: 'UTC',
    appointmentCounts: { total, upcoming: count(upcomingTotal), ...counts },
    upcoming: { total: count(upcomingTotal), limit: LIST_LIMIT, next: upcoming[0] ?? null, data: upcoming },
    recentHistory: { limit: LIST_LIMIT, data: recentRows.map(serialize) },
  };
}

module.exports = { patientOverview, PatientOverviewError, LIST_LIMIT };
