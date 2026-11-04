
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Patient = require('../models/Patient');
const mongoose = require('mongoose');

const router = express.Router();

// Register a patient account
router.post('/register', async (req, res) => {
  const session = await mongoose.startSession();

  try {
    const { name, email, password, age, gender, phone } = req.body;

    if (
      !name?.trim() ||
      !email?.trim() ||
      !password ||
      age === undefined ||
      !gender ||
      !phone?.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: 'Please provide all required registration details.',
      });
    }

    if (typeof password !== 'string' || password.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 8 characters long.',
      });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const normalizedName = String(name).trim();
    const normalizedPhone = String(phone).trim();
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
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email or patient profile already exists.',
      });
    }

    console.error('Registration error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to register account.',
    });
  } finally {
    await session.endSession();
  }
});

// Log in
router.post('/login', async (req, res) => {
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

    const user = await User.findOne({
      email: email.trim().toLowerCase(),
    }).select('+password');

    if (!user || !(await bcrypt.compare(password, user.password))) {
  return res.status(401).json({
    success: false,
    message: 'Invalid email or password.',
  });
}

if (user.isActive === false) {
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

    const token = jwt.sign(
      { sub: user._id.toString(), role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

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
  } catch (error) {
    console.error('Login error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to log in.',
    });
  }
});

module.exports = router;
