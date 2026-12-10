const express = require('express');
const mongoose = require('mongoose');
const { protect, authorize } = require('../middleware/authMiddleware');
const { AnalyticsError, snapshotOptions, responseEnvelope } = require('../analytics/common');
const { readDateRange } = require('../analytics/dateRange');
const { patientMetrics } = require('../analytics/patientMetrics');
const { appointmentMetrics } = require('../analytics/appointmentMetrics');
const { clinicalMetrics } = require('../analytics/clinicalMetrics');
const { financialMetrics } = require('../analytics/financialMetrics');
const { inventoryMetrics } = require('../analytics/inventoryMetrics');
const { overview, overviewMetricIds } = require('../analytics/overview');
const { withReadBudget, ReadBudgetError } = require('../reporting/readBudget');
const { registerReportDownloads } = require('../reporting/reportDownloads');
const { metricDefinitions } = require('../analytics/metricDefinitions');

const router = express.Router();
router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
router.use(protect, authorize('admin'));
registerReportDownloads(router);
function endpoint(service, prefix, intervals, budgeted = false) {
  return async (req, res) => {
    try {
      const now = new Date();
      const range = readDateRange(req.query, { now, ...(intervals ? { intervals } : {}) });
      const execute = (budget) => mongoose.connection.transaction(async (session) => {
        budget?.check();
        const metrics = await service(range, session, { now, budget });
        return responseEnvelope({ range, ...metrics, generatedAt: now,
          dateBases: Object.fromEntries(Object.values(metricDefinitions)
            .filter((metric) => (Array.isArray(prefix) ? prefix.includes(metric.id) : metric.id.startsWith(prefix + '.')) && metric.dateBasis)
            .map((metric) => [metric.id, metric.sourceCollection + '.' + metric.dateBasis])) });
      }, snapshotOptions);
      let data;
      if (budgeted) {
        const disconnected = new AbortController();
        const cancel = () => { if (!res.writableEnded) disconnected.abort(); };
        req.once('aborted', cancel);
        res.once('close', cancel);
        if (req.aborted || res.destroyed) disconnected.abort();
        try { data = await withReadBudget(execute, { signal: disconnected.signal }); }
        finally { req.removeListener('aborted', cancel); res.removeListener('close', cancel); }
      } else data = await execute();
      return res.json(data);
    } catch (error) {
      if (res.destroyed) return;
      if (error.code === 50 || error.codeName === 'MaxTimeMSExpired') {
        return res.status(503).json({ success: false, message: 'Analytics query exceeded its execution limit. Choose a shorter range or retry later.' });
      }
      return res.status((error instanceof AnalyticsError || error instanceof ReadBudgetError) ? error.status : 500).json({ success: false,
        message: (error instanceof AnalyticsError || error instanceof ReadBudgetError) ? error.message : 'Unable to retrieve analytics.' });
    }
  };
}
router.get('/patients', endpoint(patientMetrics, 'patients'));
router.get('/appointments', endpoint(appointmentMetrics, 'appointments'));
router.get('/clinical-activity', endpoint(clinicalMetrics, 'clinical'));
router.get('/financial', endpoint(financialMetrics, 'billing', ['daily', 'monthly']));
router.get('/inventory', endpoint(inventoryMetrics, 'inventory', ['daily', 'monthly']));
router.get('/overview', endpoint(overview, overviewMetricIds, ['daily', 'monthly'], true));
module.exports = router;
