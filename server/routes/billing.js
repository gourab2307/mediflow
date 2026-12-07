const { randomUUID } = require('node:crypto');
const express = require('express');
const mongoose = require('mongoose');
const { PDFDocument } = require('pdfkit');
const { registerPdfDownloads } = require('../billing/pdfDownloads');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const Appointment = require('../models/Appointment');
const Patient = require('../models/Patient');
const Doctor = require('../models/Doctor');
const Department = require('../models/Department');
const User = require('../models/User');
const { protect, authorize } = require('../middleware/authMiddleware');

const router = express.Router();
const MAX_PAISE = Number.MAX_SAFE_INTEGER;
const MAX_CHARGES = 20;
const PAYMENT_STATES = ['Unpaid', 'Partially Paid', 'Paid', 'Void'];
const PAYMENT_METHODS = Payment.schema.path('method').enumValues;
const TRANSACTION_OPTIONS = { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } };
const DAY_MS = 86400000;
const DEPARTMENT_LIMIT = 20;
const DASHBOARD_RANGE_ERROR = 'A billing dashboard metric exceeds the supported integer range.';
const rupeeFormat = new Intl.NumberFormat('en-US', {
  useGrouping: false,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

class BillingError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

router.use(protect, authorize('admin'));

function validateFields(value, allowed, message) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some((key) => !allowed.includes(key))) {
    throw new BillingError(400, message);
  }
}

function validateId(value, label) {
  if (!mongoose.isObjectIdOrHexString(value)) {
    throw new BillingError(400, 'Invalid ' + label + ' ID.');
  }
}

