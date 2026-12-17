const mongoose = require('mongoose');
const Appointment = require('../models/Appointment');
const Patient = require('../models/Patient');
const Department = require('../models/Department');
const { statuses } = require('../analytics/aggregation');
const { activeDoctor, DoctorAppointmentError } = require('./appointments');
const { finalizedConsultationLookup, clinicalSource } = require('./clinicalHistory');

const DAY_MS = 86_400_000;
const MAX_PAGE = 10000;
const MAX_LIMIT = 100;
const MAX_SEARCH = 80;

function positiveInteger(value, fallback, maximum, label) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) throw new DoctorAppointmentError(400, `Invalid ${label}.`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed > maximum) throw new DoctorAppointmentError(400, `Invalid ${label}.`);
  return parsed;
}

function readPatientFilters(query, history = false) {
  const keys = history ? ['page', 'limit', 'status'] : ['page', 'limit', 'search'];
  if (!query || typeof query !== 'object' || Array.isArray(query) ||
    Object.keys(query).some((key) => !keys.includes(key)) ||
    Object.values(query).some((value) => typeof value !== 'string')) {
    throw new DoctorAppointmentError(400, 'Unsupported doctor patient query parameters.');
  }
  const page = positiveInteger(query.page, 1, MAX_PAGE, 'page');
  const limit = positiveInteger(query.limit, 10, MAX_LIMIT, 'limit');
  if (history) {
    if (query.status !== undefined && ![...statuses, 'Unknown'].includes(query.status)) {
      throw new DoctorAppointmentError(400, 'Unsupported appointment status.');
    }
    return { page, limit, status: query.status ?? null };
  }
  if (query.search !== undefined && (query.search.length > MAX_SEARCH || /[\x00-\x1f\x7f]/.test(query.search))) {
    throw new DoctorAppointmentError(400, 'Search must be at most 80 printable characters.');
  }
  return { page, limit, search: query.search?.trim() ?? '' };
}

function statisticsGroup(now) {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const tomorrow = new Date(today.getTime() + DAY_MS);
  const clock = now.toISOString().slice(11, 16);
  return { $group: {
    _id: '$patient',
    totalAppointments: { $sum: 1 },
    completedConsultations: { $sum: { $cond: [{ $eq: ['$status', 'Completed'] }, 1, 0] } },
    upcomingActiveAppointments: { $sum: { $cond: [{ $and: [
      { $in: ['$status', ['Pending', 'Confirmed']] },
      { $or: [
        { $gte: ['$appointmentDate', tomorrow] },
        { $and: [{ $gte: ['$appointmentDate', today] }, { $lt: ['$appointmentDate', tomorrow] }, { $gte: ['$startTime', clock] }] },
      ] },
    ] }, 1, 0] } },
    latestCompletedAppointmentDate: { $max: { $cond: [
      { $and: [{ $eq: ['$status', 'Completed'] }, { $eq: [{ $type: '$appointmentDate' }, 'date'] }] },
      '$appointmentDate', null,
    ] } },
  } };
}

function patientLookup() {
  return [
    { $lookup: { from: Patient.collection.name, localField: '_id', foreignField: '_id',
      pipeline: [{ $project: { name: 1, age: 1, gender: 1, isArchived: 1 } }], as: 'patient' } },
    { $unwind: '$patient' },
  ];
}

function mapPatient(row) {
  return { id: row._id, name: row.patient.name, age: row.patient.age, gender: row.patient.gender,
    isArchived: row.patient.isArchived === true, totalAppointments: row.totalAppointments,
    completedConsultations: row.completedConsultations, upcomingActiveAppointments: row.upcomingActiveAppointments,
    latestCompletedAppointmentDate: row.latestCompletedAppointmentDate ?? null };
}

