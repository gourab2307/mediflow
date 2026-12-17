const Consultation = require('../models/Consultation');

const clinicalFields = {
  _id: 1, diagnosis: 1, symptoms: 1, clinicalObservations: 1, clinicalNotes: 1,
  prescriptions: 1, treatmentRecommendations: 1, followUpDate: 1, finalizedAt: 1,
};

function finalizedConsultationLookup() {
  return { $lookup: {
    from: Consultation.collection.name,
    let: { appointmentId: '$_id', doctorId: '$doctor', patientId: '$patient', appointmentStatus: '$status' },
    pipeline: [
      { $match: { status: 'Finalized', $expr: { $and: [
        { $eq: ['$appointment', '$$appointmentId'] },
        { $eq: ['$doctor', '$$doctorId'] },
        { $eq: ['$patient', '$$patientId'] },
        { $eq: ['$$appointmentStatus', 'Completed'] },
      ] } } },
      { $project: clinicalFields },
      { $limit: 1 },
    ],
    as: 'finalizedConsultation',
  } };
}

function clinicalSource(status, consultation) {
  if (status !== 'Completed') return null;
  return consultation ? 'structured' : 'legacy';
}

module.exports = { clinicalFields, finalizedConsultationLookup, clinicalSource };
