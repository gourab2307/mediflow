const mongoose = require('mongoose');
const directory = require('../../public/directory');
const { availableSlots, validateSlotDate } = require('../../doctor/availableSlots');

const id = (value) => String(value);
const doctor = (row) => ({
  id: id(row.id), name: row.name, specialization: row.specialization,
  department: { id: id(row.department.id), name: row.department.name },
  qualification: row.qualification, experience: row.experience,
  consultationFee: row.consultationFee, availabilityStatus: row.availabilityStatus,
  bio: row.bio,
});

function assertActive({ signal, deadline } = {}) {
  if (signal?.aborted || (deadline && Date.now() >= deadline)) throw new Error('Tool request cancelled or timed out.');
}

async function getDepartments(context) {
  assertActive(context);
  const result = await directory.departments({ page: 1, limit: 20, search: '' }, null);
  return { departments: result.data.map((row) => ({ id: id(row.id), name: row.name, description: row.description })), truncated: result.total > 20 };
}

async function findDoctors({ name, specialization, department }, context) {
  assertActive(context);
  let departmentId = null;
  if (department) {
    if (mongoose.isObjectIdOrHexString(department)) departmentId = department;
    else {
      const matches = await directory.departments({ page: 1, limit: 100, search: department }, null);
      assertActive(context);
      const exact = matches.data.find((row) => row.name.toLowerCase() === department.toLowerCase());
      departmentId = exact?.id ? id(exact.id) : null;
      if (!departmentId) return { doctors: [], total: 0 };
    }
  }
  assertActive(context);
  const search = name || specialization || '';
  const result = await directory.patientDoctors({ page: 1, limit: 100, search, departmentId, availabilityStatus: null }, null);
  const filtered = result.data.filter((row) => (!name || row.name.toLowerCase().includes(name.toLowerCase())) &&
    (!specialization || row.specialization.toLowerCase().includes(specialization.toLowerCase())));
  return { doctors: filtered.slice(0, 10).map(doctor), moreMayExist: filtered.length > 10 || result.total > 100 };
}

async function getDoctorDetails({ doctorId }, context) {
  assertActive(context);
  try { return { doctor: doctor(await directory.patientDoctorDetail(doctorId, null)) }; }
  catch (error) { if (error.status === 404) return { doctor: null }; throw error; }
}

async function getAvailableSlots({ doctorId, date }, context) {
  assertActive(context);
  const now = new Date();
  const day = validateSlotDate(date, now);
  try {
    const result = await availableSlots(new mongoose.Types.ObjectId(doctorId), day, null, now);
    return { doctorId, date: result.date, timezone: result.timezone, configured: result.configured,
      slotDurationMinutes: result.slotDurationMinutes, availableTimes: result.slots.slice(0, 100).map(({ startTime, endTime }) => ({ startTime, endTime })),
      total: result.total, truncated: result.total > 100 };
  } catch (error) {
    if (error.status === 404 || error.status === 409) return { doctorId, date, availableTimes: [], total: 0, unavailable: true };
    throw error;
  }
}
module.exports = { getDepartments, findDoctors, getDoctorDetails, getAvailableSlots };
