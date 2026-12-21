const mongoose = require('mongoose');
const data = require('./publicData');

class ToolError extends Error { constructor(code) { super(code); this.code = code; } }
const plain = (value) => value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const keys = (args, allowed, required = []) => plain(args) && Object.keys(args).every((key) => allowed.includes(key)) && required.every((key) => Object.hasOwn(args, key));
const search = (value) => value === undefined || (typeof value === 'string' && value.trim().length > 0 && value.length <= 80 && !/[\x00-\x1f\x7f]/.test(value));
const validId = (value) => typeof value === 'string' && mongoose.isObjectIdOrHexString(value);
const date = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

async function dispatch(name, args) {
  if (!Object.hasOwn(data, name)) throw new ToolError('unknown');
  if (name === 'getDepartments') {
    if (!keys(args, [])) throw new ToolError('invalid');
    return data.getDepartments();
  }
  if (name === 'findDoctors') {
    if (!keys(args, ['name', 'specialization', 'department']) || !['name', 'specialization', 'department'].every((key) => search(args[key]))) throw new ToolError('invalid');
    const clean = Object.fromEntries(Object.entries(args).map(([key, value]) => [key, value?.trim()]));
    return data.findDoctors(clean);
  }
  if (name === 'getDoctorDetails') {
    if (!keys(args, ['doctorId'], ['doctorId']) || !validId(args.doctorId)) throw new ToolError('invalid');
    return data.getDoctorDetails(args);
  }
  if (!keys(args, ['doctorId', 'date'], ['doctorId', 'date']) || !validId(args.doctorId) || !date(args.date)) throw new ToolError('invalid');
  return data.getAvailableSlots(args);
}
module.exports = { dispatch, ToolError };