function isPaise(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function readCharges(body) {
  validateFields(body, ['appointmentId', 'consultationAmountPaise', 'additionalCharges'],
    'Provide appointmentId, consultationAmountPaise and optional additionalCharges.');
  const { appointmentId, consultationAmountPaise, additionalCharges = [] } = body;
  validateId(appointmentId, 'appointment');

  if (!isPaise(consultationAmountPaise)) {
    throw new BillingError(400, 'Confirm the consultation charge as a non-negative safe integer in paise.');
  }
  if (!Array.isArray(additionalCharges) || additionalCharges.length > MAX_CHARGES) {
    throw new BillingError(400, 'Provide at most ' + MAX_CHARGES + ' additional charges in an array.');
  }

  const lineItems = [{ type: 'Consultation', description: 'Consultation', amountPaise: consultationAmountPaise }];
  let totalAmountPaise = consultationAmountPaise;
  for (const charge of additionalCharges) {
    validateFields(charge, ['description', 'amountPaise'],
      'Each additional charge must contain only description and amountPaise.');
    const description = typeof charge.description === 'string' ? charge.description.trim() : '';
    if (!description || description.length > 200 || !isPaise(charge.amountPaise)) {
      throw new BillingError(400,
        'Additional charges need a description of 1 to 200 characters and a non-negative safe integer in paise.');
    }
    if (charge.amountPaise > MAX_PAISE - totalAmountPaise) {
      throw new BillingError(400, 'The invoice total exceeds the safe integer limit in paise.');
    }
    totalAmountPaise += charge.amountPaise;
    lineItems.push({ type: 'Additional Service', description, amountPaise: charge.amountPaise });
  }

  return { appointmentId, lineItems, totalAmountPaise };
}

function requireJson(req, res, next) {
  const contentType = req.is('application/json');
  if (contentType === null) {
    throw new BillingError(400, 'Provide a JSON billing request body.');
  }
  if (!contentType) {
    throw new BillingError(415, 'Use Content-Type: application/json for billing writes.');
  }
  next();
}

function prepareWriteIndexes(Model, label) {
  let ready;
  return function ensureIndexes() {
    // The schema declarations alone do not guarantee that the unique indexes exist yet.
    if (!ready) {
      ready = Model.createIndexes().catch(() => {
        ready = undefined;
        throw new BillingError(503, label + ' writes are unavailable while billing indexes are being prepared.');
      });
    }
    return ready;
  };
}

const ensureInvoiceIndexes = prepareWriteIndexes(Invoice, 'Invoice');
const ensurePaymentIndexes = prepareWriteIndexes(Payment, 'Payment');

async function insertInvoice(fields) {
  await ensureInvoiceIndexes();

  const issuedAt = new Date();
  const date = issuedAt.toISOString().slice(0, 10).replaceAll('-', '');
  for (let attempt = 0; attempt < 3; attempt++) {
    const invoiceNumber = 'INV-' + date + '-' + randomUUID().replaceAll('-', '').toUpperCase();
    try {
      return await Invoice.create({ ...fields, invoiceNumber, issuedAt });
    } catch (error) {
      if (error.code !== 11000) throw error;
      const conflict = error.keyPattern ?? error.keyValue ?? {};
      if (Object.hasOwn(conflict, 'appointment')) {
        throw new BillingError(409, 'An invoice already exists for this appointment.');
      }
      if (!Object.hasOwn(conflict, 'invoiceNumber')) throw error;
    }
  }
  throw new BillingError(503, 'Unable to allocate an invoice number. Please try again.');
}

const invoiceFields = {
  _id: 1, invoiceNumber: 1, appointment: 1, patient: 1, doctor: 1, department: 1,
  issuedBy: 1, currency: 1, totalAmountPaise: 1, issuedAt: 1, status: 1,
  createdAt: 1, updatedAt: 1,
};

function safeBillingInteger(value, message = 'An invoice balance is outside the supported range.') {
  const amount = Number(value?.toString() ?? 0);
  if (!isPaise(amount)) throw new BillingError(500, message);
  return amount;
}

function invoiceBalance(invoice, paid = invoice.amountPaidPaise) {
  const amountPaidPaise = safeBillingInteger(paid);
  if (!isPaise(invoice.totalAmountPaise)) {
    throw new BillingError(500, 'An invoice balance is outside the supported range.');
  }

  const voided = invoice.status === 'Void';
  return {
    totalAmountPaise: invoice.totalAmountPaise,
    amountPaidPaise,
    outstandingBalancePaise: voided ? 0 : Math.max(0, invoice.totalAmountPaise - amountPaidPaise),
    paymentStatus: voided ? 'Void'
      : amountPaidPaise >= invoice.totalAmountPaise ? 'Paid'
        : amountPaidPaise > 0 ? 'Partially Paid' : 'Unpaid',
  };
}

function invoiceResponse(invoice) {
  const data = {};
  for (const field of Object.keys(invoiceFields)) data[field] = invoice[field];
  const { patientName, doctorName, departmentName, appointmentDate } = invoice.snapshot;
  return {
    ...data,
    snapshot: { patientName, doctorName, departmentName, appointmentDate },
    lineItems: invoice.lineItems.map(({ type, description, amountPaise }) => ({ type, description, amountPaise })),
    ...invoiceBalance(invoice),
  };
}

const jsonBody = express.json({ limit: '16kb', inflate: false });

router.post('/invoices', requireJson, jsonBody, async (req, res) => {
  const { appointmentId, lineItems, totalAmountPaise } = readCharges(req.body);
  const appointment = await Appointment.findById(appointmentId)
    .select('patient doctor department appointmentDate status')
    .populate([
      { path: 'patient', select: 'name' },
      { path: 'doctor', select: 'name' },
      { path: 'department', select: 'name' },
    ])
    .lean();

  if (!appointment) throw new BillingError(404, 'Appointment not found.');
  if (appointment.status !== 'Completed') {
    throw new BillingError(409, 'Only completed appointments can be invoiced.');
  }
  if (await Invoice.exists({ appointment: appointment._id })) {
    throw new BillingError(409, 'An invoice already exists for this appointment.');
  }

  const { patient, doctor, department, appointmentDate } = appointment;
  if ([patient, doctor, department].some((party) => typeof party?.name !== 'string' || !party.name.trim())) {
    throw new BillingError(409, 'The appointment is missing billing details for its patient, doctor or department.');
  }

  const invoice = await insertInvoice({
    appointment: appointment._id,
    patient: patient._id,
    doctor: doctor._id,
    department: department._id,
    issuedBy: req.user._id,
    snapshot: {
      patientName: patient.name,
      doctorName: doctor.name,
      departmentName: department.name,
      appointmentDate,
    },
    lineItems,
    totalAmountPaise,
  });

  return res.status(201).json({ success: true, message: 'Invoice issued successfully.', data: invoiceResponse(invoice) });
});

function readInteger(value, name, fallback, max) {
  if (value === undefined) return fallback;
  const parsed = typeof value === 'string' && /^\d{1,5}$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) {
    throw new BillingError(400, name + ' must be an integer from 1 to ' + max + '.');
  }
  return parsed;
}

