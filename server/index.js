
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const { corsOrigins, validateBackendConfig } = require('./config/deployment');
const mongoose = require('mongoose');
const Patient = require('./models/Patient');
const User = require('./models/User');
const Appointment = require('./models/Appointment');
const PatientLifecycleEvent = require('./models/PatientLifecycleEvent');
const authRoutes = require('./routes/auth');
const departmentRoutes = require('./routes/departments');
const doctorRoutes = require('./routes/doctors');
const appointmentRoutes = require('./routes/appointments');
const billingRoutes = require('./routes/billing');
const inventoryRoutes = require('./routes/inventory');
const analyticsRoutes = require('./routes/analytics');
const activityLogRoutes = require('./routes/activityLogs');
const settingsRoutes = require('./routes/settings');
const dashboardRoutes = require('./routes/dashboard');
const doctorOverviewRoutes = require('./routes/doctor');
const patientRoutes = require('./routes/patient');
const publicRoutes = require('./routes/public');
const aiRoutes = require('./routes/ai');
const { recordMutation } = require('./activity/recordMutation');
const { normalizeIndianMobile } = require('./validation/indianMobile');
const { protect, authorize } = require('./middleware/authMiddleware');
const { trackRequest, apiNotFound, apiErrorHandler } = require('./middleware/operationalErrors');
const { createShutdown, logShutdown } = require('./lifecycle/shutdown');
const { securityHeaders, privateApiCache } = require('./middleware/securityHeaders');

const app = express();
app.disable('x-powered-by');

const allowedOrigins = corsOrigins();
app.use(trackRequest);
app.use(securityHeaders);
app.use(cors({ origin: (origin, callback) => callback(null, !origin || allowedOrigins.includes(origin)), exposedHeaders: ['X-Request-ID'] }));
app.use('/api', privateApiCache);
// Billing and inventory apply smaller JSON limits before the general parser.
app.use('/api/billing', billingRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/ai', aiRoutes);
app.use(express.json());
app.use('/api/auth', authRoutes);
app.use('/api/public', publicRoutes);
app.use('/api/departments', departmentRoutes);
app.use('/api/doctors', doctorRoutes);
app.use('/api/appointments', appointmentRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/activity-logs', activityLogRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/doctor', doctorOverviewRoutes);
app.use('/api/patient', patientRoutes);
// Test route
app.get('/', (req, res) => {
  res.send('MediFlow backend is running!');
});

// Health-check API
app.get('/api/health', (req, res) => {
  res.status(200).json({
    success: true,
    message: 'MediFlow API is healthy',
  });
});


const editablePatientFields = ['name', 'age', 'gender', 'phone'];

class PatientRequestError extends Error {
  constructor(status, message, blockerCount) {
    super(message);
    this.status = status;
    this.blockerCount = blockerCount;
  }
}

function sendPatientError(res, error) {
  if (error instanceof PatientRequestError) {
    return res.status(error.status).json({
      success: false,
      message: error.message,
      blockerCount: error.blockerCount,
    });
  }

  if (error instanceof mongoose.Error.ValidationError) {
    return res.status(400).json({
      success: false,
      message: 'Invalid patient data.',
    });
  }

  return res.status(500).json({
    success: false,
    message: 'Unable to complete the patient request.',
  });
}

function validatePatientId(id) {
  if (!mongoose.isObjectIdOrHexString(id)) {
    throw new PatientRequestError(400, 'Invalid patient ID.');
  }
}

function validatePatientBody(body, creating = false) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new PatientRequestError(400, 'Provide a JSON object with patient details.');
  }

  const fields = Object.keys(body);
  if (fields.some((field) => !editablePatientFields.includes(field))) {
    throw new PatientRequestError(400, 'Only name, age, gender and phone can be set.');
  }
  if (fields.length === 0 || (creating && fields.length !== editablePatientFields.length)) {
    throw new PatientRequestError(400, creating
      ? 'Name, age, gender and phone are required.'
      : 'Provide at least one patient field to update.');
  }

  for (const field of fields) {
    const value = body[field];
    const valid = field === 'age'
      ? Number.isFinite(value) && value >= 0
      : typeof value === 'string' && value.trim().length > 0;
    if (!valid) {
      throw new PatientRequestError(400, 'Invalid patient ' + field + '.');
    }
  }

  if (Object.hasOwn(body, 'gender') && !['Male', 'Female', 'Other'].includes(body.gender)) {
    throw new PatientRequestError(400, 'Please select a valid gender.');
  }

  if (Object.hasOwn(body, 'phone')) {
    const mobile = normalizeIndianMobile(body.phone);
    if (!mobile) throw new PatientRequestError(400, 'Enter a valid 10-digit Indian mobile number.');
    return { ...body, phone: mobile };
  }

  return body;
}

