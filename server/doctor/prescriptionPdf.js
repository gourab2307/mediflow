const { buffer } = require('node:stream/consumers');
const PDFDocument = require('pdfkit');
const Appointment = require('../models/Appointment');
const Consultation = require('../models/Consultation');
const Patient = require('../models/Patient');
const Doctor = require('../models/Doctor');
const { readHospitalIssuer, issuerPdfFields } = require('../settings/hospitalIssuer');
const { activeDoctor } = require('./appointments');

class PrescriptionPdfError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const MAX_PAGES = 24;
const MAX_BYTES = 2 * 1024 * 1024;
const LEFT = 42;
const RIGHT = 553;
const WIDTH = RIGHT - LEFT;
const BOTTOM = 765;
const ink = '#102A43';
const muted = '#526478';
const teal = '#0F766E';
const pale = '#F0F7F7';
const line = '#DCE7E7';
const unsupportedGlyph = /[^\n\x20-\x7e\u00a0-\u00ac\u00ae-\u00ffƒ–—‘’‚“”„†‡•…€‰‹›ˆ™Œœ˜ŠšŸŽž]/u;
const day = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
const instant = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' });

function clinicalText(value, label) {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > 40_000) {
    throw new PrescriptionPdfError(422, `The ${label} exceeds the document text limit.`);
  }
  const normalized = value.normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, ' ');
  if (unsupportedGlyph.test(normalized)) {
    throw new PrescriptionPdfError(422, `The ${label} contains characters the PDF font cannot display. The document was not generated.`);
  }
  return normalized;
}

async function readPrescription(userId, appointmentId, session) {
  const doctorId = await activeDoctor(userId, session);
  const appointment = await Appointment.findOne({ _id: appointmentId, doctor: doctorId })
    .select('_id patient doctor department status appointmentDate').session(session).maxTimeMS(5000).lean();
  if (!appointment) throw new PrescriptionPdfError(404, 'Appointment not found.');
  if (appointment.status !== 'Completed') throw new PrescriptionPdfError(409, 'A finalized consultation is required.');
  const consultation = await Consultation.findOne({ appointment: appointment._id, patient: appointment.patient,
    doctor: doctorId, department: appointment.department, status: 'Finalized' })
    .select('diagnosis prescriptions treatmentRecommendations followUpDate finalizedAt')
    .session(session).maxTimeMS(5000).lean();
  if (!consultation) throw new PrescriptionPdfError(404, 'Finalized consultation not found.');
  if (!Array.isArray(consultation.prescriptions) || consultation.prescriptions.length === 0) {
    throw new PrescriptionPdfError(409, 'This consultation has no prescriptions.');
  }
  if (consultation.prescriptions.length > 30) throw new PrescriptionPdfError(422, 'The prescription exceeds the document limit.');
  const [doctor, patient, issuer] = await Promise.all([
    Doctor.findOne({ _id: doctorId, isActive: true }).select('name specialization qualification').session(session).maxTimeMS(5000).lean(),
    Patient.findById(appointment.patient).select('name age gender').session(session).maxTimeMS(5000).lean(),
    readHospitalIssuer(session),
  ]);
  if (!doctor || !patient) throw new PrescriptionPdfError(404, 'Doctor or patient record not found.');
  return { appointment, consultation, doctor, patient, issuer };
}

