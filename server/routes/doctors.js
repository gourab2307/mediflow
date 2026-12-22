
const express = require('express');
const mongoose = require('mongoose');
const { recordMutation } = require('../activity/recordMutation');
const User = require('../models/User');
const Doctor = require('../models/Doctor');
const Department = require('../models/Department');
const { protect, authorize } = require('../middleware/authMiddleware');
const { resolveActivePatient } = require('../middleware/patientAuthorization');
const { snapshotOptions } = require('../analytics/common');
const { AvailableSlotsError, validateSlotDate, availableSlots } = require('../doctor/availableSlots');
const { normalizeIndianMobile } = require('../validation/indianMobile');
const { validNewPassword } = require('../validation/password');
const { sendClassifiedError } = require('../middleware/operationalErrors');

const router = express.Router();

// Create a doctor account and professional profile
router.post('/', protect, authorize('admin'), async (req, res) => {
  let session;

  try {
    const {
      name,
      email,
      password,
      specialization,
      qualification,
      experience,
      phone,
      department,
      consultationFee,
      bio,
      profileImage,
    } = req.body;

    if (
      !name?.trim() ||
      !email?.trim() ||
      !specialization?.trim() ||
      !qualification?.trim() ||
      experience === undefined ||
      !phone?.trim() ||
      consultationFee === undefined
    ) {
      return res.status(400).json({
        success: false,
        message: 'Please provide all required doctor details.',
      });
    }
    const normalizedPhone = normalizeIndianMobile(phone);
    if (!normalizedPhone) return res.status(400).json({ success: false, message: 'Enter a valid 10-digit Indian mobile number.' });

    if (!validNewPassword(password)) {
      return res.status(400).json({
        success: false,
        message: 'Password must have at least 8 characters and at most 72 UTF-8 bytes.',
      });
    }

    if (
      !Number.isFinite(Number(experience)) ||
      Number(experience) < 0 ||
      !Number.isFinite(Number(consultationFee)) ||
      Number(consultationFee) < 0
    ) {
      return res.status(400).json({
        success: false,
        message: 'Experience and consultation fee must be valid non-negative numbers.',
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

    if (await User.exists({ email: normalizedEmail })) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email already exists.',
      });
    }

    if (department) {
      if (!mongoose.isValidObjectId(department)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid department ID.',
        });
      }

      const departmentExists = await Department.exists({
        _id: department,
        isActive: true,
      });

      if (!departmentExists) {
        return res.status(400).json({
          success: false,
          message: 'Selected department does not exist or is inactive.',
        });
      }
    }

    const bcrypt = require('bcryptjs');
    const hashedPassword = await bcrypt.hash(password, 12);

    let createdDoctor;

    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      const [user] = await User.create(
        [
          {
            name: name.trim(),
            email: normalizedEmail,
            password: hashedPassword,
            role: 'doctor',
          },
        ],
        { session }
      );

      const [doctor] = await Doctor.create(
        [
          {
            userId: user._id,
            name: name.trim(),
            specialization: specialization.trim(),
            qualification: qualification.trim(),
            experience: Number(experience),
            phone: normalizedPhone,
            department: department || null,
            consultationFee: Number(consultationFee),
            bio: bio || '',
            profileImage: profileImage || '',
          },
        ],
        { session }
      );

      createdDoctor = doctor;
      await recordMutation(req.user, 'Clinical', 'DoctorCreate', 'Doctor', doctor._id, session);
    });

    const doctor = await Doctor.findById(createdDoctor._id)
      .populate('department', 'name')
      .populate('userId', 'name email role');

    return res.status(201).json({
      success: true,
      message: 'Doctor account and profile created successfully.',
      data: doctor,
    });
  } catch (error) {
    return sendClassifiedError(req, res, error, 'doctor_create_failed', {
      fallback: 'Unable to create doctor.', duplicateMessage: 'An account with this email already exists.',
    });
  } finally {
    if (session) await session.endSession();
  }
});


function listNumber(value, fallback, maximum) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) ||
      !Number.isSafeInteger(Number(value)) || Number(value) > maximum) return null;
  return Number(value);
}

