// Aggregate-only extensions reuse the authoritative Billing integer-paise conversion.
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const Doctor = require('../models/Doctor');
const Department = require('../models/Department');
const { BillingError, decimalPaise } = require('./calculations');
const { dashboardInteger, runAggregate } = require('./analytics');
const LIMIT = 20;
const objectId = (field) => ({ $eq: [{ $type: field }, 'objectId'] });
const safeMoney = (field) => ({ $cond: [{ $in: [{ $type: field }, ['int', 'long', 'double']] },
  { $and: [{ $gte: [field, 0] }, { $lte: [field, Number.MAX_SAFE_INTEGER] }, { $eq: [field, { $trunc: field }] }] }, false] });

async function assertReportingMoney(session, options) {
  for (const [Model, field, filter] of [[Invoice, '$totalAmountPaise', {}], [Payment, '$amountPaise', { status: 'Successful' }]]) {
    const invalid = Model === Payment ? { $or: [{ $not: [safeMoney(field)] }, { $lte: [field, 0] }] } : { $not: [safeMoney(field)] };
    const rows = await runAggregate(Model, [{ $match: filter }, { $match: { $expr: invalid } }, { $limit: 1 }, { $project: { _id: 1 } }], session, options);
    if (rows.length) throw new BillingError(500, 'Financial analytics is unavailable because recorded monetary values are incomplete or invalid.');
  }
}
function attributionStages(collection, reference, name, date, amount) {
  const totals = { _id: null, groups: { $sum: 1 }, amountPaise: { $sum: '$amountPaise' }, count: { $sum: '$count' } };
  return [
    { $sort: { [date]: -1, _id: -1 } },
    { $group: { _id: { $cond: [objectId(reference), reference, null] },
      name: { $first: { $cond: [{ $eq: [{ $type: name }, 'string'] }, { $substrCP: [name, 0, 160] }, null] } },
      amountPaise: { $sum: decimalPaise(amount) }, count: { $sum: 1 } } },
    { $lookup: { from: collection, localField: '_id', foreignField: '_id', as: 'directory', pipeline: [{ $project: { _id: 1 } }] } },
    { $set: { directoryId: { $arrayElemAt: ['$directory._id', 0] } } },
    { $facet: {
      rows: [{ $sort: { amountPaise: -1, _id: 1 } }, { $limit: LIMIT }],
      omitted: [{ $sort: { amountPaise: -1, _id: 1 } }, { $skip: LIMIT }, { $group: totals }],
      summary: [{ $group: { ...totals,
        missingReferenceCount: { $sum: { $cond: [objectId('$_id'), 0, '$count'] } },
        danglingReferenceCount: { $sum: { $cond: [{ $and: [objectId('$_id'), { $not: [objectId('$directoryId')] }] }, '$count', 0] } },
      } }],
    } },
  ];
}
function attributionResponse(result, dimension) {
  const summary = result.summary[0];
  const omitted = result.omitted[0];
  const rows = result.rows.map((row) => ({ id: row._id?.toString() ?? null,
    name: row.name?.trim() || (row._id ? 'Unknown ' + dimension : 'Unattributed'),
    attribution: row._id ? row.directoryId ? 'historicalReference' : 'danglingReference' : 'missingOrInvalidReference',
    amountPaise: dashboardInteger(row.amountPaise), count: dashboardInteger(row.count) }));
  const other = omitted ? { amountPaise: dashboardInteger(omitted.amountPaise), count: dashboardInteger(omitted.count) } : null;
  const totalAmountPaise = dashboardInteger(summary?.amountPaise);
  const shown = rows.reduce((sum, row) => sum + BigInt(row.amountPaise), BigInt(other?.amountPaise ?? 0));
  if (shown !== BigInt(totalAmountPaise)) throw new BillingError(500, 'Financial attribution does not reconcile.');
  return { rows, other, totalAmountPaise, ranking: { limit: LIMIT, totalGroups: dashboardInteger(summary?.groups), returnedGroups: rows.length,
    omittedGroups: dashboardInteger(omitted?.groups), order: 'amount descending, reference ascending',
    names: 'Snapshot name on latest contributing invoice/payment, limited to 160 Unicode characters' },
  dataQuality: { missingReferenceCount: dashboardInteger(summary?.missingReferenceCount), danglingReferenceCount: dashboardInteger(summary?.danglingReferenceCount) } };
}
async function financialAttribution(range, session, options) {
  const result = {};
  for (const [dimension, Model] of [['doctor', Doctor], ['department', Department]]) {
    const [billed] = await runAggregate(Invoice, [{ $match: { issuedAt: range.filter, status: 'Issued' } },
      ...attributionStages(Model.collection.name, '$' + dimension, '$snapshot.' + dimension + 'Name', 'issuedAt', '$totalAmountPaise')], session, options);
    const [collected] = await runAggregate(Payment, [{ $match: { status: 'Successful', paymentDate: range.filter } },
      { $lookup: { from: Invoice.collection.name, localField: 'invoice', foreignField: '_id', as: 'linkedInvoice',
        pipeline: [{ $project: { [dimension]: 1, ['snapshot.' + dimension + 'Name']: 1 } }] } },
      { $unwind: { path: '$linkedInvoice', preserveNullAndEmptyArrays: true } },
      ...attributionStages(Model.collection.name, '$linkedInvoice.' + dimension, '$linkedInvoice.snapshot.' + dimension + 'Name', 'paymentDate', '$amountPaise')], session, options);
    result['billedBy' + dimension[0].toUpperCase() + dimension.slice(1)] = attributionResponse(billed, dimension);
    result['collectedBy' + dimension[0].toUpperCase() + dimension.slice(1)] = attributionResponse(collected, dimension);
  }
  return result;
}
module.exports = { assertReportingMoney, financialAttribution };
