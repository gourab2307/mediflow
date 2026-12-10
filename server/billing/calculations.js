const Payment = require('../models/Payment');

class BillingError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}


function validateFields(value, allowed, message) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some((key) => !allowed.includes(key))) {
    throw new BillingError(400, message);
  }
}


function isPaise(value) {
  return Number.isSafeInteger(value) && value >= 0;
}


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


function readInteger(value, name, fallback, max) {
  if (value === undefined) return fallback;
  const parsed = typeof value === 'string' && /^\d{1,5}$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) {
    throw new BillingError(400, name + ' must be an integer from 1 to ' + max + '.');
  }
  return parsed;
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

module.exports = { BillingError, validateFields, isPaise, safeBillingInteger, invoiceBalance, readInteger, readDate, decimalPaise, sumSuccessfulPayments, paymentSummary, paymentState };