app.post('/api/patients', protect, authorize('admin'), async (req, res) => {
  try {
    const values = validatePatientBody(req.body, true);
    const patient = await mongoose.connection.transaction(async (session) => {
      const [created] = await Patient.create([values], { session });
      await recordMutation(req.user, 'Patient', 'Create', 'Patient', created._id, session);
      return created;
    });

    res.status(201).json({
      success: true,
      message: 'Patient created successfully',
      data: patient,
    });
  } catch (error) {
    return sendPatientError(res, error);
  }
});

app.get('/api/patients', protect, authorize('admin'), async (req, res) => {
  try {
    const allowed = ['status', 'page', 'limit', 'search', 'gender', 'sort', 'direction'];
    if (Object.keys(req.query).some((key) => !allowed.includes(key)) ||
        Object.values(req.query).some((value) => typeof value !== 'string')) {
      throw new PatientRequestError(400, 'Unsupported patient list query parameters.');
    }
    const { status = 'active', page = '1', limit = '10', search = '', gender = '',
      sort = 'createdAt', direction = 'desc' } = req.query;
    if (!['active', 'archived', 'all'].includes(status) ||
        (gender && !['Male', 'Female', 'Other'].includes(gender)) ||
        !['createdAt', 'name', 'age', 'gender'].includes(sort) || !['asc', 'desc'].includes(direction) ||
        !/^[1-9]\d*$/.test(page) || !/^[1-9]\d*$/.test(limit) ||
        !Number.isSafeInteger(Number(page)) || !Number.isSafeInteger(Number(limit)) ||
        Number(limit) > 100 || (Number(page) - 1) * Number(limit) > 100000 ||
        search.length > 80 || Array.from(search).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) {
      throw new PatientRequestError(400, 'Invalid patient list filters or pagination.');
    }
    // Legacy patients without isArchived are active.
    const filters = {
      active: { isArchived: { $ne: true } },
      archived: { isArchived: true },
      all: {},
    };
    const filter = { ...filters[status] };
    if (gender) filter.gender = gender;
    if (search.trim()) {
      const literal = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = ['name', 'phone', 'gender'].map((field) => ({ [field]: { $regex: literal, $options: 'i' } }));
    }
    const pageNumber = Number(page);
    const pageSize = Number(limit);
    const ordering = { [sort]: direction === 'asc' ? 1 : -1, _id: direction === 'asc' ? 1 : -1 };
    const [patients, total, active, archived] = await Promise.all([
      Patient.find(filter).select('_id name age gender phone isArchived createdAt updatedAt')
        .sort(ordering).skip((pageNumber - 1) * pageSize).limit(pageSize).lean(),
      Patient.countDocuments(filter),
      Patient.countDocuments(filters.active),
      Patient.countDocuments(filters.archived),
    ]);

    res.status(200).json({
      success: true,
      count: patients.length,
      data: patients,
      pagination: { page: pageNumber, limit: pageSize, total, totalPages: Math.ceil(total / pageSize) },
      summary: { total: active + archived, active, archived },
    });
  } catch (error) {
    return sendPatientError(res, error);
  }
});

app.put('/api/patients/:id', protect, authorize('admin'), async (req, res) => {
  try {
    validatePatientId(req.params.id);
    const values = validatePatientBody(req.body);
    const patient = await mongoose.connection.transaction(async (session) => {
      const current = await Patient.findById(req.params.id).session(session);
      if (current && Object.entries(values).every(([key, value]) => current[key] === value)) return current;
      const updated = await Patient.findByIdAndUpdate(req.params.id, { $set: values },
        { new: true, runValidators: true, session });
      if (updated) await recordMutation(req.user, 'Patient', 'Update', 'Patient', updated._id, session);
      return updated;
    });

    if (!patient) {
      throw new PatientRequestError(404, 'Patient not found');
    }

    res.status(200).json({
      success: true,
      message: 'Patient updated successfully',
      data: patient,
    });
  } catch (error) {
    return sendPatientError(res, error);
  }
});