function readPagination(query) {
  return {
    page: readInteger(query.page, 'page', 1, 10000),
    limit: readInteger(query.limit, 'limit', 20, 100),
  };
}

function readListOptions(query, extraFields = []) {
  validateFields(query, ['page', 'limit', 'search', ...extraFields], 'An unsupported query parameter was provided.');
  const { search = '' } = query;
  if (typeof search !== 'string' || search.length > 100) {
    throw new BillingError(400, 'Search must be a string of at most 100 characters.');
  }
  const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return {
    ...readPagination(query),
    search: escaped ? new RegExp(escaped, 'i') : null,
  };
}

function readDate(value, label) {
  if (value === undefined) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new BillingError(400, label + ' must be a valid date in YYYY-MM-DD format.');
  }
  const date = new Date(value + 'T00:00:00.000Z');
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new BillingError(400, label + ' must be a valid date in YYYY-MM-DD format.');
  }
  return date;
}

function pageFacet({ page, limit }, sort, dataStages = []) {
  return {
    $facet: {
      data: [{ $sort: sort }, { $skip: (page - 1) * limit }, { $limit: limit }, ...dataStages],
      count: [{ $count: 'total' }],
    },
  };
}

function pageResponse(result, { page, limit }, map) {
  const data = (result?.data ?? []).map(map);
  const total = result?.count?.[0]?.total ?? 0;
  return {
    count: data.length,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    data,
  };
}

function sendPage(res, result, options, map) {
  return res.status(200).json({ success: true, ...pageResponse(result, options, map) });
}

// Convert integer paise through Long before summing in Decimal to retain exact values.
function decimalPaise(field) {
  return { $toDecimal: { $toLong: field } };
}

const sumSuccessfulPayments = [
  { $match: { status: 'Successful' } },
  { $group: { _id: null, paid: { $sum: decimalPaise('$amountPaise') } } },
];

const paymentSummary = [
  {
    $lookup: {
      from: Payment.collection.name, localField: '_id', foreignField: 'invoice', as: 'payments',
      pipeline: sumSuccessfulPayments,
    },
  },
  { $set: { amountPaidPaise: { $ifNull: [{ $arrayElemAt: ['$payments.paid', 0] }, 0] } } },
];

const paymentState = {
  $switch: {
    branches: [
      { case: { $eq: ['$status', 'Void'] }, then: 'Void' },
      { case: { $gte: ['$amountPaidPaise', { $toLong: '$totalAmountPaise' }] }, then: 'Paid' },
      { case: { $gt: ['$amountPaidPaise', 0] }, then: 'Partially Paid' },
    ],
    default: 'Unpaid',
  },
};
const invoiceResultProjection = {
  $project: {
    ...invoiceFields, amountPaidPaise: 1,
    'snapshot.patientName': 1, 'snapshot.doctorName': 1, 'snapshot.departmentName': 1, 'snapshot.appointmentDate': 1,
    'lineItems.type': 1, 'lineItems.description': 1, 'lineItems.amountPaise': 1,
  },
};

