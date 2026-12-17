const mongoose = require('mongoose');
const Doctor = require('../models/Doctor');
const Appointment = require('../models/Appointment');
const Patient = require('../models/Patient');
const Department = require('../models/Department');
const { statuses } = require('../analytics/aggregation');
const Consultation = require('../models/Consultation');
const { clinicalFields, clinicalSource } = require('./clinicalHistory');

const DAY_MS = 86_400_000;
const LIMIT_MAX = 100;
const PAGE_MAX = 10000;
const SEARCH_MAX = 80;
const LIST_FIELDS = { _id: 1, patient: 1, department: 1, appointmentDate: 1,
  startTime: 1, endTime: 1, type: 1, status: 1 };

class DoctorAppointmentError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function integer(value, fallback, max, label) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) throw new DoctorAppointmentError(400, `Invalid ${label}.`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed > max) throw new DoctorAppointmentError(400, `Invalid ${label}.`);
  return parsed;
}

function utcDay(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new DoctorAppointmentError(400, `${label} must be a UTC date in YYYY-MM-DD format.`);
  const date = new Date(value + 'T00:00:00.000Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new DoctorAppointmentError(400, `${label} must be a real UTC calendar date.`);
  }
  return date;
}

function readAppointmentFilters(query) {
  if (!query || typeof query !== 'object' || Array.isArray(query) ||
    Object.keys(query).some((key) => !['page', 'limit', 'scope', 'status', 'from', 'to', 'search'].includes(key)) ||
    Object.values(query).some((value) => typeof value !== 'string')) {
    throw new DoctorAppointmentError(400, 'Unsupported doctor appointment query parameters.');
  }
  const page = integer(query.page, 1, PAGE_MAX, 'page');
  const limit = integer(query.limit, 10, LIMIT_MAX, 'limit');
  const scope = query.scope ?? 'upcoming';
  if (!['today', 'upcoming', 'past', 'all'].includes(scope)) throw new DoctorAppointmentError(400, 'Use today, upcoming, past or all for scope.');
  if (query.status !== undefined && ![...statuses, 'Unknown'].includes(query.status)) {
    throw new DoctorAppointmentError(400, 'Unsupported appointment status.');
  }
  const from = query.from === undefined ? null : utcDay(query.from, 'from');
  const to = query.to === undefined ? null : utcDay(query.to, 'to');
  if (from && to && from > to) throw new DoctorAppointmentError(400, 'from must be on or before to.');
  if (query.search !== undefined && (query.search.length > SEARCH_MAX || /[\x00-\x1f\x7f]/.test(query.search))) {
    throw new DoctorAppointmentError(400, 'Search must be at most 80 printable characters.');
  }
  return { page, limit, scope, status: query.status ?? null, from, to,
    search: query.search?.trim() ?? '' };
}

async function activeDoctor(userId, session) {
  const doctor = await Doctor.findOne({ userId }).select('_id isActive').session(session).maxTimeMS(5000).lean();
  if (!doctor) throw new DoctorAppointmentError(404, 'Doctor profile not found.');
  if (doctor.isActive !== true) throw new DoctorAppointmentError(403, 'Doctor profile is inactive.');
  return doctor._id;
}

function appointmentMatch(doctorId, filters, now) {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const tomorrow = new Date(today.getTime() + DAY_MS);
  const time = now.toISOString().slice(11, 16);
  const and = [{ doctor: doctorId }];
  if (filters.status) and.push(filters.status === 'Unknown' ? { status: { $nin: statuses } } : { status: filters.status });
  if (filters.scope === 'today') and.push({ appointmentDate: { $gte: today, $lt: tomorrow } });
  if (filters.scope === 'upcoming') and.push({ $or: [
    { appointmentDate: { $gte: tomorrow } },
    { appointmentDate: { $gte: today, $lt: tomorrow }, startTime: { $gte: time } },
  ] });
  if (filters.scope === 'past') and.push({ $or: [
    { appointmentDate: { $lt: today } },
    { appointmentDate: { $gte: today, $lt: tomorrow }, startTime: { $lt: time } },
  ] });
  if (filters.from || filters.to) and.push({ appointmentDate: {
    ...(filters.from ? { $gte: filters.from } : {}),
    ...(filters.to ? { $lt: new Date(filters.to.getTime() + DAY_MS) } : {}),
  } });
  return { $and: and };
}