function readLifecycleReason(body = {}) {
  if (
    !body || typeof body !== 'object' || Array.isArray(body) ||
    Object.keys(body).some((field) => field !== 'reason')
  ) {
    throw new PatientRequestError(400, 'Provide a JSON object with an optional reason.');
  }
  if (body.reason !== undefined && (typeof body.reason !== 'string' || body.reason.length > 500)) {
    throw new PatientRequestError(400, 'Reason must be text of at most 500 characters.');
  }
  return body.reason?.trim() || undefined;
}

function validatePatientCounter(value = 0, name, incrementing) {
  const limit = incrementing ? Number.MAX_SAFE_INTEGER - 1 : Number.MAX_SAFE_INTEGER;
  if (!Number.isSafeInteger(value) || value < 0 || value > limit) {
    throw new PatientRequestError(409, 'Patient ' + name + ' is invalid or has reached its limit.');
  }
}

async function findLinkedPatientUser(userId, session) {
  if (userId == null) return null;

  if (!mongoose.isObjectIdOrHexString(userId)) {
    throw new PatientRequestError(409, 'The linked user ID is invalid.');
  }
  const user = await User.findById(userId).select('role patientTokenVersion').session(session).lean();
  if (!user || user.role !== 'patient') {
    throw new PatientRequestError(409, 'The linked user account is missing or is not a patient account.');
  }
  return user;
}

async function changePatientArchiveState(req, res, archive) {
  try {
    const { id } = req.params;
    validatePatientId(id);
    const reason = readLifecycleReason(req.body);

    const patient = await mongoose.connection.transaction(async (session) => {
      const current = await Patient.findById(id).session(session).lean();
      if (!current) {
        throw new PatientRequestError(404, 'Patient not found');
      }

      const linkedUser = await findLinkedPatientUser(current.userId, session);
      const changing = (current.isArchived === true) !== archive;
      if (linkedUser) {
        validatePatientCounter(linkedUser.patientTokenVersion, 'token version', changing && archive);
      }
      if (!changing) return current;

      validatePatientCounter(current.bookingVersion, 'booking version', true);
      await Patient.updateOne({ _id: id }, { $inc: { bookingVersion: 1 } }, { session });

      if (archive) {
        const blockerCount = await Appointment.countDocuments({
          patient: id,
          status: { $in: ['Pending', 'Confirmed'] },
        }).session(session);
        if (blockerCount > 0) {
          throw new PatientRequestError(
            409, 'Resolve pending or confirmed appointments before archiving this patient.', blockerCount
          );
        }
      }

      const update = archive
        ? { $set: { isArchived: true, archivedAt: new Date(), archivedBy: req.user._id } }
        : { $set: { isArchived: false }, $unset: { archivedAt: 1, archivedBy: 1 } };
      const updated = await Patient.findByIdAndUpdate(id, update, {
        new: true,
        runValidators: true,
        session,
      });

      if (linkedUser) {
        const userUpdate = { $set: { patientArchiveSuspended: archive } };
        if (archive) userUpdate.$inc = { patientTokenVersion: 1 };
        await User.updateOne({ _id: linkedUser._id, role: 'patient' }, userUpdate, { session });
      }

      await PatientLifecycleEvent.create([{
        patient: updated._id,
        actedBy: req.user._id,
        action: archive ? 'Archive' : 'Reactivate',
        reason,
      }], { session });

      return updated;
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });

    return res.status(200).json({
      success: true,
      message: archive ? 'Patient archived successfully' : 'Patient reactivated successfully',
      data: patient,
    });
  } catch (error) {
    return sendPatientError(res, error);
  }
}

app.delete('/api/patients/:id', protect, authorize('admin'), (req, res) => {
  return changePatientArchiveState(req, res, true);
});

app.patch('/api/patients/:id/reactivate', protect, authorize('admin'), (req, res) => {
  return changePatientArchiveState(req, res, false);
});

app.use('/api', apiNotFound);
app.use(apiErrorHandler);

// Connect to MongoDB before starting the server
async function startServer() {
  try {
    const { port } = validateBackendConfig();
    await mongoose.connect(process.env.MONGODB_URI);

    console.log('MongoDB connected successfully!');

    const server = app.listen(port, () => {
      console.log(`MediFlow server listening on port ${port}`);
    });
    const shutdown = createShutdown({ server, disconnect: () => mongoose.disconnect(),
      exit: (code) => process.exit(code), log: logShutdown });
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
  } catch {
    console.error('MediFlow server startup failed. Check backend configuration and database availability.');
    process.exit(1);
  }
}

startServer();