router.get('/invoices', async (req, res) => {
  const options = readListOptions(req.query, ['paymentStatus', 'from', 'to']);
  const { paymentStatus, from, to } = req.query;
  if (paymentStatus !== undefined && !PAYMENT_STATES.includes(paymentStatus)) {
    throw new BillingError(400, 'Use paymentStatus=Unpaid, Partially Paid, Paid or Void.');
  }
  const start = readDate(from, 'from');
  const end = readDate(to, 'to');
  if (start && end && start > end) throw new BillingError(400, 'from must be on or before to.');

  const filter = {};
  if (options.search) {
    filter.$or = ['invoiceNumber', 'snapshot.patientName', 'snapshot.doctorName', 'snapshot.departmentName']
      .map((field) => ({ [field]: options.search }));
  }
  if (start || end) {
    filter.issuedAt = {
      ...(start ? { $gte: start } : {}),
      ...(end ? { $lt: new Date(end.getTime() + DAY_MS) } : {}),
    };
  }

  const pipeline = [{ $match: filter }];
  let pageStages = [...paymentSummary, invoiceResultProjection];
  if (paymentStatus !== undefined) {
    pipeline.push(...paymentSummary, { $match: { $expr: { $eq: [paymentState, paymentStatus] } } });
    pageStages = [invoiceResultProjection];
  }
  pipeline.push(pageFacet(options, { issuedAt: -1, _id: -1 }, pageStages));
  const [result] = await Invoice.aggregate(pipeline);
  return sendPage(res, result, options, invoiceResponse);
});

router.get('/invoices/:id', async (req, res) => {
  validateId(req.params.id, 'invoice');
  const [invoice] = await Invoice.aggregate([
    { $match: { _id: new mongoose.Types.ObjectId(req.params.id) } },
    ...paymentSummary,
    invoiceResultProjection,
  ]);
  if (!invoice) throw new BillingError(404, 'Invoice not found.');
  return res.status(200).json({ success: true, data: invoiceResponse(invoice) });
});

function optionalPaymentText(value, label, limit) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length > limit) {
    throw new BillingError(400, label + ' must be text of at most ' + limit + ' characters.');
  }
  return value.trim() || undefined;
}

function readPaymentDate(value, now) {
  if (value === undefined) return undefined;
  const validFormat = typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{3})?Z)?$/.test(value);
  if (!validFormat) {
    throw new BillingError(400, 'paymentDate must be YYYY-MM-DD or an ISO timestamp in UTC.');
  }
  const day = readDate(value.slice(0, 10), 'paymentDate');
  const date = value.length === 10 ? day : new Date(value);
  if (Number.isNaN(date.getTime())) throw new BillingError(400, 'paymentDate must be a valid UTC date.');
  if (date > now) throw new BillingError(400, 'paymentDate cannot be in the future.');
  return date;
}

function readPayment(body, now) {
  validateFields(body, ['amountPaise', 'method', 'transactionReference', 'paymentDate', 'remarks', 'idempotencyKey'],
    'Provide amountPaise, method, idempotencyKey and any optional payment details.');
  if (!isPaise(body.amountPaise) || body.amountPaise === 0) {
    throw new BillingError(400, 'amountPaise must be a positive safe integer.');
  }
  if (!PAYMENT_METHODS.includes(body.method)) {
    throw new BillingError(400, 'Use Cash, UPI, Card or Bank Transfer as the payment method.');
  }
  const idempotencyKey = optionalPaymentText(body.idempotencyKey, 'idempotencyKey', 128);
  if (!idempotencyKey) throw new BillingError(400, 'An idempotencyKey is required for every payment.');

  return {
    amountPaise: body.amountPaise,
    method: body.method,
    idempotencyKey,
    transactionReference: optionalPaymentText(body.transactionReference, 'transactionReference', 120),
    paymentDate: readPaymentDate(body.paymentDate, now),
    remarks: optionalPaymentText(body.remarks, 'remarks', 500),
  };
}

function assertMatchingPayment(existing, details) {
  // Omitting the date on a retry means reuse the original date, including a server default.
  if (
    existing.amountPaise !== details.amountPaise ||
    existing.method !== details.method ||
    (existing.transactionReference?.trim() || undefined) !== details.transactionReference ||
    (existing.remarks?.trim() || undefined) !== details.remarks ||
    (details.paymentDate && existing.paymentDate.getTime() !== details.paymentDate.getTime())
  ) {
    throw new BillingError(409, 'This idempotency key was already used with different payment details.');
  }
}

