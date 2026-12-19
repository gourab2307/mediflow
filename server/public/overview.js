const Doctor = require('../models/Doctor');
const Department = require('../models/Department');
const HospitalSettings = require('../models/HospitalSettings');
const { hospitalIssuer } = require('../settings/hospitalIssuer');

async function publicOverview(session) {
  const settings = await HospitalSettings.findById(HospitalSettings.singletonId)
    .select('name address phone email').session(session).maxTimeMS(5000).lean();
  const hospital = hospitalIssuer(settings);
  const activeDepartments = await Department.countDocuments({ isActive: true })
    .session(session).maxTimeMS(5000);
  const [doctorCounts] = await Doctor.aggregate([
    { $match: { isActive: true, department: { $type: 'objectId' } } },
    { $lookup: { from: Department.collection.name, localField: 'department', foreignField: '_id',
      pipeline: [{ $match: { isActive: true } }, { $project: { _id: 1 } }], as: 'activeDepartment' } },
    { $match: { 'activeDepartment.0': { $exists: true } } },
    { $group: { _id: null, activeDoctors: { $sum: 1 }, availableDoctors: {
      $sum: { $cond: [{ $eq: ['$availabilityStatus', 'Available'] }, 1, 0] },
    } } },
  ]).session(session).option({ maxTimeMS: 5000 });
  const counts = { activeDepartments, activeDoctors: doctorCounts?.activeDoctors ?? 0,
    availableDoctors: doctorCounts?.availableDoctors ?? 0 };
  if (Object.values(counts).some((value) => !Number.isSafeInteger(value) || value < 0)) {
    throw new Error('Public directory count exceeds the supported range.');
  }
  return { hospital, counts };
}

module.exports = { publicOverview };
