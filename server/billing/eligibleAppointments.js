const Invoice = require('../models/Invoice');
const Patient = require('../models/Patient');
const Doctor = require('../models/Doctor');
const Department = require('../models/Department');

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


module.exports = { eligibleAppointmentsPipeline };
