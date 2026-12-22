const mongoose = require('mongoose');

const appointmentSchema = new mongoose.Schema(
  {
    patient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Patient',
      required: true,
    },

    doctor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Doctor',
      required: true,
    },

    department: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Department',
      required: true,
    },

    bookedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },

    appointmentDate: {
  type: Date,
  required: true,
  validate: {
    validator: function (value) {
      return !Number.isNaN(value.getTime());
    },
    message: 'Please provide a valid appointment date.',
  },
},

    startTime: {
      type: String,
      required: true,
      match: /^([01]\d|2[0-3]):([0-5]\d)$/,
    },

    endTime: {
      type: String,
      required: true,
      match: /^([01]\d|2[0-3]):([0-5]\d)$/,
      validate: {
       validator: function (value) {
        return value > this.startTime;
       },
       message: 'End time must be later than start time.',
      },
    },

    type: {
      type: String,
      enum: ['In-Person', 'Teleconsultation'],
      default: 'In-Person',
    },

    reason: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500,
    },

    status: {
      type: String,
      enum: [
        'Pending',
        'Confirmed',
        'Completed',
        'Cancelled',
        'Rejected',
      ],
      default: 'Pending',
    },

    consultationNotes: {
      type: String,
      trim: true,
      default: '',
    },

    cancellationReason: {
      type: String,
      trim: true,
      default: '',
    },
  },
  {
    timestamps: true,
  }
);

appointmentSchema.index({
  doctor: 1,
  appointmentDate: 1,
  startTime: 1,
});

appointmentSchema.index({ patient: 1, status: 1 });
appointmentSchema.index({ appointmentDate: 1, status: 1, startTime: 1, _id: 1 });
appointmentSchema.index({ doctor: 1, status: 1, appointmentDate: 1, startTime: 1, _id: 1 });
appointmentSchema.index({ doctor: 1, patient: 1, appointmentDate: -1, startTime: -1, _id: -1 });
appointmentSchema.index({ appointmentDate: -1, startTime: -1, _id: -1 });
appointmentSchema.index({ patient: 1, appointmentDate: -1, startTime: -1, _id: -1 });

module.exports = mongoose.model('Appointment', appointmentSchema);
