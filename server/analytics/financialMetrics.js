const { billingSummary, billingAnalytics, dashboardInteger } = require('../billing/analytics');
const { assertReportingMoney, financialAttribution } = require('../billing/reporting');
const { fillPeriods } = require('./dateRange');
const { limits, AnalyticsError } = require('./common');
const { BillingError } = require('../billing/calculations');

async function calculateFinancialMetrics(range, session, { now = new Date(), compact = false } = {}) {
  const options = { maxTimeMS: limits.aggregationMilliseconds, aggregateOnly: true, ...(compact ? { compact: true, includeEligible: false } : {}) };
  const reporting = { from: range.start, to: new Date(range.endExclusive.getTime() - 86400000), interval: range.interval,
    unit: range.interval === 'daily' ? 'day' : 'month', bucketCount: range.bucketCount,
    filter: { $gte: range.start, $lt: range.endExclusive }, recentLimit: 1 };
  await assertReportingMoney(session, options);
  const snapshot = await billingSummary(session, options);
  const activity = await billingAnalytics(reporting, session, options);
  const attribution = compact ? {} : await financialAttribution(reporting, session, options);
  const counts = new Map(activity.issuanceCounts.map((row) => [row.period, row]));
  const payments = new Map(activity.collectionCounts.map((row) => [row.period, row.count]));
  const trends = fillPeriods(range, activity.trends.map((row) => ({ period: row.period, metrics: {
    billedPaise: row.billedPaise, collectedPaise: row.collectedPaise,
    issuedInvoiceCount: counts.get(row.period)?.issuedInvoiceCount ?? 0, allInvoiceCount: counts.get(row.period)?.allInvoiceCount ?? 0,
    voidInvoiceCount: counts.get(row.period)?.voidInvoiceCount ?? 0, successfulPaymentCount: payments.get(row.period) ?? 0,
  } })), {});
  const sum = (key) => dashboardInteger(trends.reduce((total, row) => total + BigInt(row.metrics[key]), 0n));
  const billedPaise = sum('billedPaise');
  const collectedPaise = sum('collectedPaise');
  for (const [key, value] of Object.entries(attribution)) {
    if (value.totalAmountPaise !== (key.startsWith('billed') ? billedPaise : collectedPaise)) throw new AnalyticsError(500, 'Financial attribution does not reconcile.');
  }
  return {
    currentSnapshot: { evaluatedAt: new Date(now).toISOString(), scope: 'Current all-time Billing summary; independent of selected dates', currency: 'INR', ...snapshot },
    periodMetrics: { currency: 'INR', billedPaise, collectedPaise, issuedInvoiceCount: sum('issuedInvoiceCount'),
      allInvoiceCount: sum('allInvoiceCount'), voidInvoiceCount: sum('voidInvoiceCount'), successfulPaymentCount: sum('successfulPaymentCount') },
    trends, breakdowns: compact ? {} : { invoiceStatusDistribution: activity.invoiceStatusDistribution, paymentMethods: activity.paymentMethods, ...attribution },
    dataQuality: { supportedIntervals: ['daily', 'monthly'], amountUnit: 'integer paise',
      invoiceCountSemantics: 'allInvoiceCount includes currently Void invoices issued in the period; issuedInvoiceCount includes only currently Issued invoices.',
      statusDistributionSemantics: 'Current payment outcomes of invoices issued in the selected period, not historical period-end balances.',
      collectionSemantics: 'Successful payments by paymentDate, including payments on older or Void invoices and unattributed payments.',
      monetaryDataPolicy: 'Invalid/incomplete recorded amounts make this report unavailable; integer overflow fails safely. Existing Billing endpoints retain their original behavior.',
      rankingSemantics: 'Snapshot references and latest contributing historical names; no current consultation fee or doctor department is used.' },
  };
}
async function financialMetrics(...args) {
  try { return await calculateFinancialMetrics(...args); }
  catch (error) {
    if (error instanceof BillingError) throw new AnalyticsError(error.status, error.message);
    throw error;
  }
}
module.exports = { financialMetrics };
