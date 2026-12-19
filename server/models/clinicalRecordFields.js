const mongoose = require('mongoose');

const MAX_PRESCRIPTIONS = 30;
const boundedText = (maximum) => ({ type: String, trim: true, default: '', maxlength: maximum, cast: false });
const prescriptionSchema = new mongoose.Schema({
  medicineName: boundedText(160),
  dosage: boundedText(120),
  frequency: boundedText(120),
  duration: boundedText(120),
  route: boundedText(80),
  instructions: boundedText(500),
}, { _id: false, strict: 'throw' });

const prescriptionsField = {
  type: [prescriptionSchema], default: [], cast: false,
  validate: { validator: (items) => Array.isArray(items) && items.length <= MAX_PRESCRIPTIONS,
    message: `Prescriptions must contain at most ${MAX_PRESCRIPTIONS} entries.` },
};
const followUpDateField = {
  type: Date, default: null, cast: false,
  validate: { validator: (date) => date == null || Number.isFinite(date.getTime()), message: 'Follow-up date must be valid.' },
};

function completePrescription(item) {
  return Boolean(item?.medicineName && item?.dosage && item?.frequency && item?.duration);
}

module.exports = { boundedText, prescriptionSchema, prescriptionsField, followUpDateField,
  completePrescription, MAX_PRESCRIPTIONS };
