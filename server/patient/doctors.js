const mongoose = require('mongoose');
const Doctor = require('../models/Doctor');
const Department = require('../models/Department');

const MAX_PAGE = 10000;
const MAX_LIMIT = 100;
const MAX_SEARCH = 80;

class PatientDoctorError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function positiveInteger(value, fallback, maximum, label) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    throw new PatientDoctorError(400, `Invalid ${label}.`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed > maximum) throw new PatientDoctorError(400, `Invalid ${label}.`);
  return parsed;
}

function readDoctorFilters(query) {
  if (!query || typeof query !== 'object' || Array.isArray(query) ||
    Object.keys(query).some((key) => !['page', 'limit', 'search', 'departmentId', 'availabilityStatus'].includes(key)) ||
    Object.values(query).some((value) => typeof value !== 'string')) {
    throw new PatientDoctorError(400, 'Unsupported doctor directory query parameters.');
  }
  const page = positiveInteger(query.page, 1, MAX_PAGE, 'page');
  const limit = positiveInteger(query.limit, 10, MAX_LIMIT, 'limit');
  if (query.search !== undefined && (query.search.length > MAX_SEARCH || /[\x00-\x1f\x7f]/.test(query.search))) {
    throw new PatientDoctorError(400, 'Search must be at most 80 printable characters.');
  }
  const search = query.search?.trim() ?? '';
  if (query.departmentId !== undefined && !mongoose.isObjectIdOrHexString(query.departmentId)) {
    throw new PatientDoctorError(400, 'Invalid department ID.');
  }
  if (query.availabilityStatus !== undefined && !['Available', 'Unavailable'].includes(query.availabilityStatus)) {
    throw new PatientDoctorError(400, 'Invalid availability status.');
  }
  return { page, limit, search, departmentId: query.departmentId ?? null,
    availabilityStatus: query.availabilityStatus ?? null };
}

function literalRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function safeDoctor(doctor) {
  return {
    id: doctor._id, name: doctor.name, specialization: doctor.specialization,
    qualification: doctor.qualification, experience: doctor.experience,
    department: { id: doctor.departmentRecord._id, name: doctor.departmentRecord.name },
    consultationFee: doctor.consultationFee, bio: doctor.bio ?? '',
    availabilityStatus: doctor.availabilityStatus,
  };
}

async function patientDoctorDetail(id, session) {
  const [doctor] = await Doctor.aggregate([
    { $match: { _id: new mongoose.Types.ObjectId(id), isActive: true } },
    { $lookup: { from: Department.collection.name, localField: 'department', foreignField: '_id',
      pipeline: [{ $match: { isActive: true } }, { $project: { _id: 1, name: 1 } }], as: 'departmentRecord' } },
    { $unwind: '$departmentRecord' },
    { $project: { _id: 1, name: 1, specialization: 1, qualification: 1, experience: 1,
      consultationFee: 1, bio: 1, availabilityStatus: 1, departmentRecord: 1 } },
  ]).session(session).option({ maxTimeMS: 5000 });
  if (!doctor) throw new PatientDoctorError(404, 'Doctor not found.');
  return safeDoctor(doctor);
}

async function patientDepartments() {
  const departments = await Department.find({ isActive: true }).select('_id name')
    .sort({ name: 1, _id: 1 }).maxTimeMS(5000).lean();
  return departments.map((department) => ({ id: department._id, name: department.name }));
}

async function patientDoctors(filters, session) {
  const match = { isActive: true, department: { $type: 'objectId' } };
  if (filters.departmentId) match.department = new mongoose.Types.ObjectId(filters.departmentId);
  if (filters.availabilityStatus) match.availabilityStatus = filters.availabilityStatus;
  const search = filters.search ? { $or: [
    { name: { $regex: literalRegex(filters.search), $options: 'i' } },
    { specialization: { $regex: literalRegex(filters.search), $options: 'i' } },
  ] } : null;
  const [result] = await Doctor.aggregate([
    { $match: match },
    { $lookup: { from: Department.collection.name, localField: 'department', foreignField: '_id',
      pipeline: [{ $match: { isActive: true } }, { $project: { _id: 1, name: 1 } }], as: 'departmentRecord' } },
    { $unwind: '$departmentRecord' },
    ...(search ? [{ $match: search }] : []),
    { $facet: {
      count: [{ $count: 'total' }],
      data: [
        { $sort: { name: 1, _id: 1 } },
        { $skip: (filters.page - 1) * filters.limit }, { $limit: filters.limit },
        { $project: { _id: 1, name: 1, specialization: 1, qualification: 1, experience: 1,
          consultationFee: 1, bio: 1, availabilityStatus: 1, departmentRecord: 1 } },
      ],
    } },
  ]).session(session).option({ maxTimeMS: 5000, collation: { locale: 'en', strength: 2 } });
  const total = result?.count?.[0]?.total ?? 0;
  if (!Number.isSafeInteger(total) || total < 0) throw new PatientDoctorError(500, 'Doctor count exceeds the supported range.');
  return { page: filters.page, limit: filters.limit, total,
    totalPages: Math.ceil(total / filters.limit),
    data: (result?.data ?? []).map(safeDoctor) };
}

module.exports = { PatientDoctorError, readDoctorFilters, patientDoctors, patientDoctorDetail, patientDepartments };
