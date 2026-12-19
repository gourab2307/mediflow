const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const User = require('../models/User');

const MAX_PDF_PAYMENTS = 500;
const MAX_PDF_ITEMS = 100;
const PDF_QUERY_MS = 5000;

const snapshotFields = {
  invoiceNumber: 1,
  'snapshot.patientName': 1,
  'snapshot.departmentName': 1,
  'snapshot.appointmentDate': 1,
};

async function readInvoicePdf(invoiceId, patientId = null) {
  const [invoice] = await Invoice.aggregate([
    { $match: { _id: invoiceId, ...(patientId ? { patient: patientId } : {}) } },
    {
      $project: {
        ...snapshotFields,
        'snapshot.doctorName': 1,
        issuedAt: 1, status: 1, totalAmountPaise: 1, issuedByName: 1, issuerSnapshot: 1,
        lineItems: {
          $slice: [{
            $map: {
              input: '$lineItems',
              as: 'item',
              in: { description: '$$item.description', amountPaise: '$$item.amountPaise' },
            },
          }, MAX_PDF_ITEMS + 1],
        },
      },
    },
    {
      $lookup: {
        from: Payment.collection.name,
        localField: '_id',
        foreignField: 'invoice',
        as: 'history',
        pipeline: [
          { $sort: { paymentDate: -1, _id: -1 } },
          { $limit: MAX_PDF_PAYMENTS + 1 },
          { $project: { _id: 0, receiptNumber: 1, paymentDate: 1, amountPaise: 1, method: 1, status: 1 } },
        ],
      },
    },
  ]).readConcern('snapshot').option({ maxTimeMS: PDF_QUERY_MS });
  return invoice;
}

async function readReceiptPdf(invoiceId, paymentId, patientId = null) {
  const [invoice] = await Invoice.aggregate([
    { $match: { _id: invoiceId, ...(patientId ? { patient: patientId } : {}) } },
    { $project: { ...snapshotFields, issuerSnapshot: 1 } },
    {
      $lookup: {
        from: Payment.collection.name,
        localField: '_id',
        foreignField: 'invoice',
        as: 'payment',
        pipeline: [
          { $match: { _id: paymentId } },
          {
            $project: {
              _id: 0, receiptNumber: 1, paymentDate: 1, amountPaise: 1,
              currency: 1, method: 1, status: 1, transactionReference: 1, remarks: 1, recordedBy: 1,
              recordedByName: 1, issuerSnapshot: 1,
            },
          },
          {
            $lookup: {
              from: User.collection.name,
              localField: 'recordedBy',
              foreignField: '_id',
              as: 'recorder',
              pipeline: [{ $project: { _id: 0, name: 1 } }],
            },
          },
          { $set: { recorder: { $arrayElemAt: ['$recorder', 0] } } },
          { $unset: 'recordedBy' },
        ],
      },
    },
    { $set: { payment: { $arrayElemAt: ['$payment', 0] } } },
  ]).readConcern('snapshot').option({ maxTimeMS: PDF_QUERY_MS });
  return invoice;
}

module.exports = { readInvoicePdf, readReceiptPdf, MAX_PDF_PAYMENTS, MAX_PDF_ITEMS };
