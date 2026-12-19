const mongoose = require('mongoose');
const Patient = require('../models/Patient');
const MedicalRecordRelease = require('../models/MedicalRecordRelease');
const Appointment = require('../models/Appointment');
const Doctor = require('../models/Doctor');
const Department = require('../models/Department');
const { count } = require('../analytics/aggregation');
const { DAY_MS } = require('./appointmentTime');

class PatientMedicalRecordError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function positiveInteger(value, fallback, maximum, label) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    throw new PatientMedicalRecordError(400, `Invalid ${label}.`);
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number > maximum) throw new PatientMedicalRecordError(400, `Invalid ${label}.`);
  return number;
}

function utcDay(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new PatientMedicalRecordError(400, `${label} must be a UTC date in YYYY-MM-DD format.`);
  }
  const date = new Date(value + 'T00:00:00.000Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new PatientMedicalRecordError(400, `${label} must be a real UTC calendar date.`);
  }
  return date;
}

function readMedicalRecordFilters(query) {
  if (!query || typeof query !== 'object' || Array.isArray(query) ||
    Object.keys(query).some((key) => !['page', 'limit', 'search', 'departmentId', 'from', 'to'].includes(key)) ||
    Object.values(query).some((value) => typeof value !== 'string')) {
    throw new PatientMedicalRecordError(400, 'Unsupported medical record query parameters.');
  }
  const page = positiveInteger(query.page, 1, 10000, 'page');
  const limit = positiveInteger(query.limit, 10, 100, 'limit');
  if (query.search !== undefined && (query.search.length > 80 || /[\x00-\x1f\x7f]/.test(query.search))) {
    throw new PatientMedicalRecordError(400, 'Search must be at most 80 printable characters.');
  }
  if (query.departmentId !== undefined && !mongoose.isObjectIdOrHexString(query.departmentId)) {
    throw new PatientMedicalRecordError(400, 'Invalid department ID.');
  }
  const from = query.from === undefined ? null : utcDay(query.from, 'from');
  const to = query.to === undefined ? null : utcDay(query.to, 'to');
  if (from && to && from > to) throw new PatientMedicalRecordError(400, 'from must be on or before to.');
  return { page, limit, search: query.search?.trim() ?? '',
    departmentId: query.departmentId ?? null, from, to };
}