function doctorListOptions(query, selector = false) {
  const allowed = selector ? ['page', 'limit', 'search']
    : ['page', 'limit', 'search', 'status', 'departmentId', 'sort', 'direction'];
  if (Object.keys(query).some((key) => !allowed.includes(key)) ||
      Object.values(query).some((value) => typeof value !== 'string')) return null;
  const page = listNumber(query.page, 1, 10000);
  const limit = listNumber(query.limit, selector ? 20 : 10, 100);
  const search = query.search ?? '';
  if (!page || !limit || (page - 1) * limit > 100000 || search.length > 80 ||
      Array.from(search).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) return null;
  if (!selector && (!['all', 'active', 'inactive'].includes(query.status ?? 'all') ||
      (query.departmentId && !mongoose.isObjectIdOrHexString(query.departmentId)) ||
      !['createdAt', 'name', 'experience', 'consultationFee'].includes(query.sort ?? 'createdAt') ||
      !['asc', 'desc'].includes(query.direction ?? 'desc'))) return null;
  return { page, limit, search: search.trim(), status: query.status ?? 'all',
    departmentId: query.departmentId, sort: query.sort ?? 'createdAt', direction: query.direction ?? 'desc' };
}

const literalSearch = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

router.get('/selector', protect, authorize('admin'), async (req, res) => {
  const options = doctorListOptions(req.query, true);
  if (!options) return res.status(400).json({ success: false, message: 'Invalid doctor selector query.' });
  try {
    const filter = { isActive: true };
    if (options.search) filter.$or = ['name', 'specialization'].map((field) =>
      ({ [field]: { $regex: literalSearch(options.search), $options: 'i' } }));
    const [doctors, total] = await Promise.all([
      Doctor.find(filter).select('_id name specialization').sort({ name: 1, _id: 1 })
        .skip((options.page - 1) * options.limit).limit(options.limit).lean(),
      Doctor.countDocuments(filter),
    ]);
    return res.json({ success: true, count: doctors.length, data: doctors,
      pagination: { page: options.page, limit: options.limit, total, totalPages: Math.ceil(total / options.limit) } });
  } catch {
    return res.status(500).json({ success: false, message: 'Unable to load doctor choices.' });
  }
});

// Get bounded admin doctor pages.
router.get('/', protect, authorize('admin'), async (req, res) => {
  const options = doctorListOptions(req.query);
  if (!options) return res.status(400).json({ success: false, message: 'Invalid doctor list filters or pagination.' });
  try {
    const filter = {};
    if (options.status !== 'all') filter.isActive = options.status === 'active' ? { $ne: false } : false;
    if (options.departmentId) filter.department = options.departmentId;
    const direction = options.direction === 'asc' ? 1 : -1;
    const ordering = { [options.sort]: direction, _id: direction };
    const offset = (options.page - 1) * options.limit;
    const pageRead = options.search ? (async () => {
      const expression = { $regex: literalSearch(options.search), $options: 'i' };
      const [result] = await Doctor.aggregate([
        { $match: filter },
        { $lookup: { from: User.collection.name, localField: 'userId', foreignField: '_id', as: 'account',
          pipeline: [{ $project: { name: 1, email: 1, role: 1 } }] } },
        { $lookup: { from: Department.collection.name, localField: 'department', foreignField: '_id', as: 'departmentRecord',
          pipeline: [{ $project: { name: 1 } }] } },
        { $match: { $or: ['name', 'specialization', 'qualification', 'phone', 'account.email', 'departmentRecord.name']
          .map((field) => ({ [field]: expression })) } },
        { $facet: {
          count: [{ $count: 'total' }],
          data: [{ $sort: ordering }, { $skip: offset }, { $limit: options.limit },
            { $project: { name: 1, specialization: 1, qualification: 1, experience: 1, phone: 1,
              consultationFee: 1, availabilityStatus: 1, isActive: 1, bio: 1, profileImage: 1,
              createdAt: 1, updatedAt: 1,
              userId: { $arrayElemAt: ['$account', 0] }, department: { $arrayElemAt: ['$departmentRecord', 0] } } }],
        } },
      ]).option({ maxTimeMS: 5000 });
      return { doctors: result?.data ?? [], total: result?.count?.[0]?.total ?? 0 };
    })() : (async () => {
      const [doctors, total] = await Promise.all([
        Doctor.find(filter)
          .select('_id userId name specialization qualification experience phone department consultationFee availabilityStatus isActive bio profileImage createdAt updatedAt')
          .sort(ordering).skip(offset).limit(options.limit)
          .populate('userId', 'name email role').populate('department', 'name').lean(),
        Doctor.countDocuments(filter),
      ]);
      return { doctors, total };
    })();
    const [{ doctors, total }, active, inactive] = await Promise.all([
      pageRead,
      Doctor.countDocuments({ isActive: { $ne: false } }),
      Doctor.countDocuments({ isActive: false }),
    ]);

    res.status(200).json({
      success: true,
      count: doctors.length,
      data: doctors,
      pagination: { page: options.page, limit: options.limit, total, totalPages: Math.ceil(total / options.limit) },
      summary: { total: active + inactive, active, inactive },
    });
  } catch {
    res.status(500).json({
      success: false,
      message: 'Unable to load doctors.',
    });
  }
});

