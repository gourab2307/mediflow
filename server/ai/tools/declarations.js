const object = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const text = { type: 'string' };

const declarations = [
  { name: 'searchKnowledge', description: 'Search public MediFlow guidance for registration, appointment procedures, billing, patient portal features and FAQs. Use a standalone question without personal details.', parametersJsonSchema: object({ query: text }, ['query']) },
  { name: 'getDepartments', description: 'List active public hospital departments.', parametersJsonSchema: object({}) },
  { name: 'findDoctors', description: 'Find active public doctors by optional name, specialization, or department name or ID. Returns up to 10.', parametersJsonSchema: object({ name: text, specialization: text, department: text }) },
  { name: 'getDoctorDetails', description: 'Get public profile and consultation fee for an active doctor by ID.', parametersJsonSchema: object({ doctorId: text }, ['doctorId']) },
  { name: 'getAvailableSlots', description: 'Get currently bookable UTC times for an active doctor on a YYYY-MM-DD date within 90 days. Does not reserve a slot.', parametersJsonSchema: object({ doctorId: text, date: text }, ['doctorId', 'date']) },
];
module.exports = { declarations };
