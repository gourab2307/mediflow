
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Patient = require('../models/Patient');
const mongoose = require('mongoose');
const { protect, getPatientTokenVersion, getAuthTokenVersion } = require('../middleware/authMiddleware');
const { recordMutation } = require('../activity/recordMutation');
const { normalizeIndianMobile } = require('../validation/indianMobile');
const { validNewPassword, validLoginPassword, LOGIN_PASSWORD_MAX_BYTES } = require('../validation/password');
const { authRateLimit } = require('../middleware/authRateLimit');

const router = express.Router();

// Register a patient account
router.post('/register', authRateLimit.registrationIp, async (req, res) => {
  let session;

  try {
    const { name, email, password, age, gender, phone } = req.body;

    if (
      !name?.trim() ||
      !email?.trim() ||
      age === undefined ||
      !gender ||
      !phone?.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: 'Please provide all required registration details.',
      });
    }

    if (!validNewPassword(password)) {
      return res.status(400).json({
        success: false,
        message: 'Password must have at least 8 characters and at most 72 UTF-8 bytes.',
      });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const normalizedName = String(name).trim();
    const normalizedPhone = normalizeIndianMobile(phone);
    if (!normalizedPhone) return res.status(400).json({ success: false,
      message: 'Enter a valid 10-digit Indian mobile number.' });
    const numericAge = Number(age);

    if (
      !Number.isInteger(numericAge) ||
      numericAge < 0 ||
      numericAge > 120
    ) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid age between 0 and 120.',
      });
    }

    if (!['Male', 'Female', 'Other'].includes(gender)) {
      return res.status(400).json({
        success: false,
        message: 'Please select a valid gender.',
      });
    }

    const existingUser = await User.findOne({
      email: normalizedEmail,
    });

    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email already exists.',
      });
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    let createdUser;
    let createdPatient;

    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      [createdUser] = await User.create(
        [
          {
            name: normalizedName,
            email: normalizedEmail,
            password: hashedPassword,
            role: 'patient',
          },
        ],
        { session }
      );

      [createdPatient] = await Patient.create(
        [
          {
            userId: createdUser._id,
            name: normalizedName,
            age: numericAge,
            gender,
            phone: normalizedPhone,
          },
        ],
        { session }
      );
      await recordMutation(createdUser, 'Authentication', 'Register', 'User', createdUser._id, session);
    });

    return res.status(201).json({
      success: true,
      message: 'Patient account and profile created successfully.',
      data: {
        user: {
          id: createdUser._id,
          name: createdUser.name,
          email: createdUser.email,
          role: createdUser.role,
        },
        patient: {
          id: createdPatient._id,
          name: createdPatient.name,
          age: createdPatient.age,
          gender: createdPatient.gender,
          phone: createdPatient.phone,
        },
      },
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email or patient profile already exists.',
      });
    }

    console.error('Registration error.');

    return res.status(500).json({
      success: false,
      message: 'Unable to register account.',
    });
  } finally {
    try {
      await session?.endSession();
    } catch {
      console.error('Registration session cleanup failed.');
    }
  }
});

// Log in
router.post('/login', authRateLimit.loginIp, async (req, res) => {
  let reservation;
  let outcome = 'neutral';
  try {
    const { email, password } = req.body;

    if (
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      !email.trim() ||
      !password
    ) {
      return res.status(400).json({
        success: false,
        message: 'Email and password are required.',
      });
    }

    if (!validLoginPassword(password)) {
      return res.status(400).json({ success: false,
        message: `Password must be at most ${LOGIN_PASSWORD_MAX_BYTES.toLocaleString('en-US')} UTF-8 bytes.` });
    }

    const normalizedEmail = email.trim().toLowerCase();
    reservation = authRateLimit.reserveFailure(req, normalizedEmail);
    if (!reservation.ok) return authRateLimit.reject(res, reservation.retryAfter);

    const user = await User.findOne({
      email: normalizedEmail,
    }).select('+password');

    if (!user || !(await bcrypt.compare(password, user.password))) {
      outcome = 'failure';
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.',
      });
    }

    if (
      user.isActive === false ||
      (user.role === 'patient' && user.patientArchiveSuspended === true)
    ) {
      return res.status(403).json({
        success: false,
        message: 'This account has been deactivated. Please contact the hospital administrator.',
      });
    }

    if (!process.env.JWT_SECRET) {
      console.error('JWT_SECRET is not configured.');

      return res.status(500).json({
        success: false,
        message: 'Authentication is not configured.',
      });
    }

    const authTokenVersion = getAuthTokenVersion(user);
    if (authTokenVersion === undefined) throw new Error('Invalid authentication token version.');
    const payload = { sub: user._id.toString(), role: user.role, authTokenVersion };

    if (user.role === 'patient') {
      const patientTokenVersion = getPatientTokenVersion(user);

      if (patientTokenVersion === undefined) {
        throw new Error('Invalid patient token version.');
      }

      payload.patientTokenVersion = patientTokenVersion;
    }

    const token = jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: '1h' });
    await recordMutation(user, 'Authentication', 'Login', 'User', user._id);
    outcome = 'success';

    return res.status(200).json({
      success: true,
      message: 'Login successful.',
      data: {
        token,
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          role: user.role,
        },
      },
    });
  } catch {
    console.error('Login error.');

    return res.status(500).json({
      success: false,
      message: 'Unable to log in.',
    });
  } finally {
    reservation?.finish?.(outcome);
  }
});

// Revoke every outstanding bearer token for the authenticated account.
router.post('/logout', protect, async (req, res) => {
  const version = getAuthTokenVersion(req.user);
  if (version === undefined || version >= Number.MAX_SAFE_INTEGER) {
    return res.status(409).json({ success: false, message: 'Unable to log out. Please try again.' });
  }

  try {
    const versionFilter = version === 0
      ? { $or: [{ authTokenVersion: 0 }, { authTokenVersion: { $exists: false } }] }
      : { authTokenVersion: version };
    const result = await User.updateOne({ _id: req.user._id, role: req.user.role, isActive: true,
      ...(req.user.role === 'patient' ? { patientArchiveSuspended: { $ne: true } } : {}),
      ...versionFilter }, { $inc: { authTokenVersion: 1 } });
    if (result.matchedCount !== 1 || result.modifiedCount !== 1) {
      return res.status(401).json({ success: false, message: 'Session is no longer valid. Please log in again.' });
    }
    return res.json({ success: true, message: 'Logged out on all devices.' });
  } catch {
    return res.status(503).json({ success: false, message: 'Unable to confirm logout. Please try again.' });
  }
});

module.exports = router;