router.get('/:id/available-slots', (req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); },
  protect, authorize('admin', 'patient'),
  (req, res, next) => req.user.role === 'patient' ? resolveActivePatient(req, res, next) : next(), async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid doctor ID.' });
  if (Object.keys(req.query).length !== 1 || typeof req.query.date !== 'string') {
    return res.status(400).json({ success: false, message: 'Provide one UTC date in YYYY-MM-DD format.' });
  }
  try {
    const now = new Date();
    const date = validateSlotDate(req.query.date, now);
    const data = await mongoose.connection.transaction((session) =>
      availableSlots(new mongoose.Types.ObjectId(req.params.id), date, session, now), snapshotOptions);
    return res.status(200).json({ success: true, ...data });
  } catch (error) {
    if (error instanceof AvailableSlotsError) return res.status(error.status).json({ success: false, message: error.message });
    if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') return res.status(503).json({ success: false, message: 'Slot query timed out. Retry later.' });
    return res.status(500).json({ success: false, message: 'Unable to retrieve available slots.' });
  }
});

// Get a single doctor by ID
router.get('/:id', protect, authorize('admin', 'doctor'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid doctor ID.',
      });
    }

    const doctor = await Doctor.findById(req.params.id)
      .populate('userId', 'name email role')
      .populate('department', 'name');

    if (!doctor) {
      return res.status(404).json({
        success: false,
        message: 'Doctor not found.',
      });
    }

    // Doctors can only access their own profile
    if (
      req.user.role === 'doctor' &&
      doctor.userId._id.toString() !== req.user._id.toString()
    ) {
      return res.status(403).json({
        success: false,
        message: 'You can only access your own doctor profile.',
      });
    }

    res.status(200).json({
      success: true,
      data: doctor,
    });
  } catch (error) {
    return sendClassifiedError(req, res, error, 'doctor_read_failed', { fallback: 'Unable to load doctor.' });
  }
});

// Update doctor professional details
router.put('/:id', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid doctor ID.',
      });
    }

    const allowedFields = [
      'name',
      'specialization',
      'qualification',
      'experience',
      'phone',
      'department',
      'consultationFee',
      'availabilityStatus',
      'bio',
      'profileImage',
    ];

    const updates = {};

    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        updates[field] = req.body[field];
      }
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No valid fields provided for update.',
      });
    }
    if (updates.phone !== undefined) {
      const mobile = normalizeIndianMobile(updates.phone);
      if (!mobile) return res.status(400).json({ success: false, message: 'Enter a valid 10-digit Indian mobile number.' });
      updates.phone = mobile;
    }

    if (updates.department) {
      if (!mongoose.isValidObjectId(updates.department)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid department ID.',
        });
      }

      const departmentExists = await Department.exists({
        _id: updates.department,
        isActive: true,
      });

      if (!departmentExists) {
        return res.status(400).json({
          success: false,
          message: 'Selected department does not exist or is inactive.',
        });
      }
    }

    const doctor = await mongoose.connection.transaction(async (session) => {
      const current = await Doctor.findById(req.params.id).session(session);
      if (current && Object.entries(updates).every(([key, value]) =>
        key === 'department' ? String(current.department ?? '') === String(value ?? '') : current[key] === value)) return current;
      const updated = await Doctor.findByIdAndUpdate(
        req.params.id, updates, { new: true, runValidators: true, session }
      );
      if (updated && updates.name) await User.findByIdAndUpdate(updated.userId, { name: updates.name }, { session });
      if (updated) await recordMutation(req.user, 'Clinical', 'DoctorUpdate', 'Doctor', updated._id, session);
      return updated;
    });
    await doctor?.populate('userId', 'name email role');
    await doctor?.populate('department', 'name');

    if (!doctor) {
      return res.status(404).json({
        success: false,
        message: 'Doctor not found.',
      });
    }

    res.status(200).json({
      success: true,
      message: 'Doctor updated successfully.',
      data: doctor,
    });
  } catch (error) {
    return sendClassifiedError(req, res, error, 'doctor_update_failed', { fallback: 'Unable to update doctor.' });
  }
});

