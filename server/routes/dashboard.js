const express = require('express');
const mongoose = require('mongoose');
const { protect, authorize } = require('../middleware/authMiddleware');
const { AnalyticsError, snapshotOptions } = require('../analytics/common');
const { readDateRange } = require('../analytics/dateRange');
const { withReadBudget, ReadBudgetError } = require('../reporting/readBudget');
const { dashboardOverview } = require('../dashboard/overview');
const { readActivity } = require('../activity/readActivity');

const router = express.Router();
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.get('/overview', protect, authorize('admin'), async (req, res) => {
  try {
    const now = new Date();
    const range = readDateRange(req.query, { now, intervals: ['daily', 'monthly'] });
    const disconnected = new AbortController();
    const cancel = () => { if (!res.writableEnded) disconnected.abort(); };
    req.once('aborted', cancel);
    res.once('close', cancel);
    if (req.aborted || res.destroyed) disconnected.abort();
    let data;
    try {
      data = await withReadBudget((budget) => mongoose.connection.transaction(
        (session) => dashboardOverview(range, session, { now, budget }), snapshotOptions
      ), { signal: disconnected.signal });
    } finally {
      req.removeListener('aborted', cancel);
      res.removeListener('close', cancel);
    }
    // Historical activity uses $unionWith, which cannot run inside the snapshot transaction.
    const recentActivity = await readActivity({ page: '1', limit: '5' });
    return res.json({ success: true, generatedAt: now.toISOString(), range: {
      from: range.from, to: range.to, defaulted: range.defaulted, timezone: 'UTC', interval: range.interval,
      start: range.start.toISOString(), endExclusive: range.endExclusive.toISOString(),
    }, ...data, recentActivity: { readAt: new Date().toISOString(), limit: 5, data: recentActivity.data } });
  } catch (error) {
    if (res.destroyed) return;
    if (error instanceof AnalyticsError || error instanceof ReadBudgetError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') {
      return res.status(503).json({ success: false, message: 'Dashboard query exceeded its execution limit. Retry later.' });
    }
    return res.status(500).json({ success: false, message: 'Unable to retrieve dashboard overview.' });
  }
});
module.exports = router;
