const express = require('express');
const { protect, authorize } = require('../middleware/authMiddleware');
const { readActivity, ActivityQueryError } = require('../activity/readActivity');
const { logFailure } = require('../middleware/operationalErrors');

const router = express.Router();
router.get('/', protect, authorize('admin'), async (req, res) => {
  try {
    const result = await readActivity(req.query);
    return res.status(200).json({ success: true, count: result.data.length, ...result });
  } catch (error) {
    if (error instanceof ActivityQueryError) return res.status(400).json({ success: false, message: error.message });
    logFailure(req, res, 'activity_list_failed', 'unexpected', 500);
    return res.status(500).json({ success: false, message: 'Unable to read activity logs.' });
  }
});
module.exports = router;
