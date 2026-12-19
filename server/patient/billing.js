const Patient = require('../models/Patient');
const mongoose = require('mongoose');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const { BillingError, readDate, readInteger, paymentSummary, invoiceBalance,
  safeBillingInteger, decimalPaise, paymentState } = require('../billing/calculations');

const DAY_MS = 86400000;
const STATES = ['Unpaid', 'Partially Paid', 'Paid', 'Void'];
const METHODS = Payment.schema.path('method').enumValues;

function readInvoiceFilters(query) {
  if (!query || typeof query !== 'object' || Array.isArray(query) ||
    Object.keys(query).some((key) => !['page', 'limit', 'search', 'paymentStatus', 'from', 'to'].includes(key)) ||
    Object.values(query).some((value) => typeof value !== 'string')) {
    throw new BillingError(400, 'Unsupported patient invoice query parameters.');
  }
  const page = readInteger(query.page, 'page', 1, 10000);
  const limit = readInteger(query.limit, 'limit', 10, 100);
  if (query.search !== undefined && (query.search.length > 80 || /[\x00-\x1f\x7f]/.test(query.search))) {
    throw new BillingError(400, 'Search must be at most 80 printable characters.');
  }
  if (query.paymentStatus !== undefined && !STATES.includes(query.paymentStatus)) {
    throw new BillingError(400, 'Unsupported payment status.');
  }
  const from = readDate(query.from, 'from');
  const to = readDate(query.to, 'to');
  if (from && to && from > to) throw new BillingError(400, 'from must be on or before to.');
  return { page, limit, search: query.search?.trim() ?? '',
    paymentStatus: query.paymentStatus ?? null, from, to };
}

function readPaymentFilters(query) {
  if (!query || typeof query !== 'object' || Array.isArray(query) ||
    Object.keys(query).some((key) => !['page', 'limit', 'method', 'invoiceId', 'receiptNumber', 'from', 'to'].includes(key)) ||
    Object.values(query).some((value) => typeof value !== 'string')) {
    throw new BillingError(400, 'Unsupported patient payment query parameters.');
  }
  const page = readInteger(query.page, 'page', 1, 10000);
  const limit = readInteger(query.limit, 'limit', 10, 100);
  if (query.method !== undefined && !METHODS.includes(query.method)) {
    throw new BillingError(400, 'Unsupported payment method.');
  }
  if (query.invoiceId !== undefined && !mongoose.isObjectIdOrHexString(query.invoiceId)) {
    throw new BillingError(400, 'Invalid invoice ID.');
  }
  if (query.receiptNumber !== undefined &&
      (query.receiptNumber.length > 80 || /[\x00-\x1f\x7f]/.test(query.receiptNumber))) {
    throw new BillingError(400, 'Receipt search must be at most 80 printable characters.');
  }
  const from = readDate(query.from, 'from');
  const to = readDate(query.to, 'to');
  if (from && to && from > to) throw new BillingError(400, 'from must be on or before to.');
  return { page, limit, method: query.method ?? null, invoiceId: query.invoiceId ?? null,
    receiptNumber: query.receiptNumber?.trim() ?? '', from, to };
}

