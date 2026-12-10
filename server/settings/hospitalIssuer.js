const mongoose = require('mongoose');
const HospitalSettings = require('../models/HospitalSettings');

const fields = ['name', 'address', 'phone', 'email'];
const fallback = Object.freeze({ name: 'MediFlow', address: '', phone: '', email: '' });

function hospitalIssuer(value) {
  if (!value) return { ...fallback };
  const issuer = Object.fromEntries(fields.map((key) => [key, typeof value[key] === 'string' ? value[key].trim() : '']));
  if (!issuer.name) issuer.name = fallback.name;
  return issuer;
}

async function readHospitalIssuer(session) {
  const query = HospitalSettings.findById(HospitalSettings.singletonId).lean();
  const value = await (session ? query.session(session) : query);
  return hospitalIssuer(value);
}

const issuerSnapshotSchema = new mongoose.Schema({
  name: { type: String, required: true, maxlength: 160, immutable: true },
  address: { type: String, default: '', maxlength: 500, immutable: true },
  phone: { type: String, default: '', maxlength: 40, immutable: true },
  email: { type: String, default: '', maxlength: 254, immutable: true },
}, { _id: false, strict: 'throw', versionKey: false });

// Only presentation text gets a font-safe replacement; the persisted snapshot stays exact.
function pdfIssuerText(value) {
  if (typeof value !== 'string') return '';
  return value.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[\t\x00-\x08\x0b-\x1f\x7f]/g, ' ')
    .replace(/[^\n\x20-\x7e\u00a0-\u00ac\u00ae-\u00ffƒ–—‘’‚“”„†‡•…€‰‹›ˆ™Œœ˜ŠšŸŽž]/gu, '?');
}

function issuerPdfFields(value) {
  const issuer = hospitalIssuer(value);
  const name = pdfIssuerText(issuer.name) || fallback.name;
  return [['Hospital', name], ...(['address', 'phone', 'email'].filter((key) => issuer[key])
    .map((key) => [key[0].toUpperCase() + key.slice(1), pdfIssuerText(issuer[key])]))];
}

function hasConfiguredIssuer(value) {
  const issuer = hospitalIssuer(value);
  return issuer.name !== fallback.name || Boolean(issuer.address || issuer.phone || issuer.email);
}

module.exports = { hospitalIssuer, readHospitalIssuer, issuerSnapshotSchema, pdfIssuerText, issuerPdfFields, hasConfiguredIssuer };