function paymentResponse(payment, recorder) {
  const { _id, receiptNumber, amountPaise, currency, method, status, paymentDate } = payment;
  return {
    _id, receiptNumber, amountPaise, currency, method, status, paymentDate,
    transactionReference: payment.transactionReference ?? null,
    remarks: payment.remarks ?? null,
    recordedBy: { _id: payment.recordedBy, name: recorder?.name ?? null },
  };
}

function paymentInvoiceSummary(invoice, amountPaidPaise) {
  return {
    invoiceId: invoice._id,
    invoiceNumber: invoice.invoiceNumber,
    currency: invoice.currency,
    ...invoiceBalance(invoice, amountPaidPaise),
  };
}

async function readPaidAmount(invoiceId, session) {
  const [result] = await Payment.aggregate([
    { $match: { invoice: invoiceId } },
    ...sumSuccessfulPayments,
  ]).session(session);
  return safeBillingInteger(result?.paid);
}

async function transactPayment(invoiceId, details, admin, now, receiptNumber, session) {
  const invoice = await Invoice.findById(invoiceId)
    .select('invoiceNumber currency status totalAmountPaise paymentVersion')
    .session(session).lean();
  if (!invoice) throw new BillingError(404, 'Invoice not found.');

  const existing = await Payment.findOne({ invoice: invoiceId, idempotencyKey: details.idempotencyKey })
    .session(session).lean();
  if (existing) {
    assertMatchingPayment(existing, details);
    const recorder = await User.findById(existing.recordedBy).select('name').session(session).lean();
    const paid = await readPaidAmount(invoiceId, session);
    return {
      payment: paymentResponse(existing, recorder),
      invoiceSummary: paymentInvoiceSummary(invoice, paid),
      replayed: true,
    };
  }

  if (invoice.status !== 'Issued') throw new BillingError(409, 'Payments can only be recorded against issued invoices.');
  const { paymentVersion = 0 } = invoice;
  if (!isPaise(paymentVersion) || paymentVersion >= MAX_PAISE) {
    throw new BillingError(409, 'The invoice payment version is invalid or has reached its limit.');
  }

  // Every new payment writes to this same invoice before reading the balance.
  const lock = await Invoice.updateOne(
    { _id: invoiceId, status: 'Issued' },
    { $inc: { paymentVersion: 1 } },
    { session }
  );
  if (lock.matchedCount !== 1) throw new BillingError(409, 'The invoice is no longer available for payment.');
  const paid = await readPaidAmount(invoiceId, session);
  const balance = invoiceBalance(invoice, paid).outstandingBalancePaise;
  if (balance === 0) throw new BillingError(409, 'This invoice is already fully paid.');
  if (details.amountPaise > balance) throw new BillingError(409, 'The payment exceeds the outstanding invoice balance.');

  const [payment] = await Payment.create([{
    ...details,
    invoice: invoiceId,
    receiptNumber,
    paymentDate: details.paymentDate ?? now,
    recordedBy: admin._id,
  }], { session });
  return {
    payment: paymentResponse(payment, admin),
    invoiceSummary: paymentInvoiceSummary(invoice, paid + details.amountPaise),
    replayed: false,
  };
}

async function recordPayment(invoiceId, details, admin, now) {
  await ensurePaymentIndexes();
  const date = now.toISOString().slice(0, 10).replaceAll('-', '');
  let receiptCollisions = 0;
  let retriedKey = false;
  while (receiptCollisions < 3) {
    const receiptNumber = 'REC-' + date + '-' + randomUUID().replaceAll('-', '').toUpperCase();
    try {
      return await mongoose.connection.transaction((session) =>
        transactPayment(invoiceId, details, admin, now, receiptNumber, session), TRANSACTION_OPTIONS);
    } catch (error) {
      if (error.code !== 11000) throw error;
      const conflict = error.keyPattern ?? error.keyValue ?? {};
      if (Object.hasOwn(conflict, 'idempotencyKey')) {
        // A duplicate key aborts the transaction. Resolve it using a fresh snapshot.
        if (retriedKey) throw new BillingError(409, 'This payment key is already in use. Retry with the same key.');
        retriedKey = true;
      } else if (Object.hasOwn(conflict, 'receiptNumber')) {
        receiptCollisions++;
      } else {
        throw error;
      }
    }
  }
  throw new BillingError(503, 'Unable to allocate a receipt number. Please try again.');
}

