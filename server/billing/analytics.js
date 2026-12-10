const { readOptions } = require('../reporting/readBudget');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const Appointment = require('../models/Appointment');
const { BillingError, validateFields, readDate, readInteger, safeBillingInteger, invoiceBalance,
  decimalPaise, paymentSummary, paymentState } = require('./calculations');
const { eligibleAppointmentsPipeline } = require('./eligibleAppointments');
const PAYMENT_STATES = ['Unpaid', 'Partially Paid', 'Paid', 'Void'];
const PAYMENT_METHODS = Payment.schema.path('method').enumValues;
const DAY_MS = 86400000;
const DEPARTMENT_LIMIT = 20;
const DASHBOARD_RANGE_ERROR = 'A billing dashboard metric exceeds the supported integer range.';
async function runAggregate(Model, pipeline, session, options = {}) {
  const query = Model.aggregate(pipeline).session(session);
  const resourceOptions = readOptions(options.maxTimeMS ? { maxTimeMS: options.maxTimeMS } : {});
  if (Object.keys(resourceOptions).length) query.option(resourceOptions);
  return query;
}

function dashboardInteger(value) {
  return safeBillingInteger(value, DASHBOARD_RANGE_ERROR);
}

function sumWhen(condition, value = 1) {
  return { $sum: { $cond: [condition, value, 0] } };
}

const isIssued = { $eq: ['$status', 'Issued'] };
const isVoid = { $eq: ['$status', 'Void'] };
const invoiceMetrics = {
  $group: {
    _id: null,
    totalBilledPaise: sumWhen(isIssued, '$billedPaise'),
    collectedOnIssuedInvoicesPaise: sumWhen(isIssued, '$amountPaidPaise'),
    collectedOnVoidInvoicesPaise: sumWhen(isVoid, '$amountPaidPaise'),
    appliedToIssuedInvoicesPaise: sumWhen(isIssued, { $min: ['$billedPaise', '$amountPaidPaise'] }),
    totalOutstandingPaise: sumWhen(isIssued, { $max: [0, { $subtract: ['$billedPaise', '$amountPaidPaise'] }] }),
    totalIssuedInvoices: sumWhen(isIssued),
    paidInvoices: sumWhen({ $and: [isIssued, { $eq: ['$paymentStatus', 'Paid'] }] }),
    partiallyPaidInvoices: sumWhen({ $and: [isIssued, { $eq: ['$paymentStatus', 'Partially Paid'] }] }),
    unpaidInvoices: sumWhen({ $and: [isIssued, { $eq: ['$paymentStatus', 'Unpaid'] }] }),
    voidInvoices: sumWhen(isVoid),
  },
};

function collectionRate(applied, billed) {
  if (billed === 0) return 0;
  const denominator = BigInt(billed);
  const hundredths = (BigInt(applied) * 10000n + denominator / 2n) / denominator;
  return Number(hundredths) / 100;
}

async function billingSummary(session, options = {}) {
  const [invoice] = await runAggregate(Invoice, [
    { $project: { status: 1, totalAmountPaise: 1 } },
    ...paymentSummary,
    { $set: { billedPaise: decimalPaise('$totalAmountPaise'), paymentStatus: paymentState } },
    invoiceMetrics,
  ], session, options);
  const [payment] = await runAggregate(Payment, [
    { $match: { status: 'Successful' } },
    { $group: { _id: null, totalCollectedPaise: { $sum: decimalPaise('$amountPaise') }, successfulPaymentCount: { $sum: 1 } } },
  ], session, options);
  const [eligible] = options.includeEligible === false ? [] : await runAggregate(Appointment, [
    ...eligibleAppointmentsPipeline(), { $count: 'total' },
  ], session, options);

  const metrics = {};
  for (const key of Object.keys(invoiceMetrics.$group)) {
    if (key !== '_id') metrics[key] = dashboardInteger(invoice?.[key]);
  }
  const totalCollectedPaise = dashboardInteger(payment?.totalCollectedPaise);
  return {
    ...metrics,
    totalCollectedPaise,
    unattributedCollectedPaise: dashboardInteger(
      BigInt(totalCollectedPaise) - BigInt(metrics.collectedOnIssuedInvoicesPaise) - BigInt(metrics.collectedOnVoidInvoicesPaise)
    ),
    successfulPaymentCount: dashboardInteger(payment?.successfulPaymentCount),
    collectionRatePercent: collectionRate(metrics.appliedToIssuedInvoicesPaise, metrics.totalBilledPaise),
    ...(options.includeEligible === false ? {} : { eligibleCompletedAppointments: dashboardInteger(eligible?.total) }),
  };
}


function monthStart(date) {
  const first = new Date(date);
  first.setUTCDate(1);
  return first;
}

function moveMonth(date, offset) {
  const moved = monthStart(date);
  moved.setUTCMonth(moved.getUTCMonth() + offset);
  return moved;
}