function validateDocument(record) {
  const { appointment, consultation, doctor, patient, issuer, releasedAt } = record;
  if (!(appointment.appointmentDate instanceof Date) || !Number.isFinite(appointment.appointmentDate.getTime()) ||
    (releasedAt !== undefined
      ? !(releasedAt instanceof Date) || !Number.isFinite(releasedAt.getTime())
      : !(consultation.finalizedAt instanceof Date) || !Number.isFinite(consultation.finalizedAt.getTime()))) {
    throw new PrescriptionPdfError(422, 'Consultation dates are invalid.');
  }
  const hospital = issuerPdfFields(issuer).map(([label, value]) => [label, clinicalText(value, label)]);
  const medicines = consultation.prescriptions.map((item, index) => {
    const entries = ['medicineName', 'dosage', 'frequency', 'duration', 'route', 'instructions']
      .map((key) => clinicalText(item[key] ?? '', `prescription ${index + 1} ${key}`));
    if (entries.slice(0, 4).some((entry) => !entry.trim())) throw new PrescriptionPdfError(422, 'A prescription is incomplete.');
    return entries;
  });
  return {
    hospital, doctorName: clinicalText(doctor.name, 'doctor name'), specialization: clinicalText(doctor.specialization, 'specialization'),
    qualification: clinicalText(doctor.qualification, 'qualification'), patientName: clinicalText(patient.name, 'patient name'),
    age: patient.age, gender: clinicalText(patient.gender, 'patient gender'), diagnosis: clinicalText(consultation.diagnosis, 'diagnosis'),
    recommendations: clinicalText(consultation.treatmentRecommendations ?? '', 'treatment recommendations'), medicines,
    consultationDate: day.format(appointment.appointmentDate),
    eventLabel: releasedAt === undefined ? 'Finalized' : 'Released',
    eventAt: instant.format(releasedAt ?? consultation.finalizedAt),
    followUp: consultation.followUpDate ? day.format(consultation.followUpDate) : null,
  };
}