router.post('/invoices/:id/payments', requireJson, jsonBody, async (req, res) => {
  validateId(req.params.id, 'invoice');
  const now = new Date();
  const details = readPayment(req.body, now);
  const data = await recordPayment(new mongoose.Types.ObjectId(req.params.id), details, req.user, now);
  return res.status(data.replayed ? 200 : 201).json({
    success: true,
    message: data.replayed ? 'Existing payment returned.' : 'Payment recorded successfully.',
    data,
  });
});

router.get('/invoices/:id/payments', async (req, res) => {
  validateId(req.params.id, 'invoice');
  validateFields(req.query, ['page', 'limit'], 'Payment history supports only page and limit.');
  const options = readPagination(req.query);
  const { $facet } = pageFacet(options, { paymentDate: -1, _id: -1 }, [
    {
      $project: {
        receiptNumber: 1, amountPaise: 1, currency: 1, method: 1, status: 1,
        paymentDate: 1, transactionReference: 1, remarks: 1, recordedBy: 1,
      },
    },
    {
      $lookup: {
        from: User.collection.name, localField: 'recordedBy', foreignField: '_id', as: 'recorder',
        pipeline: [{ $project: { name: 1 } }],
      },
    },
  ]);

  const [invoice] = await Invoice.aggregate([
    { $match: { _id: new mongoose.Types.ObjectId(req.params.id) } },
    { $project: { invoiceNumber: 1, currency: 1, totalAmountPaise: 1, status: 1 } },
    {
      $lookup: {
        from: Payment.collection.name, localField: '_id', foreignField: 'invoice', as: 'history',
        pipeline: [{ $facet: { ...$facet, balance: sumSuccessfulPayments } }],
      },
    },
  ]).readConcern('snapshot');
  if (!invoice) throw new BillingError(404, 'Invoice not found.');

  const history = invoice.history[0];
  return res.status(200).json({
    success: true,
    invoiceSummary: paymentInvoiceSummary(invoice, history?.balance[0]?.paid),
    ...pageResponse(history, options, (payment) => paymentResponse(payment, payment.recorder[0])),
  });
});

function lookupParty(model, field, projection) {
  return [
    {
      $lookup: {
        from: model.collection.name, localField: field, foreignField: '_id', as: field,
        pipeline: [{ $project: projection }],
      },
    },
    { $unwind: '$' + field },
  ];
}

function eligibleResponse(appointment) {
  const { doctor, ...fields } = appointment;
  const fee = doctor.consultationFee;
  const suggested = Number.isFinite(fee) && fee >= 0 ? Number(rupeeFormat.format(fee).replace('.', '')) : null;
  return {
    ...fields,
    doctor: { _id: doctor._id, name: doctor.name },
    suggestedConsultationAmountPaise: isPaise(suggested) ? suggested : null,
  };
}

function eligibleAppointmentsPipeline() {
  return [
    { $match: { status: 'Completed' } },
    { $project: { patient: 1, doctor: 1, department: 1, appointmentDate: 1, startTime: 1, endTime: 1, type: 1 } },
    {
      $lookup: {
        from: Invoice.collection.name, localField: '_id', foreignField: 'appointment', as: 'existingInvoice',
        pipeline: [{ $project: { _id: 1 } }, { $limit: 1 }],
      },
    },
    { $match: { 'existingInvoice.0': { $exists: false } } },
    ...lookupParty(Patient, 'patient', { name: 1 }),
    ...lookupParty(Doctor, 'doctor', { name: 1, consultationFee: 1 }),
    ...lookupParty(Department, 'department', { name: 1 }),
  ];
}

