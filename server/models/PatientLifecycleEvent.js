const mongoose = require('mongoose');

const patientLifecycleEventSchema = new mongoose.Schema(
  {
    patient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Patient',
      required: true,
    },
    actedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    action: {
      type: String,
      enum: ['Archive', 'Reactivate'],
      required: true,
    },
    reason: {
      type: String,
      trim: true,
    },
  },
  { timestamps: true }
);

patientLifecycleEventSchema.index({ patient: 1, createdAt: -1, _id: -1 });
patientLifecycleEventSchema.index({ createdAt: -1, _id: -1 });

module.exports = mongoose.model('PatientLifecycleEvent', patientLifecycleEventSchema);
