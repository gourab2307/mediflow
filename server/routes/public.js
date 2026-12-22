const express = require('express');
const mongoose = require('mongoose');
const directory = require('../public/directory');
const { publicOverview } = require('../public/overview');
const { createPublicRateLimit } = require('../middleware/publicRateLimit');

const router = express.Router();
router.use(createPublicRateLimit());
router.use((req, res, next) => { res.set('Cache-Control', 'public, max-age=60'); next(); });

function noQuery(req, res, next) {
  if (Object.keys(req.query).length) return res.status(400).json({ success: false, message: 'Detail does not accept query parameters.' });
  next();
}
function validId(req, res, next) {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid ID.' });
  next();
}
function handle(error, res) {
  if (error instanceof directory.PublicDirectoryError || error instanceof directory.PatientDoctorError) {
    return res.status(error.status).json({ success: false, message: error.message });
  }
  if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') {
    return res.status(503).json({ success: false, message: 'Directory query timed out. Retry later.' });
  }
  return res.status(500).json({ success: false, message: 'Unable to retrieve directory.' });
}
function route(read) {
  return async (req, res) => {
    try {
      const data = await mongoose.connection.transaction((session) => read(req, session), directory.snapshotOptions);
      return res.json({ success: true, ...data });
    } catch (error) { return handle(error, res); }
  };
}
router.get('/doctors', route((req, session) => directory.patientDoctors(directory.readDoctorFilters(req.query), session)));
router.get('/doctors/:id', validId, noQuery, route(async (req, session) =>
  ({ data: await directory.patientDoctorDetail(req.params.id, session) })));
router.get('/departments', route((req, session) => directory.departments(directory.departmentFilters(req.query), session)));
router.get('/departments/:id', validId, noQuery, route(async (req, session) =>
  ({ data: await directory.departmentDetail(req.params.id, session) })));
router.get('/overview', (req, res, next) => {
  if (Object.keys(req.query).length) return res.status(400).json({ success: false, message: 'Overview does not accept query parameters.' });
  next();
}, route(async (req, session) => ({ data: await publicOverview(session) })));

module.exports = router;
