const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');
const { pdfPages } = require('./helpers/report-export-fixtures');

test('completed consultation, admin billing and patient financial views stay consistent', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1',
}, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { User, Patient, Doctor, Department, Appointment, Consultation,
    Invoice, Payment, HospitalSettings, ActivityLog } = models;
  const account = (role, name) => User.create({ name, email: randomUUID() + '@example.test',
    password: 'unused', role });
  const [patientUser, otherUser, doctorUser, admin] = await Promise.all([
    account('patient', 'Patient account'), account('patient', 'Other account'),
    account('doctor', 'Doctor account'), account('admin', 'PRIVATE ADMIN'),
  ]);
  const [patient, other] = await Promise.all([
    Patient.create({ userId: patientUser._id, name: 'Billing Patient', age: 31,
      gender: 'Other', phone: 'PRIVATE PATIENT PHONE' }),
    Patient.create({ userId: otherUser._id, name: 'Other Patient', age: 35,
      gender: 'Other', phone: 'PRIVATE OTHER PHONE' }),
  ]);
  const department = await Department.create({ name: 'Care' });
  const doctor = await Doctor.create({ userId: doctorUser._id, name: 'Dr. Billing',
    specialization: 'General', qualification: 'MD', experience: 2,
    phone: 'PRIVATE DOCTOR PHONE', department: department._id, consultationFee: 123.45 });
  await HospitalSettings.create({ name: 'Original Hospital', address: '1 Original Street',
    phone: '+91 11111', email: 'original@example.test' });
  const appointment = await Appointment.create({ patient: patient._id, doctor: doctor._id,
    department: department._id, bookedBy: admin._id,
    appointmentDate: new Date('2026-12-15T00:00:00.000Z'), startTime: '09:00', endTime: '09:30',
    status: 'Confirmed', reason: 'PRIVATE REASON' });
  const token = (user, claims = {}) => jwt.sign({ sub: user.id, ...claims }, process.env.JWT_SECRET);
  const api = async (method, path, user, body, claims = {}) => {
    const response = await fetch(baseUrl + path, { method, headers: {
      Authorization: 'Bearer ' + token(user, claims),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    }, body: body === undefined ? undefined : JSON.stringify(body) });
    const bytes = Buffer.from(await response.arrayBuffer());
    return { status: response.status, headers: response.headers,
      body: response.headers.get('content-type') === 'application/pdf' ? bytes : JSON.parse(bytes) };
  };
  const patientGet = (path, claims) => api('GET', '/api/patient/billing' + path, patientUser, undefined, claims);
  const doctorRoot = '/api/doctor/consultations/' + appointment.id;
  const draft = await api('PUT', doctorRoot + '/draft', doctorUser,
    { expectedRevision: 0, diagnosis: 'PRIVATE DIAGNOSIS', clinicalNotes: 'PRIVATE NOTES' });
  assert.equal(draft.status, 200, JSON.stringify(draft.body));
  const finalized = await api('POST', doctorRoot + '/finalize', doctorUser,
    { expectedRevision: draft.body.data.revision });
  assert.equal(finalized.status, 200, JSON.stringify(finalized.body));
  assert.equal((await Appointment.findById(appointment.id)).status, 'Completed');
  assert.equal((await Consultation.findOne({ appointment: appointment._id })).status, 'Finalized');
  assert.equal((await patientGet('/summary')).body.data.totalBilledPaise, 0);

  const issue = await api('POST', '/api/billing/invoices', admin,
    { appointmentId: appointment.id, consultationAmountPaise: 12345 });
  assert.equal(issue.status, 201, JSON.stringify(issue.body));
  const invoiceId = issue.body.data._id;
  const invoiceNumber = issue.body.data.invoiceNumber;
  const list = await patientGet('/invoices');
  const detail = await patientGet('/invoices/' + invoiceId);
  const summary = await patientGet('/summary');
  assert.equal(list.status, 200);
  assert.equal(list.body.pagination.total, 1);
  assert.equal(detail.status, 200);
  assert.deepEqual(list.body.data[0], Object.fromEntries(Object.entries(detail.body.data)
    .filter(([key]) => !['snapshot', 'lineItems'].includes(key))));
  assert.equal(detail.body.data.snapshot.patientName, 'Billing Patient');
  assert.equal(detail.body.data.totalAmountPaise, 12345);
  assert.equal(detail.body.data.paymentStatus, 'Unpaid');
  assert.equal(summary.body.data.totalBilledPaise, 12345);
  assert.equal(summary.body.data.totalPaidPaise, 0);
  assert.equal(summary.body.data.totalOutstandingPaise, 12345);

  const payPath = '/api/billing/invoices/' + invoiceId + '/payments';
  const firstBody = { amountPaise: 2345, method: 'UPI', idempotencyKey: randomUUID(),
    remarks: 'PRIVATE ADMIN NOTE', transactionReference: 'PRIVATE BANK REFERENCE' };
  const first = await api('POST', payPath, admin, firstBody);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const firstId = first.body.data.payment._id;
  assert.equal(first.body.data.invoiceSummary.outstandingBalancePaise, 10000);
  const partial = await patientGet('/invoices/' + invoiceId);
  assert.equal(partial.body.data.amountPaidPaise, 2345);
  assert.equal(partial.body.data.outstandingBalancePaise, 10000);
  assert.equal(partial.body.data.paymentStatus, 'Partially Paid');
  assert.equal((await patientGet('/summary')).body.data.totalOutstandingPaise, 10000);
  const replay = await api('POST', payPath, admin, firstBody);
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.equal(replay.body.data.replayed, true);
  assert.equal(replay.body.data.payment._id, firstId);
  assert.equal((await patientGet('/payments')).body.pagination.total, 1);

  const second = await api('POST', payPath, admin,
    { amountPaise: 10000, method: 'Cash', idempotencyKey: randomUUID() });
  assert.equal(second.status, 201, JSON.stringify(second.body));
  const full = await patientGet('/invoices/' + invoiceId);
  const payments = await patientGet('/payments?invoiceId=' + invoiceId);
  const paymentDetail = await patientGet('/payments/' + firstId);
  const finalSummary = await patientGet('/summary');
  assert.equal(full.body.data.amountPaidPaise, 12345);
  assert.equal(full.body.data.outstandingBalancePaise, 0);
  assert.equal(full.body.data.paymentStatus, 'Paid');
  assert.equal(payments.body.pagination.total, 2);
  assert.deepEqual(payments.body.data.find((row) => row.id === firstId), paymentDetail.body.data);
  assert.equal(finalSummary.body.data.totalBilledPaise, 12345);
  assert.equal(finalSummary.body.data.totalPaidPaise, 12345);
  assert.equal(finalSummary.body.data.totalOutstandingPaise, 0);
  assert.equal(await Payment.countDocuments({ invoice: invoiceId }), 2);
  assert.equal(await ActivityLog.countDocuments({ module: 'Billing', action: 'PaymentRecord' }), 2);
  for (const response of [list, detail, summary, partial, full, payments, paymentDetail, finalSummary]) {
    const text = JSON.stringify(response.body);
    for (const secret of ['PRIVATE DIAGNOSIS', 'PRIVATE NOTES', 'PRIVATE ADMIN NOTE',
      'PRIVATE BANK REFERENCE', 'idempotencyKey', 'recordedBy', 'issuedBy']) {
      assert.ok(!text.includes(secret), `Patient billing response leaked ${secret}`);
    }
  }
  assert.equal((await api('GET', '/api/patient/billing/invoices/' + invoiceId, otherUser)).status, 404);
  assert.equal((await api('GET', '/api/patient/billing/payments/' + firstId, otherUser)).status, 404);
  assert.equal((await api('GET', '/api/patient/billing/payments', otherUser)).body.pagination.total, 0);

  await HospitalSettings.updateOne({}, { $set: { name: 'Current Hospital' } });
  const invoicePdf = await patientGet('/invoices/' + invoiceId + '/pdf');
  const receiptPdf = await patientGet('/payments/' + firstId + '/receipt/pdf');
  assert.equal(invoicePdf.status, 200);
  assert.equal(receiptPdf.status, 200);
  const invoiceText = pdfPages(invoicePdf.body).join('\n').replace(/\s+/g, '');
  const receiptText = pdfPages(receiptPdf.body).join('\n').replace(/\s+/g, '');
  for (const value of [invoiceNumber, 'Original Hospital', 'INR 123.45', 'Amount paidINR 123.45',
    'Outstanding balanceINR 0.00', first.body.data.payment.receiptNumber]) {
    assert.ok(invoiceText.includes(value.replace(/\s+/g, '')), `Missing invoice PDF text: ${value}`);
  }
  for (const value of [invoiceNumber, first.body.data.payment.receiptNumber,
    'Original Hospital', 'INR 23.45']) {
    assert.ok(receiptText.includes(value.replace(/\s+/g, '')), `Missing receipt PDF text: ${value}`);
  }
  for (const text of [invoiceText, receiptText]) {
    assert.ok(!/CurrentHospital|PRIVATE|Recordedby|Remarks|Transactionreference/.test(text));
  }
  assert.equal((await api('GET', '/api/patient/billing/invoices/' + invoiceId + '/pdf', otherUser)).status, 404);
  assert.equal((await api('GET', '/api/patient/billing/payments/' + firstId + '/receipt/pdf', otherUser)).status, 404);

  const archive = await api('DELETE', '/api/patients/' + patient.id, admin, {});
  assert.equal(archive.status, 200, JSON.stringify(archive.body));
  assert.equal((await patientGet('/summary')).status, 403);
  assert.equal((await patientGet('/invoices/' + invoiceId)).status, 403);
  assert.equal((await patientGet('/payments/' + firstId + '/receipt/pdf')).status, 403);
  const reactivate = await api('PATCH', '/api/patients/' + patient.id + '/reactivate', admin, {});
  assert.equal(reactivate.status, 200, JSON.stringify(reactivate.body));
  assert.equal((await patientGet('/summary')).status, 401);
  assert.equal((await patientGet('/invoices/' + invoiceId, { patientTokenVersion: 1 })).status, 200);
  assert.equal((await patientGet('/payments/' + firstId, { patientTokenVersion: 1 })).status, 200);
  assert.equal((await patientGet('/payments/' + firstId + '/receipt/pdf', { patientTokenVersion: 1 })).status, 200);
  assert.equal((await Invoice.findById(invoiceId)).status, 'Issued');
  assert.equal((await Patient.findById(other.id)).isArchived, false);
});
