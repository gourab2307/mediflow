const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const User = require('../models/User');
const HospitalSettings = require('../models/HospitalSettings');
const { protect, authorize, getAuthTokenVersion } = require('../middleware/authMiddleware');
const { recordMutation } = require('../activity/recordMutation');
const { SettingsError, fields, passwordFields } = require('../settings/settingsValidation');

const router = express.Router();
router.use(protect, authorize('admin'));

const profile = (user) => ({ id: user._id, name: user.name, email: user.email, role: user.role, updatedAt: user.updatedAt });
const hospital = (settings) => ({ name: settings?.name ?? '', address: settings?.address ?? '',
  phone: settings?.phone ?? '', email: settings?.email ?? '', updatedAt: settings?.updatedAt ?? null });

function rejectQuery(req) {
  if (Object.keys(req.query).length) throw new SettingsError(400, 'Settings endpoints do not accept query parameters.');
}

router.get('/profile', async (req, res) => {
  rejectQuery(req);
  return res.json({ success: true, data: profile(req.user) });
});

router.put('/profile', async (req, res) => {
  rejectQuery(req);
  const changes = fields(req.body, ['name', 'email'], { profile: true });
  try {
    const updated = await mongoose.connection.transaction(async (session) => {
      const current = await User.findById(req.user._id).session(session);
      if (!current || current.isActive === false || current.role !== 'admin') throw new SettingsError(403, 'Administrator account unavailable.');
      if (Object.entries(changes).every(([key, value]) => current[key] === value)) return current;
      Object.assign(current, changes);
      await current.save({ session });
      await recordMutation(req.user, 'Administration', 'ProfileUpdate', 'User', current._id, session);
      return current;
    });
    return res.json({ success: true, data: profile(updated) });
  } catch (error) {
    if (error?.code === 11000) throw new SettingsError(409, 'This email is already in use.');
    throw error;
  }
});

router.post('/password', async (req, res) => {
  rejectQuery(req);
  const { currentPassword, newPassword } = passwordFields(req.body);
  const hash = await bcrypt.hash(newPassword, 12);
  await mongoose.connection.transaction(async (session) => {
    const current = await User.findById(req.user._id).select('+password').session(session);
    if (!current || current.role !== 'admin' || current.isActive === false) throw new SettingsError(403, 'Administrator account unavailable.');
    if (!await bcrypt.compare(currentPassword, current.password)) throw new SettingsError(403, 'Current password is incorrect.');
    const version = getAuthTokenVersion(current);
    if (version === undefined || version >= Number.MAX_SAFE_INTEGER) throw new SettingsError(409, 'Password change is unavailable.');
    const versionFilter = version === 0 ? { $or: [{ authTokenVersion: 0 }, { authTokenVersion: { $exists: false } }] }
      : { authTokenVersion: version };
    const changed = await User.updateOne({ _id: current._id, password: current.password, ...versionFilter },
      { $set: { password: hash }, $inc: { authTokenVersion: 1 } }, { session });
    if (changed.matchedCount !== 1) throw new SettingsError(409, 'Account changed. Sign in and retry.');
    await recordMutation(req.user, 'Administration', 'PasswordChange', 'User', current._id, session);
  });
  return res.json({ success: true, message: 'Password changed. Sign in again on all devices.' });
});

router.get('/hospital', async (req, res) => {
  rejectQuery(req);
  const current = await HospitalSettings.findById(HospitalSettings.singletonId).lean();
  return res.json({ success: true, data: hospital(current) });
});

router.put('/hospital', async (req, res) => {
  rejectQuery(req);
  const changes = fields(req.body, ['name', 'address', 'phone', 'email']);
  const updated = await mongoose.connection.transaction(async (session) => {
    const current = await HospitalSettings.findById(HospitalSettings.singletonId).session(session);
    if (current && Object.entries(changes).every(([key, value]) => current[key] === value)) return current;
    const next = await HospitalSettings.findOneAndUpdate({ _id: HospitalSettings.singletonId }, { $set: changes },
      { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true, session });
    await recordMutation(req.user, 'Administration', 'HospitalSettingsUpdate', 'HospitalSettings', HospitalSettings.singletonId, session);
    return next;
  });
  return res.json({ success: true, data: hospital(updated) });
});

router.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof SettingsError) return res.status(error.status).json({ success: false, message: error.message });
  if (error instanceof mongoose.Error.ValidationError) return res.status(400).json({ success: false, message: 'Invalid settings values.' });
  console.error('Settings request failed.');
  return res.status(500).json({ success: false, message: 'Unable to complete settings request.' });
});

module.exports = router;
