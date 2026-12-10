class AnalyticsError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function validateQuery(query, allowed) {
  if (!query || typeof query !== 'object' || Array.isArray(query) ||
      Object.keys(query).some((key) => !allowed.includes(key))) {
    throw new AnalyticsError(400, 'Unsupported analytics query parameters.');
  }
  for (const value of Object.values(query)) {
    if (typeof value !== 'string') throw new AnalyticsError(400, 'Analytics query parameters must have single text values.');
  }
}

const limits = Object.freeze({ aggregationMilliseconds: 5000, breakdownRows: 20, recentRows: 20 });
const snapshotOptions = Object.freeze({
  readConcern: Object.freeze({ level: 'snapshot' }),
  writeConcern: Object.freeze({ w: 'majority' }),
  maxCommitTimeMS: 5000,
});

function responseEnvelope({ range, dateBases, generatedAt = new Date(), periodMetrics = {},
  currentSnapshot = {}, trends = [], breakdowns = {}, dataQuality = {} }) {
  if (!range?.start || !range?.endExclusive || !dateBases || typeof dateBases !== 'object' || Array.isArray(dateBases) ||
      Object.values(dateBases).some((basis) => typeof basis !== 'string' || !basis)) {
    throw new AnalyticsError(500, 'Analytics response metadata is incomplete.');
  }
  const generated = new Date(generatedAt);
  if (!Number.isFinite(generated.getTime())) throw new AnalyticsError(500, 'Invalid analytics generation time.');
  return {
    success: true, generatedAt: generated.toISOString(),
    range: {
      from: range.from, to: range.to, defaulted: range.defaulted, timezone: 'UTC', interval: range.interval,
      start: range.start.toISOString(), endExclusive: range.endExclusive.toISOString(), dateBases,
    },
    periodMetrics, currentSnapshot, trends, breakdowns, dataQuality,
  };
}

module.exports = { AnalyticsError, validateQuery, limits, snapshotOptions, responseEnvelope };