router.get('/eligible-appointments', async (req, res) => {
  const options = readListOptions(req.query);
  const pipeline = eligibleAppointmentsPipeline();
  if (options.search) {
    const fields = ['patient.name', 'doctor.name', 'department.name'];
    const matches = fields.map((field) => ({ [field]: options.search }));
    if (mongoose.isObjectIdOrHexString(req.query.search.trim())) {
      matches.push({ _id: new mongoose.Types.ObjectId(req.query.search.trim()) });
    }
    pipeline.push({ $match: { $or: matches } });
  }
  pipeline.push(pageFacet(options, { appointmentDate: -1, startTime: -1, _id: -1 }, [
    { $project: { existingInvoice: 0 } },
  ]));
  const [result] = await Appointment.aggregate(pipeline);
  return sendPage(res, result, options, eligibleResponse);
});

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

router.get('/summary', async (req, res) => {
  validateFields(req.query, [], 'The billing summary does not accept query parameters.');

  const data = await mongoose.connection.transaction(async (session) => {
    const [invoice] = await Invoice.aggregate([
      { $project: { status: 1, totalAmountPaise: 1 } },
      ...paymentSummary,
      { $set: { billedPaise: decimalPaise('$totalAmountPaise'), paymentStatus: paymentState } },
      invoiceMetrics,
    ]).session(session);
    const [payment] = await Payment.aggregate([
      { $match: { status: 'Successful' } },
      { $group: { _id: null, totalCollectedPaise: { $sum: decimalPaise('$amountPaise') }, successfulPaymentCount: { $sum: 1 } } },
    ]).session(session);
    const [eligible] = await Appointment.aggregate([
      ...eligibleAppointmentsPipeline(), { $count: 'total' },
    ]).session(session);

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
      eligibleCompletedAppointments: dashboardInteger(eligible?.total),
    };
  }, TRANSACTION_OPTIONS);

  return res.status(200).json({ success: true, data });
});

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

router.get('/analytics', async (req, res) => {
  const range = readAnalyticsRange(req.query);
  const data = await mongoose.connection.transaction(async (session) => {
    const [invoices] = await Invoice.aggregate(invoiceAnalyticsPipeline(range)).session(session);
    const [payments] = await Payment.aggregate(paymentAnalyticsPipeline(range)).session(session);
    return analyticsResponse(range, invoices, payments);
  }, TRANSACTION_OPTIONS);
  return res.status(200).json({ success: true, data });
});

registerPdfDownloads(router, { PDFDocument, BillingError, validateId, invoiceBalance });

router.use((error, req, res, next) => {
  if (res.headersSent) return next(error);

  if (error instanceof BillingError) {
    return res.status(error.status).json({ success: false, message: error.message });
  }
  if (error.type === 'entity.too.large') {
    return res.status(413).json({ success: false, message: 'Billing requests are limited to 16 KB.' });
  }
  if (error.type === 'entity.parse.failed' || error.type === 'request.size.invalid' || error.type === 'request.aborted') {
    return res.status(400).json({ success: false, message: 'Provide a valid JSON billing request.' });
  }
  if (error.type === 'encoding.unsupported' || error.type === 'charset.unsupported') {
    return res.status(415).json({ success: false, message: 'The request encoding is not supported.' });
  }
  if (error.hasErrorLabel?.('TransientTransactionError') || error.hasErrorLabel?.('UnknownTransactionCommitResult')) {
    const message = req.method === 'POST' && req.path.endsWith('/payments')
      ? 'The payment outcome is unavailable. Retry with the same idempotency key.'
      : 'Billing is temporarily unavailable. Please try again.';
    return res.status(503).json({ success: false, message });
  }
  if (['MongoServerSelectionError', 'MongooseServerSelectionError', 'MongoNetworkError'].includes(error.name)) {
    return res.status(503).json({ success: false, message: 'Billing is temporarily unavailable. Please try again.' });
  }

  console.error('Billing request failed.');
  return res.status(500).json({ success: false, message: 'Unable to complete the billing request.' });
});

module.exports = router;
