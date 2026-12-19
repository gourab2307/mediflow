const mongoose = require('mongoose');
const Department = require('../models/Department');
const { PatientDoctorError, readDoctorFilters, patientDoctors, patientDoctorDetail } = require('../patient/doctors');

const snapshotOptions = { readConcern: { level: 'snapshot' }, readPreference: 'primary' };

class PublicDirectoryError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function pageNumber(value, fallback, maximum, label) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) || Number(value) > maximum || !Number.isSafeInteger(Number(value))) {
    throw new PublicDirectoryError(400, `Invalid ${label}.`);
  }
  return Number(value);
}

function departmentFilters(query) {
  if (!query || typeof query !== 'object' || Array.isArray(query) ||
    Object.keys(query).some((key) => !['page', 'limit', 'search'].includes(key)) ||
    Object.values(query).some((value) => typeof value !== 'string')) {
    throw new PublicDirectoryError(400, 'Unsupported department directory query parameters.');
  }
  const page = pageNumber(query.page, 1, 10000, 'page');
  const limit = pageNumber(query.limit, 10, 100, 'limit');
  if (query.search !== undefined && (query.search.length > 80 || /[\x00-\x1f\x7f]/.test(query.search))) {
    throw new PublicDirectoryError(400, 'Search must be at most 80 printable characters.');
  }
  return { page, limit, search: query.search?.trim() ?? '' };
}

const safeDepartment = ({ _id, name, description }) => ({ id: _id, name, description: description ?? '' });
const literal = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function departments(filters, session) {
  const match = { isActive: true };
  if (filters.search) match.name = { $regex: literal(filters.search), $options: 'i' };
  const [result] = await Department.aggregate([
    { $match: match },
    { $facet: {
      count: [{ $count: 'total' }],
      data: [{ $sort: { name: 1, _id: 1 } }, { $skip: (filters.page - 1) * filters.limit },
        { $limit: filters.limit }, { $project: { _id: 1, name: 1, description: 1 } }],
    } },
  ]).collation({ locale: 'en', strength: 2 }).session(session).option({ maxTimeMS: 5000 });
  const total = result?.count?.[0]?.total ?? 0;
  if (!Number.isSafeInteger(total) || total < 0) throw new PublicDirectoryError(500, 'Department count exceeds the supported range.');
  return { page: filters.page, limit: filters.limit, total, totalPages: Math.ceil(total / filters.limit),
    data: (result?.data ?? []).map(safeDepartment) };
}

async function departmentDetail(id, session) {
  const record = await Department.findOne({ _id: id, isActive: true }).select('_id name description')
    .session(session).maxTimeMS(5000).lean();
  if (!record) throw new PublicDirectoryError(404, 'Department not found.');
  return safeDepartment(record);
}

module.exports = { PublicDirectoryError, PatientDoctorError, readDoctorFilters, patientDoctors,
  patientDoctorDetail, departmentFilters, departments, departmentDetail, snapshotOptions };