function literalRegex(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

async function patientId(userId, session) {
  const patient = await Patient.findOne({ userId }).select('_id isArchived')
    .session(session).maxTimeMS(5000).lean();
  if (!patient) throw new BillingError(404, 'Patient profile not found.');
  if (patient.isArchived) throw new BillingError(403, 'Patient profile is archived.');
  return patient._id;
}

// Reject malformed or unavailable persisted values before the shared payment
// aggregation converts paise to MongoDB Long/Decimal values.
const validPaise = (field) => ({ $and: [
  { $in: [{ $type: field }, ['int', 'long', 'double', 'decimal']] },
  { $gte: [field, 0] }, { $lte: [field, Number.MAX_SAFE_INTEGER] },
  { $eq: [field, { $trunc: field }] },
] });

async function checkAmounts(owner, session) {
  const [invalidInvoice] = await Invoice.aggregate([
    { $match: { patient: owner } },
    { $match: { $expr: { $not: [validPaise('$totalAmountPaise')] } } },
    { $limit: 1 }, { $project: { _id: 1 } },
  ]).session(session).option({ maxTimeMS: 5000 });
  if (invalidInvoice) throw new BillingError(500, 'A patient invoice has an invalid amount.');
  const [invalidPayment] = await Invoice.aggregate([
    { $match: { patient: owner } },
    { $lookup: { from: Payment.collection.name, localField: '_id', foreignField: 'invoice',
      pipeline: [{ $match: { status: 'Successful' } },
        { $match: { $expr: { $not: [validPaise('$amountPaise')] } } },
        { $limit: 1 }, { $project: { _id: 1 } }], as: 'invalidPayment' } },
    { $match: { 'invalidPayment.0': { $exists: true } } },
    { $limit: 1 }, { $project: { _id: 1 } },
  ]).session(session).option({ maxTimeMS: 5000 });
  if (invalidPayment) throw new BillingError(500, 'A patient payment has an invalid amount.');
}

function paidPaise(value) {
  if (value === undefined || value === null) throw new BillingError(500, 'An invoice payment amount is unavailable.');
  return safeBillingInteger(value);
}

async function patientBillingSummary(userId, session) {
  const owner = await patientId(userId, session);
  await checkAmounts(owner, session);
  const [row] = await Invoice.aggregate([
    { $match: { patient: owner } },
    { $project: { status: 1, totalAmountPaise: 1 } },
    ...paymentSummary,
    { $set: { paymentStatus: paymentState } },
    { $group: { _id: null,
      totalBilledPaise: { $sum: { $cond: [{ $eq: ['$status', 'Issued'] }, decimalPaise('$totalAmountPaise'), 0] } },
      totalPaidPaise: { $sum: '$amountPaidPaise' },
      totalOutstandingPaise: { $sum: { $cond: [{ $eq: ['$status', 'Issued'] },
        { $max: [0, { $subtract: [decimalPaise('$totalAmountPaise'), '$amountPaidPaise'] }] }, 0] } },
      totalInvoices: { $sum: 1 },
      issuedInvoices: { $sum: { $cond: [{ $eq: ['$status', 'Issued'] }, 1, 0] } },
      paidInvoices: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'Paid'] }, 1, 0] } },
      partiallyPaidInvoices: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'Partially Paid'] }, 1, 0] } },
      unpaidInvoices: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'Unpaid'] }, 1, 0] } },
      voidInvoices: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'Void'] }, 1, 0] } },
    } },
  ]).session(session).option({ maxTimeMS: 5000 });
  return { currency: 'INR', totalBilledPaise: safeBillingInteger(row?.totalBilledPaise ?? 0),
    totalPaidPaise: safeBillingInteger(row?.totalPaidPaise ?? 0),
    totalOutstandingPaise: safeBillingInteger(row?.totalOutstandingPaise ?? 0),
    invoiceCounts: { total: safeBillingInteger(row?.totalInvoices ?? 0),
      issued: safeBillingInteger(row?.issuedInvoices ?? 0), void: safeBillingInteger(row?.voidInvoices ?? 0) },
    paymentStatuses: { Paid: safeBillingInteger(row?.paidInvoices ?? 0),
      'Partially Paid': safeBillingInteger(row?.partiallyPaidInvoices ?? 0),
      Unpaid: safeBillingInteger(row?.unpaidInvoices ?? 0), Void: safeBillingInteger(row?.voidInvoices ?? 0) },
  };
}

function safeInvoice(row) {
  const balance = invoiceBalance(row, paidPaise(row.amountPaidPaise));
  return { id: row._id, invoiceNumber: row.invoiceNumber, issuedAt: row.issuedAt,
    doctorName: row.snapshot?.doctorName ?? null,
    departmentName: row.snapshot?.departmentName ?? null,
    currency: row.currency, totalAmountPaise: balance.totalAmountPaise,
    amountPaidPaise: balance.amountPaidPaise,
    outstandingBalancePaise: balance.outstandingBalancePaise,
    paymentStatus: balance.paymentStatus, status: row.status };
}

async function patientInvoices(userId, filters, session) {
  const owner = await patientId(userId, session);
  await checkAmounts(owner, session);
  const match = { patient: owner };
  if (filters.search) match.invoiceNumber = { $regex: literalRegex(filters.search), $options: 'i' };
  if (filters.from || filters.to) match.issuedAt = {
    ...(filters.from ? { $gte: filters.from } : {}),
    ...(filters.to ? { $lt: new Date(filters.to.getTime() + DAY_MS) } : {}),
  };
  const pipeline = [{ $match: match }, { $project: { invoiceNumber: 1, issuedAt: 1,
    snapshot: { doctorName: 1, departmentName: 1 }, currency: 1,
    totalAmountPaise: 1, status: 1 } }, ...paymentSummary];
  if (filters.paymentStatus) pipeline.push({ $match: { $expr: { $eq: [paymentState, filters.paymentStatus] } } });
  pipeline.push({ $facet: {
    count: [{ $count: 'total' }],
    data: [{ $sort: { issuedAt: -1, _id: -1 } },
      { $skip: (filters.page - 1) * filters.limit }, { $limit: filters.limit },
      { $project: { _id: 1, invoiceNumber: 1, issuedAt: 1, snapshot: 1,
        currency: 1, totalAmountPaise: 1, status: 1, amountPaidPaise: 1 } }],
  } });
  const [result] = await Invoice.aggregate(pipeline).session(session).option({ maxTimeMS: 5000 });
  const total = safeBillingInteger(result?.count?.[0]?.total ?? 0);
  return { filters: { search: filters.search, paymentStatus: filters.paymentStatus,
    from: filters.from?.toISOString().slice(0, 10) ?? null,
    to: filters.to?.toISOString().slice(0, 10) ?? null, timezone: 'UTC' },
    data: (result?.data ?? []).map(safeInvoice),
    pagination: { page: filters.page, limit: filters.limit, total,
      totalPages: Math.ceil(total / filters.limit) } };
}