// Soft-delete (deactivate) a doctor
router.delete('/:id', protect, authorize('admin'), async (req, res) => {
  const session = await mongoose.startSession();

  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid doctor ID.',
      });
    }

    let deactivatedDoctor;

    await session.withTransaction(async () => {
      const doctor = await Doctor.findById(req.params.id).session(session);

      if (!doctor) {
        const error = new Error('Doctor not found.');
        error.statusCode = 404;
        throw error;
      }

      if (!doctor.isActive) {
        const error = new Error('Doctor is already deactivated.');
        error.statusCode = 400;
        throw error;
      }

      doctor.isActive = false;
      doctor.availabilityStatus = 'Unavailable';

      await doctor.save({ session });

      const user = await User.findByIdAndUpdate(
        doctor.userId,
        { isActive: false },
        { new: true, session }
      );

      if (!user) {
        throw new Error('Linked user account not found.');
      }

      // Remove the doctor as department head, if applicable
      await Department.updateMany(
        { headOfDepartment: doctor._id },
        { $set: { headOfDepartment: null } },
        { session }
      );

      deactivatedDoctor = doctor;
      await recordMutation(req.user, 'Clinical', 'DoctorDeactivate', 'Doctor', doctor._id, session);
    });

    return res.status(200).json({
      success: true,
      message: 'Doctor deactivated successfully.',
      data: {
        doctorId: deactivatedDoctor._id,
        isActive: deactivatedDoctor.isActive,
        availabilityStatus: deactivatedDoctor.availabilityStatus,
      },
    });
  } catch (error) {
    return sendClassifiedError(req, res, error, 'doctor_deactivate_failed', {
      fallback: 'Unable to deactivate doctor.',
      known: { 'Doctor not found.': 404, 'Doctor is already deactivated.': 400 },
    });
  } finally {
    await session.endSession();
  }
});
// Reactivate a doctor account
router.patch('/:id/reactivate', protect, authorize('admin'), async (req, res) => {
  const session = await mongoose.startSession();

  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid doctor ID.',
      });
    }

    let reactivatedDoctor;

    await session.withTransaction(async () => {
      const doctor = await Doctor.findById(req.params.id).session(session);

      if (!doctor) {
        const error = new Error('Doctor not found.');
        error.statusCode = 404;
        throw error;
      }

      if (doctor.isActive !== false) {
        const error = new Error('Doctor is already active.');
        error.statusCode = 400;
        throw error;
      }

      const user = await User.findById(doctor.userId).session(session);

      if (!user) {
        throw new Error('Linked user account not found.');
      }

      doctor.isActive = true;
      doctor.availabilityStatus = 'Unavailable';

      user.isActive = true;

      await doctor.save({ session });
      await user.save({ session });

      reactivatedDoctor = doctor;
      await recordMutation(req.user, 'Clinical', 'DoctorReactivate', 'Doctor', doctor._id, session);
    });

    return res.status(200).json({
      success: true,
      message: 'Doctor reactivated successfully.',
      data: {
        doctorId: reactivatedDoctor._id,
        isActive: reactivatedDoctor.isActive,
        availabilityStatus: reactivatedDoctor.availabilityStatus,
      },
    });
  } catch (error) {
    return sendClassifiedError(req, res, error, 'doctor_reactivate_failed', {
      fallback: 'Unable to reactivate doctor.',
      known: { 'Doctor not found.': 404, 'Doctor is already active.': 400 },
    });
  } finally {
    await session.endSession();
  }
});

module.exports = router;