function literalRegex(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

async function patientId(userId, session) {
  const patient = await Patient.findOne({ userId }).select('_id isArchived')
    .session(session).maxTimeMS(5000).lean();
  if (!patient) throw new PatientMedicalRecordError(404, 'Patient profile not found.');
  if (patient.isArchived) throw new PatientMedicalRecordError(403, 'Patient profile is archived.');
  return patient._id;
}

function joins() {
  return [
    { $lookup: { from: Appointment.collection.name, localField: 'appointment', foreignField: '_id',
      pipeline: [{ $project: { _id: 1, appointmentDate: 1 } }], as: 'appointmentRecord' } },
    { $unwind: '$appointmentRecord' },
    { $lookup: { from: Doctor.collection.name, localField: 'doctor', foreignField: '_id',
      pipeline: [{ $project: { _id: 1, name: 1, specialization: 1 } }], as: 'doctorRecord' } },
    { $unwind: { path: '$doctorRecord', preserveNullAndEmptyArrays: true } },
    { $lookup: { from: Department.collection.name, localField: 'department', foreignField: '_id',
      pipeline: [{ $project: { _id: 1, name: 1 } }], as: 'departmentRecord' } },
    { $unwind: { path: '$departmentRecord', preserveNullAndEmptyArrays: true } },
  ];
}

function safeRecord(row) {
  const snapshot = row.snapshot ?? {};
  return {
    id: row._id, appointmentId: row.appointment,
    doctor: row.doctorRecord ? { id: row.doctorRecord._id, name: row.doctorRecord.name,
      specialization: row.doctorRecord.specialization } : null,
    department: row.departmentRecord ? { id: row.departmentRecord._id,
      name: row.departmentRecord.name } : null,
    consultationDate: row.appointmentRecord.appointmentDate,
    releasedAt: row.releasedAt,
    diagnosis: snapshot.diagnosis,
    treatmentRecommendations: snapshot.treatmentRecommendations ?? '',
    prescriptions: (snapshot.prescriptions ?? []).map((item) => ({
      medicineName: item.medicineName, dosage: item.dosage, frequency: item.frequency,
      duration: item.duration, route: item.route ?? '', instructions: item.instructions ?? '',
    })),
    followUpDate: snapshot.followUpDate ?? null,
  };
}

function safePrescription(row) {
  const { id, appointmentId, doctor, department, consultationDate, releasedAt,
    prescriptions, followUpDate } = safeRecord(row);
  return { id, appointmentId, doctor, department, consultationDate, releasedAt,
    prescriptions, followUpDate };
}

async function patientMedicalRecords(userId, filters, session, prescriptionsOnly = false) {
  const owner = await patientId(userId, session);
  const match = { patient: owner };
  if (prescriptionsOnly) match['snapshot.prescriptions.0'] = { $exists: true };
  if (filters.departmentId) match.department = new mongoose.Types.ObjectId(filters.departmentId);
  const pipeline = [{ $match: match }, ...joins()];
  if (filters.from || filters.to) pipeline.push({ $match: { 'appointmentRecord.appointmentDate': {
    ...(filters.from ? { $gte: filters.from } : {}),
    ...(filters.to ? { $lt: new Date(filters.to.getTime() + DAY_MS) } : {}),
  } } });
  if (filters.search) pipeline.push({ $match: { $or: [
    { 'doctorRecord.name': { $regex: literalRegex(filters.search), $options: 'i' } },
    { 'doctorRecord.specialization': { $regex: literalRegex(filters.search), $options: 'i' } },
  ] } });
  pipeline.push({ $facet: {
    count: [{ $count: 'total' }],
    data: [
      { $sort: { 'appointmentRecord.appointmentDate': -1, _id: -1 } },
      { $skip: (filters.page - 1) * filters.limit }, { $limit: filters.limit },
      { $project: { _id: 1, appointment: 1, snapshot: 1, releasedAt: 1,
        appointmentRecord: 1, doctorRecord: 1, departmentRecord: 1 } },
    ],
  } });
  const [result] = await MedicalRecordRelease.aggregate(pipeline).session(session).option({ maxTimeMS: 5000 });
  const total = count(result?.count?.[0]?.total ?? 0);
  return {
    filters: { search: filters.search, departmentId: filters.departmentId,
      from: filters.from?.toISOString().slice(0, 10) ?? null,
      to: filters.to?.toISOString().slice(0, 10) ?? null, timezone: 'UTC' },
    data: (result?.data ?? []).map(prescriptionsOnly ? safePrescription : safeRecord),
    pagination: { page: filters.page, limit: filters.limit, total,
      totalPages: Math.ceil(total / filters.limit) },
  };
}

async function patientMedicalRecordDetail(userId, recordId, session, prescriptionsOnly = false) {
  const owner = await patientId(userId, session);
  const match = { _id: new mongoose.Types.ObjectId(recordId), patient: owner };
  if (prescriptionsOnly) match['snapshot.prescriptions.0'] = { $exists: true };
  const [row] = await MedicalRecordRelease.aggregate([
    { $match: match },
    ...joins(),
    { $project: { _id: 1, appointment: 1, snapshot: 1, releasedAt: 1,
      appointmentRecord: 1, doctorRecord: 1, departmentRecord: 1 } },
  ]).session(session).option({ maxTimeMS: 5000 });
  if (!row) throw new PatientMedicalRecordError(404,
    prescriptionsOnly ? 'Prescription not found.' : 'Medical record not found.');
  return prescriptionsOnly ? safePrescription(row) : safeRecord(row);
}

module.exports = { PatientMedicalRecordError, readMedicalRecordFilters,
  patientMedicalRecords, patientMedicalRecordDetail };