function safeInvoiceDetail(row) {
  return { ...safeInvoice(row),
    snapshot: { patientName: row.snapshot.patientName, doctorName: row.snapshot.doctorName,
      departmentName: row.snapshot.departmentName,
      appointmentDate: row.snapshot.appointmentDate },
    lineItems: row.lineItems.map((item) => ({ type: item.type,
      description: item.description, amountPaise: item.amountPaise })),
  };
}

async function patientInvoiceDetail(userId, invoiceId, session) {
  const owner = await patientId(userId, session);
  const [row] = await Invoice.aggregate([
    { $match: { _id: new mongoose.Types.ObjectId(invoiceId), patient: owner } },
    { $project: { invoiceNumber: 1, issuedAt: 1, snapshot: 1, lineItems: 1,
      currency: 1, totalAmountPaise: 1, status: 1 } },
    ...paymentSummary,
    { $project: { _id: 1, invoiceNumber: 1, issuedAt: 1, snapshot: 1, lineItems: 1,
      currency: 1, totalAmountPaise: 1, status: 1, amountPaidPaise: 1 } },
  ]).session(session).option({ maxTimeMS: 5000 });
  if (!row) throw new BillingError(404, 'Invoice not found.');
  await checkAmounts(owner, session);
  return safeInvoiceDetail(row);
}

function paymentJoin(owner) {
  return [{ $lookup: { from: Invoice.collection.name, localField: 'invoice', foreignField: '_id',
    pipeline: [{ $match: { patient: owner } },
      { $project: { _id: 1, invoiceNumber: 1, status: 1 } }], as: 'ownedInvoice' } },
  { $unwind: '$ownedInvoice' }];
}

function safePayment(row) {
  return { id: row._id, receiptNumber: row.receiptNumber,
    invoice: { id: row.ownedInvoice._id, invoiceNumber: row.ownedInvoice.invoiceNumber },
    currency: row.currency, amountPaise: safeBillingInteger(row.amountPaise),
    method: row.method, paymentDate: row.paymentDate };
}

async function patientPayments(userId, filters, session) {
  const owner = await patientId(userId, session);
  await checkAmounts(owner, session);
  const match = { status: 'Successful' };
  if (filters.method) match.method = filters.method;
  if (filters.invoiceId) match.invoice = new mongoose.Types.ObjectId(filters.invoiceId);
  if (filters.receiptNumber) match.receiptNumber = { $regex: literalRegex(filters.receiptNumber), $options: 'i' };
  if (filters.from || filters.to) match.paymentDate = {
    ...(filters.from ? { $gte: filters.from } : {}),
    ...(filters.to ? { $lt: new Date(filters.to.getTime() + DAY_MS) } : {}),
  };
  const [result] = await Payment.aggregate([
    { $match: match }, ...paymentJoin(owner),
    { $facet: { count: [{ $count: 'total' }], data: [
      { $sort: { paymentDate: -1, _id: -1 } },
      { $skip: (filters.page - 1) * filters.limit }, { $limit: filters.limit },
      { $project: { _id: 1, receiptNumber: 1, ownedInvoice: 1, currency: 1,
        amountPaise: 1, method: 1, paymentDate: 1 } },
    ] } },
  ]).session(session).option({ maxTimeMS: 5000 });
  const total = safeBillingInteger(result?.count?.[0]?.total ?? 0);
  return { filters: { method: filters.method, invoiceId: filters.invoiceId,
    receiptNumber: filters.receiptNumber,
    from: filters.from?.toISOString().slice(0, 10) ?? null,
    to: filters.to?.toISOString().slice(0, 10) ?? null, timezone: 'UTC' },
  data: (result?.data ?? []).map(safePayment),
  pagination: { page: filters.page, limit: filters.limit, total,
    totalPages: Math.ceil(total / filters.limit) } };
}

async function patientPaymentDetail(userId, paymentId, session) {
  const owner = await patientId(userId, session);
  const [row] = await Payment.aggregate([
    { $match: { _id: new mongoose.Types.ObjectId(paymentId), status: 'Successful' } },
    ...paymentJoin(owner),
    { $project: { _id: 1, receiptNumber: 1, ownedInvoice: 1, currency: 1,
      amountPaise: 1, method: 1, paymentDate: 1 } },
  ]).session(session).option({ maxTimeMS: 5000 });
  if (!row) throw new BillingError(404, 'Payment not found.');
  await checkAmounts(owner, session);
  return safePayment(row);
}

module.exports = { readInvoiceFilters, readPaymentFilters, patientBillingSummary,
  patientInvoices, patientInvoiceDetail, patientPayments, patientPaymentDetail };
