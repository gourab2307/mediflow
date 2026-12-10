const mongoose = require('mongoose');
const { AnalyticsError, snapshotOptions } = require('../analytics/common');
const { readDateRange } = require('../analytics/dateRange');
const { withReadBudget, ReadBudgetError } = require('./readBudget');
const { reportRegistry } = require('./reportRegistry');
const { createReportDocument } = require('./reportDocument');
const { renderReportPdf } = require('./reportPdf');
const { renderCsv } = require('./reportCsv');
const { readHospitalIssuer } = require('../settings/hospitalIssuer');

const MAX_CONCURRENT_EXPORTS = 3;
const EXPORT_BUDGET_MS = 20000;

function readExportRequest(type, query, now) {
  if (!Object.hasOwn(reportRegistry, type)) throw new AnalyticsError(404, 'Unsupported report type.');
  const definition = reportRegistry[type];
  const range = readDateRange(query, { now, intervals: definition.intervals, allowedFields: ['format'] });
  const { format } = query;
  if (!['csv', 'pdf'].includes(format)) throw new AnalyticsError(400, 'Choose format=csv or format=pdf.');
  return { definition, range, format, filename: `mediflow-${type}-${range.from}-to-${range.to}.${format}` };
}

function registerReportDownloads(router) {
  let active = 0;
  router.get('/reports/:reportType/export', async (req, res) => {
    let work;
    let admitted = false;
    const disconnected = new AbortController();
    const cancel = () => { if (!res.writableEnded) disconnected.abort(); };
    try {
      const now = new Date();
      const { definition, range, format, filename } = readExportRequest(req.params.reportType, req.query, now);
      if (active >= MAX_CONCURRENT_EXPORTS) throw new AnalyticsError(503, 'Report exports are busy. Please retry later.');
      active++;
      admitted = true;
      req.once('aborted', cancel);
      res.once('close', cancel);
      if (req.aborted || res.destroyed) disconnected.abort();
      const bytes = await withReadBudget((budget) => {
        work = generate(budget);
        return work;
      }, { signal: disconnected.signal, milliseconds: EXPORT_BUDGET_MS });
      async function generate(budget) {
        const { data, issuer } = await mongoose.connection.transaction(async (session) => {
          budget.check();
          const data = await definition.service(range, session, { now, budget });
          budget.check();
          const issuer = format === 'pdf' ? await readHospitalIssuer(session) : null;
          budget.check();
          return { data, issuer };
        }, snapshotOptions);
        const document = createReportDocument(definition, data, range, now, () => budget.check());
        return format === 'pdf' ? renderReportPdf(document, () => budget.check(), { issuer }) : renderCsv(document, () => budget.check());
      }
      if (res.destroyed) return;
      res.status(200).set({
        'Content-Type': format === 'pdf' ? 'application/pdf' : 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(bytes.length),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Access-Control-Expose-Headers': 'Content-Disposition',
      }).end(bytes);
    } catch (error) {
      if (res.destroyed) return;
      if (error instanceof ReadBudgetError || error.code === 50 || error.codeName === 'MaxTimeMSExpired') {
        return res.status(503).json({ success: false, message: 'The export exceeded its reporting resource limit. Choose a shorter range or retry later.' });
      }
      if (error instanceof AnalyticsError && error.status < 500) {
        return res.status(error.status).json({ success: false, message: error.message });
      }
      if (error instanceof AnalyticsError && error.status === 503) {
        return res.status(503).json({ success: false, message: 'Report exports are busy. Please retry later.' });
      }
      return res.status(500).json({ success: false, message: 'Unable to generate this report. The source data may be incomplete or outside supported limits.' });
    } finally {
      req.removeListener('aborted', cancel);
      res.removeListener('close', cancel);
      if (admitted) {
        // A timed-out request retains its slot until read and render cleanup finishes.
        const release = () => { active--; };
        if (work) work.then(release, release);
        else release();
      }
    }
  });
}
module.exports = { registerReportDownloads, readExportRequest, MAX_CONCURRENT_EXPORTS, EXPORT_BUDGET_MS };
