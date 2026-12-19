import assert from 'node:assert/strict';
import test from 'node:test';
import { canSelectDoctor, doctorDetailRequest, doctorFee, doctorInitials, doctorQuery,
  doctorsRequest, departmentsRequest } from './patientDoctorsApi.js';

const doctor = { id: '507f1f77bcf86cd799439011', name: 'Dr. Ada Lovelace', specialization: 'Cardiology',
  qualification: 'MD', experience: 8, department: { id: '507f1f77bcf86cd799439012', name: 'Heart' },
  consultationFee: 500, bio: 'Clinical cardiologist', availabilityStatus: 'Available' };

test('doctor filters are encoded and selection excludes unavailable doctors', () => {
  const query = new URLSearchParams(doctorQuery({ page: 3, search: ' heart & lung ',
    departmentId: doctor.department.id, availabilityStatus: 'Available' }));
  assert.equal(query.get('search'), 'heart & lung');
  assert.equal(query.get('page'), '3');
  assert.equal(query.get('limit'), '10');
  assert.equal(query.get('departmentId'), doctor.department.id);
  assert.equal(query.get('availabilityStatus'), 'Available');
  assert.equal(canSelectDoctor(doctor), true);
  assert.equal(canSelectDoctor({ ...doctor, availabilityStatus: 'Unavailable' }), false);
  assert.equal(doctorInitials(doctor.name), 'AL');
  assert.equal(doctorFee(doctor.consultationFee), '₹500.00');
});

test('directory, department and detail requests map safe responses', async () => {
  const original = globalThis.fetch;
  const paths = [];
  try {
    globalThis.fetch = async (url) => { paths.push(url); return { ok: true, json: async () =>
      url.includes('/departments') ? { success: true, data: [doctor.department] }
        : url.endsWith('/' + doctor.id) ? { success: true, data: doctor }
          : { success: true, page: 1, limit: 10, total: 1, totalPages: 1, data: [doctor] } }; };
    const signal = new AbortController().signal;
    assert.equal((await doctorsRequest({ page: 1 }, 'token', signal)).data[0].name, doctor.name);
    assert.equal((await departmentsRequest('token', signal))[0].name, 'Heart');
    assert.equal((await doctorDetailRequest(doctor.id, 'token', signal)).bio, doctor.bio);
    assert.ok(paths.every((path) => path.startsWith('http://localhost:5001/api/patient/')));
  } finally { globalThis.fetch = original; }
});

test('request failures and cancellation never create substitute doctors', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: false, status: 403 });
    await assert.rejects(doctorsRequest({}, 'token', new AbortController().signal),
      (error) => error.status === 403);
    const controller = new AbortController(); controller.abort();
    await assert.rejects(doctorsRequest({}, 'token', controller.signal));
  } finally { globalThis.fetch = original; }
});