async function patientRows(doctorId, patientId, filters, session, now) {
  const match = { doctor: doctorId, patient: patientId ?? { $type: 'objectId' } };
  const search = filters?.search ? [{ $match: { 'patient.name': {
    $regex: filters.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i',
  } } }] : [];
  const pipeline = [
    { $match: match }, statisticsGroup(now), ...patientLookup(), ...search,
    { $addFields: { sortName: { $toLower: '$patient.name' } } },
  ];
  if (filters) pipeline.push({ $facet: { count: [{ $count: 'total' }], data: [
    { $sort: { sortName: 1, _id: 1 } },
    { $skip: (filters.page - 1) * filters.limit }, { $limit: filters.limit },
    { $project: { sortName: 0 } },
  ] } });
  else pipeline.push({ $limit: 1 }, { $project: { sortName: 0 } });
  return Appointment.aggregate(pipeline).session(session).option({ maxTimeMS: 5000 });
}

function pagination(filters, total) {
  if (!Number.isSafeInteger(total) || total < 0) throw new DoctorAppointmentError(500, 'Patient count exceeds the supported range.');
  return { page: filters.page, limit: filters.limit, total, totalPages: Math.ceil(total / filters.limit) };
}

async function doctorPatients(userId, filters, session, now = new Date()) {
  const doctorId = await activeDoctor(userId, session);
  const [result] = await patientRows(doctorId, null, filters, session, now);
  const total = result?.count?.[0]?.total ?? 0;
  return { filters: { search: filters.search, timezone: 'UTC' },
    data: (result?.data ?? []).map(mapPatient), pagination: pagination(filters, total) };
}

async function authorizedPatient(doctorId, patientId, session, now) {
  const [row] = await patientRows(doctorId, patientId, null, session, now);
  if (!row) throw new DoctorAppointmentError(404, 'Patient not found.');
  return mapPatient(row);
}

async function doctorPatientDetail(userId, patientId, session, now = new Date()) {
  const doctorId = await activeDoctor(userId, session);
  return authorizedPatient(doctorId, patientId, session, now);
}

async function doctorPatientHistory(userId, patientId, filters, session, now = new Date()) {
  const doctorId = await activeDoctor(userId, session);
  const patient = await authorizedPatient(doctorId, patientId, session, now);
  const match = { doctor: doctorId, patient: patientId,
    ...(filters.status ? { status: filters.status === 'Unknown' ? { $nin: statuses } : filters.status } : {}) };
  const [result] = await Appointment.aggregate([
    { $match: match },
    { $facet: { count: [{ $count: 'total' }], data: [
      { $sort: { appointmentDate: -1, startTime: -1, _id: -1 } },
      { $skip: (filters.page - 1) * filters.limit }, { $limit: filters.limit },
      { $project: { _id: 1, doctor: 1, patient: 1, department: 1, appointmentDate: 1, startTime: 1, endTime: 1,
        type: 1, reason: 1, status: 1, createdAt: 1, updatedAt: 1,
        consultationNotes: { $cond: [{ $eq: ['$status', 'Completed'] }, '$consultationNotes', '$$REMOVE'] } } },
      finalizedConsultationLookup(),
      { $lookup: { from: Department.collection.name, localField: 'department', foreignField: '_id',
        pipeline: [{ $project: { name: 1 } }], as: 'departmentRecord' } },
      { $project: { _id: 1, appointmentDate: 1, startTime: 1, endTime: 1, type: 1, reason: 1,
        status: 1, consultationNotes: 1, createdAt: 1, updatedAt: 1,
        structuredConsultation: { $ifNull: [{ $arrayElemAt: ['$finalizedConsultation', 0] }, null] },
        department: { id: '$department', name: { $ifNull: [{ $arrayElemAt: ['$departmentRecord.name', 0] }, 'Unknown department'] } } } },
    ] } },
  ]).session(session).option({ maxTimeMS: 5000 });
  const total = result?.count?.[0]?.total ?? 0;
  return { patient, filters: { status: filters.status, timezone: 'UTC' },
    data: (result?.data ?? []).map(({ _id, ...row }) => ({ id: _id, ...row,
      consultationSource: clinicalSource(row.status, row.structuredConsultation) })), pagination: pagination(filters, total) };
}

module.exports = { readPatientFilters, doctorPatients, doctorPatientDetail, doctorPatientHistory };
