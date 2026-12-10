const { BillingError, validateFields, isPaise, safeBillingInteger, invoiceBalance, readInteger, readDate,
  sumSuccessfulPayments, paymentSummary, paymentState } = require('../billing/calculations');
const { eligibleAppointmentsPipeline } = require('../billing/eligibleAppointments');
const { billingSummary, billingAnalytics, readAnalyticsRange } = require('../billing/analytics');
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
const { recordMutation } = require('../activity/recordMutation');
const { readHospitalIssuer } = require('../settings/hospitalIssuer');

const router = express.Router();
const MAX_PAISE = Number.MAX_SAFE_INTEGER;
const MAX_CHARGES = 20;
const PAYMENT_STATES = ['Unpaid', 'Partially Paid', 'Paid', 'Void'];
const PAYMENT_METHODS = Payment.schema.path('method').enumValues;
const TRANSACTION_OPTIONS = { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } };
const DAY_MS = 86400000;
const rupeeFormat = new Intl.NumberFormat('en-US', {
  useGrouping: false,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

router.use(protect, authorize('admin'));

function validateId(value, label) {
  if (!mongoose.isObjectIdOrHexString(value)) {
    throw new BillingError(400, 'Invalid ' + label + ' ID.');
  }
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

async function insertInvoice(fields, actor) {
  await ensureInvoiceIndexes();

  const issuedAt = new Date();
  const date = issuedAt.toISOString().slice(0, 10).replaceAll('-', '');
  for (let attempt = 0; attempt < 3; attempt++) {
    const invoiceNumber = 'INV-' + date + '-' + randomUUID().replaceAll('-', '').toUpperCase();
    try {
      return await mongoose.connection.transaction(async (session) => {
        const issuerSnapshot = await readHospitalIssuer(session);
        const [invoice] = await Invoice.create([{ ...fields, invoiceNumber, issuedAt,
          issuedByName: actor.name, issuerSnapshot }], { session });
        await recordMutation(actor, 'Billing', 'InvoiceIssue', 'Invoice', invoice._id, session);
        return invoice;
      }, TRANSACTION_OPTIONS);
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
  }, req.user);

  return res.status(201).json({ success: true, message: 'Invoice issued successfully.', data: invoiceResponse(invoice) });
});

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
    recordedByName: admin.name,
    issuerSnapshot: await readHospitalIssuer(session),
  }], { session });
  await recordMutation(admin, 'Billing', 'PaymentRecord', 'Payment', payment._id, session);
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

router.get('/summary', async (req, res) => {
  validateFields(req.query, [], 'The billing summary does not accept query parameters.');
  const data = await mongoose.connection.transaction((session) => billingSummary(session), TRANSACTION_OPTIONS);
  return res.status(200).json({ success: true, data });
});

router.get('/analytics', async (req, res) => {
  const range = readAnalyticsRange(req.query);
  const data = await mongoose.connection.transaction((session) => billingAnalytics(range, session), TRANSACTION_OPTIONS);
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
