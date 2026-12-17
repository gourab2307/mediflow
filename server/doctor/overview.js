const Doctor = require('../models/Doctor');
const Department = require('../models/Department');
const Patient = require('../models/Patient');
const Appointment = require('../models/Appointment');
const { statuses, category, count, distribution, aggregate } = require('../analytics/aggregation');
const { safeTotal } = require('../analytics/metricMath');

const DAY_MS = 86_400_000;
const LIST_LIMIT = 10;
const startsAt = (date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
const day = (date) => date.toISOString().slice(0, 10);
const queryOptions = { maxTimeMS: 5000 };

class DoctorOverviewError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function doctorOverview(userId, session, now = new Date()) {
  const doctor = await Doctor.findOne({ userId }).select('_id name specialization department availabilityStatus isActive')
    .session(session).setOptions(queryOptions).lean();
  if (!doctor) throw new DoctorOverviewError(404, 'Doctor profile not found.');
  if (doctor.isActive !== true) throw new DoctorOverviewError(403, 'Doctor profile is inactive.');
  const todayStart = startsAt(now);
  const tomorrow = new Date(todayStart.getTime() + DAY_MS);
  const sevenStart = new Date(todayStart.getTime() - 6 * DAY_MS);
  const thirtyStart = new Date(todayStart.getTime() - 29 * DAY_MS);
  const time = now.toISOString().slice(11, 16);
  const scope = { doctor: doctor._id };
  const today = { ...scope, appointmentDate: { $gte: todayStart, $lt: tomorrow } };
  const upcoming = { ...scope, status: { $in: ['Pending', 'Confirmed'] }, $or: [
    { appointmentDate: { $gte: tomorrow } },
    { appointmentDate: { $gte: todayStart, $lt: tomorrow }, startTime: { $gte: time } },
  ] };
  const pending = { ...scope, status: 'Pending' };
  const schedule = { ...today, status: { $in: ['Pending', 'Confirmed'] } };

  const statusRows = await aggregate(Appointment, [
    { $match: today }, { $group: { _id: category('status', statuses), count: { $sum: 1 } } },
  ], session);
  const todayStatuses = distribution(statusRows, [...statuses, 'Unknown']);
  const upcomingTotal = count(await Appointment.countDocuments(upcoming).session(session).setOptions(queryOptions));
  const pendingTotal = count(await Appointment.countDocuments(pending).session(session).setOptions(queryOptions));
  const projection = '_id patient department appointmentDate startTime endTime type status';
  const todayRows = await Appointment.find(schedule).select(projection).sort({ startTime: 1, _id: 1 })
    .limit(LIST_LIMIT).session(session).setOptions(queryOptions).lean();
  const upcomingRows = await Appointment.find(upcoming).select(projection).sort({ appointmentDate: 1, startTime: 1, _id: 1 })
    .limit(LIST_LIMIT).session(session).setOptions(queryOptions).lean();
  const pendingRows = await Appointment.find(pending).select(projection).sort({ appointmentDate: 1, startTime: 1, _id: 1 })
    .limit(LIST_LIMIT).session(session).setOptions(queryOptions).lean();
  const [completed] = await aggregate(Appointment, [
    { $match: { ...scope, status: 'Completed', appointmentDate: { $gte: thirtyStart, $lt: tomorrow } } },
    { $facet: {
      consultations: [{ $count: 'total' }],
      patients: [{ $match: { $expr: { $eq: [{ $type: '$patient' }, 'objectId'] } } },
        { $group: { _id: '$patient' } }, { $count: 'total' }],
    } },
  ], session);
  const sevenRows = await aggregate(Appointment, [
    { $match: { ...scope, appointmentDate: { $gte: sevenStart, $lt: tomorrow } } },
    { $group: { _id: { date: { $dateToString: { date: '$appointmentDate', format: '%Y-%m-%d', timezone: 'UTC' } },
      status: category('status', statuses) }, count: { $sum: 1 } } },
  ], session);
  const activity = new Map();
  for (const row of sevenRows) {
    const key = row._id.date;
    const values = activity.get(key) ?? { scheduled: 0, completed: 0 };
    values.scheduled = safeTotal([values.scheduled, count(row.count)]);
    if (row._id.status === 'Completed') values.completed = safeTotal([values.completed, count(row.count)]);
    activity.set(key, values);
  }
  const dates = Array.from({ length: 7 }, (_, index) => day(new Date(sevenStart.getTime() + index * DAY_MS)));
  const allRows = [...todayRows, ...upcomingRows, ...pendingRows];
  const patientIds = [...new Set(allRows.map((row) => row.patient).filter(Boolean).map(String))];
  const departmentIds = [...new Set([doctor.department, ...allRows.map((row) => row.department)].filter(Boolean).map(String))];
  const patients = await Patient.find({ _id: { $in: patientIds } }).select('_id name').session(session).setOptions(queryOptions).lean();
  const departments = await Department.find({ _id: { $in: departmentIds } }).select('_id name isActive').session(session).setOptions(queryOptions).lean();
  const patientNames = new Map(patients.map((row) => [String(row._id), row.name]));
  const departmentDetails = new Map(departments.map((row) => [String(row._id), row]));
  const safeRows = (rows) => rows.map((row) => ({
    id: row._id, appointmentDate: row.appointmentDate, startTime: row.startTime, endTime: row.endTime,
    type: row.type, status: row.status,
    patient: { id: row.patient, name: patientNames.get(String(row.patient)) ?? 'Unknown patient' },
    department: { id: row.department, name: departmentDetails.get(String(row.department))?.name ?? 'Unknown department' },
  }));
  const department = departmentDetails.get(String(doctor.department));
  return {
    doctor: { id: doctor._id, name: doctor.name, specialization: doctor.specialization,
      availabilityStatus: doctor.availabilityStatus,
      department: doctor.department ? { id: doctor.department, name: department?.name ?? 'Unknown department', isActive: department?.isActive ?? null } : null },
    today: { date: day(todayStart), start: todayStart.toISOString(), endExclusive: tomorrow.toISOString(),
      total: safeTotal(Object.values(todayStatuses)), statusCounts: todayStatuses,
      schedule: { total: safeTotal([todayStatuses.Pending, todayStatuses.Confirmed]), limit: LIST_LIMIT, data: safeRows(todayRows) } },
    upcoming: { total: upcomingTotal, limit: LIST_LIMIT, data: safeRows(upcomingRows) },
    pendingRequests: { total: pendingTotal, limit: LIST_LIMIT, data: safeRows(pendingRows) },
    last30Days: { from: day(thirtyStart), to: day(todayStart), start: thirtyStart.toISOString(), endExclusive: tomorrow.toISOString(),
      dateBasis: 'appointmentDate', completedConsultations: count(completed?.consultations?.[0]?.total ?? 0),
      distinctCompletedPatients: count(completed?.patients?.[0]?.total ?? 0) },
    last7Days: { from: day(sevenStart), to: day(todayStart), dateBasis: 'appointmentDate',
      buckets: dates.map((date) => ({ date, scheduled: activity.get(date)?.scheduled ?? 0, completed: activity.get(date)?.completed ?? 0 })) },
  };
}

module.exports = { doctorOverview, DoctorOverviewError, LIST_LIMIT };