async function renderPrescriptionPdf(record) {
  const data = validateDocument(record);
  const doc = new PDFDocument({ size: 'A4', margins: { top: 42, bottom: 32, left: LEFT, right: 42 }, autoFirstPage: false,
    bufferPages: true, info: { Title: 'MediFlow prescription', Author: 'MediFlow' } });
  let pages = 0;
  let bytes = 0;
  let y = 0;
  let tableOpen = false;
  const output = buffer(doc);
  doc.on('data', (chunk) => { bytes += chunk.length; if (bytes > MAX_BYTES) doc.destroy(new PrescriptionPdfError(413, 'Prescription PDF exceeds the size limit.')); });
  const font = (size = 10, bold = false, color = ink) => doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color);
  const rule = (at) => doc.strokeColor(line).lineWidth(0.7).moveTo(LEFT, at).lineTo(RIGHT, at).stroke();
  function page() {
    if (++pages > MAX_PAGES) throw new PrescriptionPdfError(413, 'Prescription PDF exceeds the page limit.');
    doc.addPage();
    doc.roundedRect(LEFT, 35, 28, 28, 6).fill(teal);
    doc.strokeColor('#FFFFFF').lineWidth(2).moveTo(LEFT + 7, 49).lineTo(LEFT + 21, 49).stroke();
    doc.moveTo(LEFT + 14, 42).lineTo(LEFT + 14, 56).stroke();
    font(17, true).text('MediFlow', LEFT + 38, 38, { width: 180 });
    font(9, true, teal).text('PRESCRIPTION', RIGHT - 145, 44, { width: 145, align: 'right' });
    rule(76);
    rule(793);
    font(8, false, muted).text('Electronically generated record; not digitally signed', LEFT, 800, { width: 360 });
    font(8, false, muted).text(`Page ${pages}`, RIGHT - 80, 800, { width: 80, align: 'right' });
    y = 92;
    tableOpen = false;
  }
  function ensure(height) { if (y + height > BOTTOM) page(); }
  function wrappedLines(value, maxWidth, size = 10, bold = false) {
    font(size, bold);
    const lines = [];
    for (const paragraph of value.split('\n')) {
      if (!paragraph) { lines.push(''); continue; }
      let current = '';
      for (const word of paragraph.split(/(\s+)/).filter(Boolean)) {
        const candidate = current + word;
        if (doc.widthOfString(candidate) <= maxWidth) { current = candidate; continue; }
        if (current.trim()) { lines.push(current.trimEnd()); current = ''; }
        if (doc.widthOfString(word) <= maxWidth) { current = word.trimStart(); continue; }
        let part = '';
        for (const char of word) {
          if (part && doc.widthOfString(part + char) > maxWidth) { lines.push(part); part = ''; }
          part += char;
        }
        current = part;
      }
      lines.push(current.trimEnd());
    }
    return lines;
  }
  function lines(value, x, span, size = 10, bold = false, color = ink) {
    for (const part of wrappedLines(value, span, size, bold)) {
      ensure(size + 6);
      font(size, bold, color).text(part || ' ', x, y, { width: span, lineBreak: false });
      y += size + 5;
    }
  }
  function section(title) { ensure(35); y += 8; font(12, true, teal).text(title, LEFT, y, { width: WIDTH }); y += 22; }
  function tableHeader() {
    ensure(28);
    doc.rect(LEFT, y, WIDTH, 24).fill(pale);
    font(9, true).text('Medicine', LEFT + 8, y + 6, { width: 190 });
    font(9, true).text('Dosage / Route', LEFT + 205, y + 6, { width: 125 });
    font(9, true).text('Frequency / Duration', LEFT + 340, y + 6, { width: 163 });
    y += 29;
    tableOpen = true;
  }
  function tableLine(value, x, span, size = 9, color = ink) {
    for (const part of wrappedLines(value, span, size)) {
      if (y + size + 5 > BOTTOM) { page(); tableHeader(); }
      font(size, false, color).text(part || ' ', x, y, { width: span, lineBreak: false });
      y += size + 4;
    }
  }
  try {
    page();
    for (const [label, value] of data.hospital) lines(`${label}: ${value}`, LEFT, WIDTH, 9, false, muted);
    section('Consultation');
    lines(`Doctor: ${data.doctorName}`, LEFT, WIDTH);
    lines(`${data.qualification}  |  ${data.specialization}`, LEFT, WIDTH, 9, false, muted);
    lines(`Patient: ${data.patientName}  |  Age: ${data.age}  |  Gender: ${data.gender}`, LEFT, WIDTH);
    lines(`Consultation date: ${data.consultationDate} (UTC)`, LEFT, WIDTH);
    lines(`${data.eventLabel}: ${data.eventAt} (UTC)`, LEFT, WIDTH, 9, false, muted);
    section('Diagnosis');
    lines(data.diagnosis, LEFT, WIDTH);
    section('Medicines');
    tableHeader();
    for (const [name, dose, frequency, duration, route, instructions] of data.medicines) {
      if (!tableOpen) tableHeader();
      ensure(16);
      const rowTop = y;
      const columns = [
        [name, LEFT + 8, 188],
        [[dose, route].filter(Boolean).join(' / '), LEFT + 205, 125],
        [[frequency, duration].filter(Boolean).join(' / '), LEFT + 340, 163],
      ];
      const wrapped = columns.map(([value, , span]) => wrappedLines(value, span - 8, 9));
      const maxLines = Math.max(...wrapped.map((entry) => entry.length));
      for (let index = 0; index < maxLines; index++) {
        if (y + 15 > BOTTOM) { page(); tableHeader(); }
        for (let column = 0; column < columns.length; column++) {
          const part = wrapped[column][index];
          if (part) font(9).text(part, columns[column][1], y, { width: columns[column][2], lineBreak: false });
        }
        y += 14;
      }
      if (instructions) {
        if (y + 15 > BOTTOM) { page(); tableHeader(); }
        font(8, true, muted).text('Instructions:', LEFT + 8, y, { width: 85, lineBreak: false });
        y += 12;
        tableLine(instructions, LEFT + 8, WIDTH - 16, 9, muted);
      }
      if (y === rowTop) y += 14;
      ensure(8);
      rule(y + 3);
      y += 11;
    }
    if (data.recommendations) { section('Treatment recommendations'); lines(data.recommendations, LEFT, WIDTH); }
    if (data.followUp) { section('Follow-up'); lines(`${data.followUp} (UTC)`, LEFT, WIDTH); }
    doc.end();
  } catch (error) { doc.destroy(error); }
  return output;
}

module.exports = { PrescriptionPdfError, readPrescription, renderPrescriptionPdf };
