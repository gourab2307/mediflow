const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');
const { pdfPages } = require('./helpers/report-export-fixtures');

test('hospital issuer snapshots and current Analytics PDF identity on a disposable replica set', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1' && 'Requires the dedicated local replica set.',
}, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { User, Patient, Doctor, Department, Appointment, Invoice, Payment, HospitalSettings } = models;
  const unique = () => randomUUID();
  const admin = await User.create({ name: 'Original Admin', email: unique() + '@example.test', password: 'unused-hash', role: 'admin' });
  const doctorAccount = await User.create({ name: 'Doctor', email: unique() + '@example.test', password: 'unused-hash', role: 'doctor' });
  const token = jwt.sign({ sub: admin.id, role: 'admin' }, process.env.JWT_SECRET);
  const department = await Department.create({ name: 'General' });
  const doctor = await Doctor.create({ userId: doctorAccount._id, name: 'Doctor', specialization: 'General',
    qualification: 'Degree', experience: 5, phone: '555-0100', department: department._id, consultationFee: 100 });
  const patient = await Patient.create({ name: 'Synthetic Patient', age: 30, gender: 'Other', phone: '555-0101' });
  const today = new Date().toISOString().slice(0, 10);
  let legacy;
  let historical;

  async function request(path, { method = 'GET', body, bearer = token } = {}) {
    const response = await fetch(baseUrl + '/api' + path, { method,
      headers: { ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    const bytes = Buffer.from(await response.arrayBuffer());
    return { status: response.status, bytes, json: response.headers.get('content-type')?.includes('application/json') ? JSON.parse(bytes) : null };
  }
  const updateHospital = (body) => request('/settings/hospital', { method: 'PUT', body });
  async function issueAndPay() {
    const appointment = await Appointment.create({ patient: patient._id, doctor: doctor._id, department: department._id,
      bookedBy: admin._id, appointmentDate: new Date(today + 'T00:00:00Z'), startTime: '10:00', endTime: '10:30',
      status: 'Completed', reason: 'Synthetic reason', consultationNotes: 'Private note' });
    const issued = await request('/billing/invoices', { method: 'POST',
      body: { appointmentId: appointment.id, consultationAmountPaise: 10000 } });
    assert.equal(issued.status, 201, issued.json?.message);
    const invoice = issued.json.data;
    const paid = await request('/billing/invoices/' + invoice._id + '/payments', { method: 'POST',
      body: { amountPaise: 1000, method: 'Cash', idempotencyKey: unique() } });
    assert.equal(paid.status, 201, paid.json?.message);
    return { invoice, payment: paid.json.data.payment };
  }
  const invoicePdf = (row) => request('/billing/invoices/' + row.invoice._id + '/pdf');
  const receiptPdf = (row) => request('/billing/invoices/' + row.invoice._id + '/payments/' + row.payment._id + '/pdf');

  await t.test('missing settings use MediFlow without backfilling later hospital identity', async () => {
    legacy = await issueAndPay();
    const stored = await Invoice.findById(legacy.invoice._id).lean();
    assert.equal(stored.issuerSnapshot.name, 'MediFlow');
    assert.equal((await invoicePdf(legacy)).status, 200);
    assert.equal((await receiptPdf(legacy)).status, 200);
  });

  await t.test('invoice and receipt retain their recorded issuer after hospital and administrator changes', async () => {
    const original = { name: 'North Hospital', address: '1 Old Road', phone: '+91 12345', email: 'north@example.test' };
    assert.equal((await updateHospital(original)).status, 200);
    historical = await issueAndPay();
    const [invoiceRecord, paymentRecord] = await Promise.all([
      Invoice.findById(historical.invoice._id).lean(), Payment.findById(historical.payment._id).lean(),
    ]);
    assert.deepEqual(Object.fromEntries(['name', 'address', 'phone', 'email'].map((key) => [key, invoiceRecord.issuerSnapshot[key]])), original);
    assert.equal(paymentRecord.issuerSnapshot.name, original.name);
    assert.equal(invoiceRecord.issuedByName, 'Original Admin');
    assert.equal(paymentRecord.recordedByName, 'Original Admin');
    assert.equal((await updateHospital({ name: 'South Hospital', address: '2 New Road', phone: '+91 67890', email: 'south@example.test' })).status, 200);
    await User.updateOne({ _id: admin._id }, { $set: { name: 'Renamed Admin' } });
    const invoice = await invoicePdf(historical);
    const receipt = await receiptPdf(historical);
    assert.equal(invoice.status, 200);
    assert.equal(receipt.status, 200);
    const invoiceText = pdfPages(invoice.bytes).join('\n');
    const receiptText = pdfPages(receipt.bytes).join('\n');
    for (const text of [invoiceText, receiptText]) {
      assert.match(text, /North Hospital/);
      assert.match(text, /1 Old Road/);
      assert.match(text, /north@example\.test/);
      assert.doesNotMatch(text, /South Hospital|Renamed Admin|Private note/);
    }
    assert.match(invoiceText, /Original Admin/);
    assert.match(receiptText, /Original Admin/);
    assert.doesNotMatch(pdfPages((await invoicePdf(legacy)).bytes).join('\n'), /North Hospital|South Hospital/);
  });

  await t.test('Analytics PDF uses current settings while CSV contract stays unchanged', async () => {
    const path = '/analytics/reports/overview/export?from=' + today + '&to=' + today;
    const pdf = await request(path + '&format=pdf');
    assert.equal(pdf.status, 200, pdf.json?.message);
    const text = pdfPages(pdf.bytes).join('\n');
    for (const value of ['MediFlow', 'South Hospital', '2 New Road', '+91 67890', 'south@example.test']) assert(text.includes(value), value);
    const csv = await request(path + '&format=csv');
    assert.equal(csv.status, 200, csv.json?.message);
    assert.doesNotMatch(csv.bytes.toString('utf8'), /South Hospital|south@example\.test/);
    assert.equal((await request(path + '&format=pdf', { bearer: null })).status, 401);
  });

  await t.test('long and unsupported hospital text stays within supported PDF output', async () => {
    assert.equal((await updateHospital({ name: 'नमूना Hospital', address: 'Long Road '.repeat(45).slice(0, 500) })).status, 200);
    const current = await issueAndPay();
    for (const response of [await invoicePdf(current), await receiptPdf(current),
      await request('/analytics/reports/overview/export?format=pdf&from=' + today + '&to=' + today)]) {
      assert.equal(response.status, 200, response.json?.message);
      assert(pdfPages(response.bytes).length > 0);
      assert(response.bytes.length < 8 * 1024 * 1024);
    }
    assert.equal((await HospitalSettings.findById(HospitalSettings.singletonId)).name, 'नमूना Hospital');
    assert.equal((await Invoice.findById(historical.invoice._id)).issuerSnapshot.name, 'North Hospital');
  });
});