function listPipeline(match, filters) {
  const search = filters.search ? [{ $lookup: { from: Patient.collection.name, localField: 'patient', foreignField: '_id',
    pipeline: [{ $project: { name: 1 } }], as: 'searchPatient' } },
  { $match: { 'searchPatient.name': { $regex: filters.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } } }] : [];
  const direction = filters.scope === 'past' || filters.scope === 'all' ? -1 : 1;
  return [
    { $match: match }, ...search,
    { $facet: {
      count: [{ $count: 'total' }],
      data: [
        { $sort: { appointmentDate: direction, startTime: direction, _id: direction } },
        { $skip: (filters.page - 1) * filters.limit }, { $limit: filters.limit },
        { $project: LIST_FIELDS },
        { $lookup: { from: Patient.collection.name, localField: 'patient', foreignField: '_id',
          pipeline: [{ $project: { name: 1 } }], as: 'patientRecord' } },
        { $lookup: { from: Department.collection.name, localField: 'department', foreignField: '_id',
          pipeline: [{ $project: { name: 1 } }], as: 'departmentRecord' } },
        { $project: { _id: 1, appointmentDate: 1, startTime: 1, endTime: 1, type: 1, status: 1,
          patientId: '$patient', patientName: { $ifNull: [{ $arrayElemAt: ['$patientRecord.name', 0] }, 'Unknown patient'] },
          departmentId: '$department', departmentName: { $ifNull: [{ $arrayElemAt: ['$departmentRecord.name', 0] }, 'Unknown department'] } } },
      ],
    } },
  ];
}

async function doctorAppointments(userId, filters, session, now = new Date()) {
  const doctorId = await activeDoctor(userId, session);
  const [result] = await Appointment.aggregate(listPipeline(appointmentMatch(doctorId, filters, now), filters))
    .session(session).option({ maxTimeMS: 5000 });
  const total = result?.count?.[0]?.total ?? 0;
  if (!Number.isSafeInteger(total) || total < 0) throw new DoctorAppointmentError(500, 'Appointment count exceeds the supported range.');
  return {
    filters: { scope: filters.scope, status: filters.status, from: filters.from?.toISOString().slice(0, 10) ?? null,
      to: filters.to?.toISOString().slice(0, 10) ?? null, search: filters.search, timezone: 'UTC' },
    data: (result?.data ?? []).map((row) => ({ id: row._id, appointmentDate: row.appointmentDate,
      startTime: row.startTime, endTime: row.endTime, type: row.type, status: row.status,
      patient: { id: row.patientId, name: row.patientName },
      department: { id: row.departmentId, name: row.departmentName } })),
    pagination: { page: filters.page, limit: filters.limit, total, totalPages: Math.ceil(total / filters.limit) },
  };
}

async function doctorAppointmentDetail(userId, appointmentId, session) {
  const doctorId = await activeDoctor(userId, session);
  const row = await Appointment.findOne({ _id: appointmentId, doctor: doctorId })
    .select('_id patient doctor department appointmentDate startTime endTime type reason status consultationNotes cancellationReason createdAt updatedAt')
    .session(session).maxTimeMS(5000).lean();
  if (!row) throw new DoctorAppointmentError(404, 'Appointment not found.');
  const patient = row.patient ? await Patient.findById(row.patient).select('_id name age gender').session(session).maxTimeMS(5000).lean() : null;
  const department = row.department ? await Department.findById(row.department).select('_id name').session(session).maxTimeMS(5000).lean() : null;
  const structuredConsultation = row.status === 'Completed' ? await Consultation.findOne({
    appointment: row._id, doctor: doctorId, patient: row.patient, status: 'Finalized',
  }).select(clinicalFields).session(session).maxTimeMS(5000).lean() : null;
  return { id: row._id, appointmentDate: row.appointmentDate, startTime: row.startTime, endTime: row.endTime,
    type: row.type, reason: row.reason, status: row.status, consultationNotes: row.consultationNotes ?? '',
    cancellationReason: row.cancellationReason ?? '', createdAt: row.createdAt, updatedAt: row.updatedAt,
    consultationSource: clinicalSource(row.status, structuredConsultation), structuredConsultation,
    patient: patient ? { id: patient._id, name: patient.name, age: patient.age, gender: patient.gender } : null,
    department: department ? { id: department._id, name: department.name } : null };
}

module.exports = { DoctorAppointmentError, readAppointmentFilters, doctorAppointments, doctorAppointmentDetail, activeDoctor };
