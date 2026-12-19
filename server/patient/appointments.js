const Patient = require('../models/Patient');
const Doctor = require('../models/Doctor');
const Department = require('../models/Department');
const Appointment = require('../models/Appointment');
const { statuses, count } = require('../analytics/aggregation');
const { patientAppointment } = require('../appointments/patientSerializer');
const { DAY_MS, utcAppointmentWindow } = require('./appointmentTime');
const mongoose = require('mongoose');

const MAX_PAGE = 10000;
const MAX_LIMIT = 100;
const MAX_SEARCH = 80;

class PatientAppointmentError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function positiveInteger(value, fallback, maximum, label) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    throw new PatientAppointmentError(400, `Invalid ${label}.`);
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number > maximum) throw new PatientAppointmentError(400, `Invalid ${label}.`);
  return number;
}

function utcDay(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new PatientAppointmentError(400, `${label} must be a UTC date in YYYY-MM-DD format.`);
  }
  const date = new Date(value + 'T00:00:00.000Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new PatientAppointmentError(400, `${label} must be a real UTC calendar date.`);
  }
  return date;
}

function readPatientAppointmentFilters(query) {
  if (!query || typeof query !== 'object' || Array.isArray(query) ||
    Object.keys(query).some((key) => !['page', 'limit', 'scope', 'status', 'search', 'from', 'to'].includes(key)) ||
    Object.values(query).some((value) => typeof value !== 'string')) {
    throw new PatientAppointmentError(400, 'Unsupported patient appointment query parameters.');
  }
  const page = positiveInteger(query.page, 1, MAX_PAGE, 'page');
  const limit = positiveInteger(query.limit, 10, MAX_LIMIT, 'limit');
  const scope = query.scope ?? 'all';
  if (!['all', 'upcoming', 'today', 'past'].includes(scope)) {
    throw new PatientAppointmentError(400, 'Use all, upcoming, today or past for scope.');
  }
  if (query.status !== undefined && ![...statuses, 'Unknown'].includes(query.status)) {
    throw new PatientAppointmentError(400, 'Unsupported appointment status.');
  }
  if (query.search !== undefined && (query.search.length > MAX_SEARCH || /[\x00-\x1f\x7f]/.test(query.search))) {
    throw new PatientAppointmentError(400, 'Search must be at most 80 printable characters.');
  }
  const from = query.from === undefined ? null : utcDay(query.from, 'from');
  const to = query.to === undefined ? null : utcDay(query.to, 'to');
  if (from && to && from > to) throw new PatientAppointmentError(400, 'from must be on or before to.');
  return { page, limit, scope, status: query.status ?? null, search: query.search?.trim() ?? '', from, to };
}

function literalRegex(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function appointmentMatch(patientId, filters, now) {
  const { today, tomorrow, futureStart } = utcAppointmentWindow(now);
  const activeFuture = { status: { $in: ['Pending', 'Confirmed'] }, ...futureStart };
  const and = [{ patient: patientId }];
  if (filters.scope === 'upcoming') and.push(activeFuture);
  if (filters.scope === 'past') and.push({ $nor: [activeFuture] });
  if (filters.scope === 'today') and.push({ appointmentDate: { $gte: today, $lt: tomorrow } });
  if (filters.status) and.push(filters.status === 'Unknown'
    ? { status: { $nin: statuses } } : { status: filters.status });
  if (filters.from || filters.to) and.push({ appointmentDate: {
    ...(filters.from ? { $gte: filters.from } : {}),
    ...(filters.to ? { $lt: new Date(filters.to.getTime() + DAY_MS) } : {}),
  } });
  return { $and: and };
}

async function patientAppointments(userId, filters, session, now = new Date()) {
  const patient = await Patient.findOne({ userId }).select('_id isArchived')
    .session(session).maxTimeMS(5000).lean();
  if (!patient) throw new PatientAppointmentError(404, 'Patient profile not found.');
  if (patient.isArchived === true) throw new PatientAppointmentError(403, 'Patient profile is archived.');
  const direction = filters.scope === 'upcoming' || filters.scope === 'today' ? 1 : -1;
  const pipeline = [
    { $match: appointmentMatch(patient._id, filters, now) },
    ...(filters.search ? [
      { $lookup: { from: Doctor.collection.name, localField: 'doctor', foreignField: '_id',
        pipeline: [{ $project: { name: 1, specialization: 1 } }], as: 'searchDoctor' } },
      { $match: { $or: [
        { 'searchDoctor.name': { $regex: literalRegex(filters.search), $options: 'i' } },
        { 'searchDoctor.specialization': { $regex: literalRegex(filters.search), $options: 'i' } },
      ] } },
    ] : []),
    { $facet: {
      count: [{ $count: 'total' }],
      data: [
        { $sort: { appointmentDate: direction, startTime: direction, _id: direction } },
        { $skip: (filters.page - 1) * filters.limit }, { $limit: filters.limit },
        { $project: { _id: 1, doctor: 1, department: 1, appointmentDate: 1,
          startTime: 1, endTime: 1, type: 1, status: 1, reason: 1 } },
        { $lookup: { from: Doctor.collection.name, localField: 'doctor', foreignField: '_id',
          pipeline: [{ $project: { _id: 1, name: 1, specialization: 1 } }], as: 'doctorRecord' } },
        { $lookup: { from: Department.collection.name, localField: 'department', foreignField: '_id',
          pipeline: [{ $project: { _id: 1, name: 1 } }], as: 'departmentRecord' } },
        { $set: { doctor: { $arrayElemAt: ['$doctorRecord', 0] },
          department: { $arrayElemAt: ['$departmentRecord', 0] } } },
      ],
    } },
  ];
  const [result] = await Appointment.aggregate(pipeline).session(session).option({ maxTimeMS: 5000 });
  const total = count(result?.count?.[0]?.total ?? 0);
  return {
    filters: { scope: filters.scope, status: filters.status, search: filters.search,
      from: filters.from?.toISOString().slice(0, 10) ?? null,
      to: filters.to?.toISOString().slice(0, 10) ?? null, timezone: 'UTC' },
    data: (result?.data ?? []).map(patientAppointment),
    pagination: { page: filters.page, limit: filters.limit, total, totalPages: Math.ceil(total / filters.limit) },
  };
}

async function patientAppointmentDetail(userId, appointmentId, session) {
  const patient = await Patient.findOne({ userId }).select('_id isArchived')
    .session(session).maxTimeMS(5000).lean();
  if (!patient) throw new PatientAppointmentError(404, 'Patient profile not found.');
  if (patient.isArchived === true) throw new PatientAppointmentError(403, 'Patient profile is archived.');
  const row = await Appointment.findOne({ _id: new mongoose.Types.ObjectId(appointmentId), patient: patient._id })
    .select('_id doctor department appointmentDate startTime endTime type status reason')
    .session(session).maxTimeMS(5000).lean();
  if (!row) throw new PatientAppointmentError(404, 'Appointment not found.');
  const doctor = row.doctor ? await Doctor.findById(row.doctor).select('_id name specialization')
    .session(session).maxTimeMS(5000).lean() : null;
  const department = row.department ? await Department.findById(row.department).select('_id name')
    .session(session).maxTimeMS(5000).lean() : null;
  return patientAppointment({ ...row, doctor, department });
}

module.exports = { PatientAppointmentError, readPatientAppointmentFilters, patientAppointments, patientAppointmentDetail };
