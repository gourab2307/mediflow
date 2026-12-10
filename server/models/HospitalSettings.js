const mongoose = require('mongoose');
const HOSPITAL_SETTINGS_ID = new mongoose.Types.ObjectId('000000000000000000000001');

const hospitalSettingsSchema = new mongoose.Schema({
  _id: { type: mongoose.Schema.Types.ObjectId, required: true, default: () => HOSPITAL_SETTINGS_ID,
    immutable: true, validate: { validator: (value) => String(value) === String(HOSPITAL_SETTINGS_ID),
      message: 'Hospital settings use the singleton identifier.' } },
  name: { type: String, default: '', trim: true, maxlength: 160 },
  address: { type: String, default: '', trim: true, maxlength: 500 },
  phone: { type: String, default: '', trim: true, maxlength: 40 },
  email: { type: String, default: '', trim: true, lowercase: true, maxlength: 254 },
}, { timestamps: true, strict: 'throw', versionKey: false });

const HospitalSettings = mongoose.model('HospitalSettings', hospitalSettingsSchema);
HospitalSettings.singletonId = HOSPITAL_SETTINGS_ID;
module.exports = HospitalSettings;