function readAnalyticsRange(query, now = new Date()) {
  validateFields(query, ['from', 'to', 'interval', 'recentLimit'], 'An unsupported analytics query parameter was provided.');
  const { interval = 'daily' } = query;
  if (interval !== 'daily' && interval !== 'monthly') {
    throw new BillingError(400, 'Use interval=daily or interval=monthly.');
  }

  const daily = interval === 'daily';
  const today = new Date(now.toISOString().slice(0, 10) + 'T00:00:00.000Z');
  const to = readDate(query.to, 'to') ?? today;
  const from = readDate(query.from, 'from') ??
    (daily ? new Date(to.getTime() - 29 * DAY_MS) : moveMonth(to, -11));
  if (from > to) throw new BillingError(400, 'from must be on or before to.');

  const bucketCount = daily
    ? (to - from) / DAY_MS + 1
    : (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + to.getUTCMonth() - from.getUTCMonth() + 1;
  if (bucketCount > (daily ? 92 : 24)) {
    throw new BillingError(400, 'Choose a range of at most 92 daily or 24 monthly buckets.');
  }

  return {
    from, to, interval, bucketCount,
    unit: daily ? 'day' : 'month',
    filter: { $gte: from, $lt: new Date(to.getTime() + DAY_MS) },
    recentLimit: readInteger(query.recentLimit, 'recentLimit', 10, 20),
  };
}

function trendStages(date, unit, amount) {
  return [{
    $group: {
      _id: { $dateTrunc: { date, unit, timezone: 'UTC' } },
      amountPaise: { $sum: decimalPaise(amount) },
    },
  }];
}

function departmentStages(department, name, date, amount) {
  return [
    { $sort: { [date]: -1, _id: -1 } },
    {
      $group: {
        _id: { $ifNull: [department, null] },
        departmentName: { $first: name },
        amountPaise: { $sum: decimalPaise(amount) },
      },
    },
    { $sort: { amountPaise: -1, _id: 1 } },
    { $limit: DEPARTMENT_LIMIT },
  ];
}

function invoiceAnalyticsPipeline({ filter, unit, recentLimit }) {
  return [
    { $match: { issuedAt: filter } },
    { $project: { invoiceNumber: 1, issuedAt: 1, status: 1, totalAmountPaise: 1, department: 1, 'snapshot.departmentName': 1 } },
    {
      $facet: {
        trend: [{ $match: { status: 'Issued' } }, ...trendStages('$issuedAt', unit, '$totalAmountPaise')],
        distribution: [...paymentSummary, { $group: { _id: paymentState, count: { $sum: 1 } } }],
        departments: [
          { $match: { status: 'Issued' } },
          ...departmentStages('$department', '$snapshot.departmentName', 'issuedAt', '$totalAmountPaise'),
        ],
        recent: [{ $sort: { issuedAt: -1, _id: -1 } }, { $limit: recentLimit }, ...paymentSummary],
      },
    },
  ];
}

function paymentAnalyticsPipeline({ filter, unit, recentLimit }) {
  return [
    { $match: { status: 'Successful', paymentDate: filter } },
    { $project: { receiptNumber: 1, invoice: 1, paymentDate: 1, method: 1, amountPaise: 1 } },
    {
      $lookup: {
        from: Invoice.collection.name, localField: 'invoice', foreignField: '_id', as: 'linkedInvoice',
        pipeline: [{ $project: { invoiceNumber: 1, department: 1, 'snapshot.departmentName': 1, status: 1 } }],
      },
    },
    { $unwind: { path: '$linkedInvoice', preserveNullAndEmptyArrays: true } },
    {
      $facet: {
        trend: trendStages('$paymentDate', unit, '$amountPaise'),
        methods: [{
          $group: {
            _id: { $cond: [{ $in: ['$method', PAYMENT_METHODS] }, '$method', 'Other'] },
            amountPaise: { $sum: decimalPaise('$amountPaise') },
            transactionCount: { $sum: 1 },
          },
        }],
        departments: departmentStages('$linkedInvoice.department', '$linkedInvoice.snapshot.departmentName', 'paymentDate', '$amountPaise'),
        recent: [{ $sort: { paymentDate: -1, _id: -1 } }, { $limit: recentLimit }],
      },
    },
  ];
}

function fillPeriods({ from, unit, bucketCount }, invoiceTrend, paymentTrend) {
  const billed = new Map(invoiceTrend.map(({ _id, amountPaise }) => [_id.getTime(), amountPaise]));
  const collected = new Map(paymentTrend.map(({ _id, amountPaise }) => [_id.getTime(), amountPaise]));
  return Array.from({ length: bucketCount }, (_, offset) => {
    const start = unit === 'day' ? new Date(from.getTime() + offset * DAY_MS) : moveMonth(from, offset);
    return {
      period: start.toISOString().slice(0, unit === 'day' ? 10 : 7),
      billedPaise: dashboardInteger(billed.get(start.getTime())),
      collectedPaise: dashboardInteger(collected.get(start.getTime())),
    };
  });
}

function summarizeDepartments(rows, total) {
  const data = rows.map(({ _id, departmentName, amountPaise }) => ({
    departmentId: _id, departmentName: departmentName ?? 'Unattributed',
    amountPaise: dashboardInteger(amountPaise),
  }));
  const shown = data.reduce((sum, row) => sum + BigInt(row.amountPaise), 0n);
  return { limit: DEPARTMENT_LIMIT, data, otherAmountPaise: dashboardInteger(BigInt(total) - shown) };
}

function analyticsResponse(range, invoices, payments) {
  const trends = fillPeriods(range, invoices?.trend ?? [], payments?.trend ?? []);
  const billed = dashboardInteger(trends.reduce((sum, row) => sum + BigInt(row.billedPaise), 0n));
  const collected = dashboardInteger(trends.reduce((sum, row) => sum + BigInt(row.collectedPaise), 0n));
  const methods = new Map(payments?.methods?.map((method) => [method._id, method]));
  const distribution = new Map(invoices?.distribution?.map(({ _id, count }) => [_id, count]));

  return {
    range: {
      from: range.from.toISOString().slice(0, 10),
      to: range.to.toISOString().slice(0, 10),
      interval: range.interval, timezone: 'UTC',
    },
    trends,
    invoiceStatusDistribution: PAYMENT_STATES.map((status) => ({ status, count: dashboardInteger(distribution.get(status)) })),
    paymentMethods: (methods.has('Other') ? [...PAYMENT_METHODS, 'Other'] : PAYMENT_METHODS).map((method) => ({
      method,
      amountPaise: dashboardInteger(methods.get(method)?.amountPaise),
      transactionCount: dashboardInteger(methods.get(method)?.transactionCount),
    })),
    billedByDepartment: summarizeDepartments(invoices?.departments ?? [], billed),
    collectedByDepartment: summarizeDepartments(payments?.departments ?? [], collected),
    recentInvoices: (invoices?.recent ?? []).map((invoice) => ({
      invoiceId: invoice._id, invoiceNumber: invoice.invoiceNumber, issuedAt: invoice.issuedAt,
      status: invoice.status, departmentName: invoice.snapshot?.departmentName ?? null,
      ...invoiceBalance(invoice),
    })),
    recentPayments: (payments?.recent ?? []).map((payment) => ({
      paymentId: payment._id, receiptNumber: payment.receiptNumber, invoiceId: payment.invoice,
      invoiceNumber: payment.linkedInvoice?.invoiceNumber ?? null,
      invoiceStatus: payment.linkedInvoice?.status ?? null,
      amountPaise: dashboardInteger(payment.amountPaise), method: payment.method, paymentDate: payment.paymentDate,
    })),
  };
}

async function billingAnalytics(range, session, options = {}) {
  const invoicePipeline = invoiceAnalyticsPipeline(range);
  const paymentPipeline = paymentAnalyticsPipeline(range);
  if (options.aggregateOnly) {
    delete invoicePipeline.at(-1).$facet.recent;
    delete paymentPipeline.at(-1).$facet.recent;
    // Central reporting obtains reconciled attribution through financialAttribution.
    delete invoicePipeline.at(-1).$facet.departments;
    delete paymentPipeline.at(-1).$facet.departments;
    invoicePipeline.at(-1).$facet.issuanceCounts = [{ $group: {
      _id: { $dateTrunc: { date: '$issuedAt', unit: range.unit, timezone: 'UTC' } },
      issuedInvoiceCount: sumWhen(isIssued), allInvoiceCount: { $sum: 1 }, voidInvoiceCount: sumWhen(isVoid),
    } }];
    paymentPipeline.at(-1).$facet.trend[0].$group.count = { $sum: 1 };
  }
  if (options.compact) {
    delete invoicePipeline.at(-1).$facet.distribution;
    delete paymentPipeline.at(-1).$facet.methods;
  }
  const [invoices] = await runAggregate(Invoice, invoicePipeline, session, options);
  const [payments] = await runAggregate(Payment, paymentPipeline, session, options);
  const response = analyticsResponse(range, invoices, payments);
  if (options.aggregateOnly) {
    response.issuanceCounts = (invoices?.issuanceCounts ?? []).map((row) => ({ period: row._id.toISOString().slice(0, range.unit === 'day' ? 10 : 7),
      issuedInvoiceCount: dashboardInteger(row.issuedInvoiceCount), allInvoiceCount: dashboardInteger(row.allInvoiceCount), voidInvoiceCount: dashboardInteger(row.voidInvoiceCount) }));
    response.collectionCounts = (payments?.trend ?? []).map((row) => ({ period: row._id.toISOString().slice(0, range.unit === 'day' ? 10 : 7), count: dashboardInteger(row.count) }));
  }
  return options.compact ? { trends: response.trends, issuanceCounts: response.issuanceCounts, collectionCounts: response.collectionCounts } : response;
}

module.exports = { billingSummary, billingAnalytics, readAnalyticsRange, dashboardInteger, runAggregate };
