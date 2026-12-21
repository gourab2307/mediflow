const mongoose = require('mongoose');
const data = require('./publicData');
const { retrieveKnowledge } = require('../rag/retrieval');

class ToolError extends Error { constructor(code) { super(code); this.code = code; } }
const plain = (value) => value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const keys = (args, allowed, required = []) => plain(args) && Object.keys(args).every((key) => allowed.includes(key)) && required.every((key) => Object.hasOwn(args, key));
const search = (value) => value === undefined || (typeof value === 'string' && value.trim().length > 0 && value.length <= 80 && !/[\x00-\x1f\x7f]/.test(value));
const validId = (value) => typeof value === 'string' && mongoose.isObjectIdOrHexString(value);
const date = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

function validateKnowledgeArgs(args) {
  if (!keys(args, ['query'], ['query']) || typeof args.query !== 'string' ||
      !args.query.trim() || args.query.length > 300 || /[\x00-\x1f\x7f]/.test(args.query)) throw new ToolError('invalid');
  const query = args.query.trim();
  // Public guidance needs no email, phone number, record ID or medical narrative.
  if (/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|\+?\d[\d\s().-]{8,}\d|\b[a-f0-9]{24}\b|\b(?:my|our)\s+(?:diagnosis|symptoms|test results?|medical records?|prescriptions?|medication|condition)\b|\bi have\s+(?:been diagnosed|symptoms|a diagnosis)\b/i.test(query)) throw new ToolError('private_query');
  return query;
}

async function dispatch(name, args, { signal, deadline, work } = {}) {
  if (signal?.aborted || (deadline && Date.now() >= deadline)) throw new ToolError('cancelled');
  if (name === 'searchKnowledge') {
    const query = validateKnowledgeArgs(args);
    const chunks = await retrieveKnowledge(query, { signal, deadline, work });
    return { chunks: chunks.map(({ chunkId, documentId, title, category, content, sourceReference }) =>
      ({ chunkId, documentId, title, category, content, sourceReference })) };
  }
  if (!Object.hasOwn(data, name)) throw new ToolError('unknown');
  if (name === 'getDepartments') {
    if (!keys(args, [])) throw new ToolError('invalid');
    return data.getDepartments({ signal, deadline });
  }
  if (name === 'findDoctors') {
    if (!keys(args, ['name', 'specialization', 'department']) || !['name', 'specialization', 'department'].every((key) => search(args[key]))) throw new ToolError('invalid');
    const clean = Object.fromEntries(Object.entries(args).map(([key, value]) => [key, value?.trim()]));
    return data.findDoctors(clean, { signal, deadline });
  }
  if (name === 'getDoctorDetails') {
    if (!keys(args, ['doctorId'], ['doctorId']) || !validId(args.doctorId)) throw new ToolError('invalid');
    return data.getDoctorDetails(args, { signal, deadline });
  }
  if (!keys(args, ['doctorId', 'date'], ['doctorId', 'date']) || !validId(args.doctorId) || !date(args.date)) throw new ToolError('invalid');
  return data.getAvailableSlots(args, { signal, deadline });
}
module.exports = { dispatch, ToolError, validateKnowledgeArgs };
