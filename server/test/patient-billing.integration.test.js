const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');
const { pdfPages } = require('./helpers/report-export-fixtures');

test('patient billing summary and invoices preserve ownership and exact paise rules', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1',
}, async (t) => {
  const { models, baseUrl } = await startIntegrationApp(t);
  const { User, Patient, Doctor, Department, Appointment, Invoice, Payment } = models;
  const account = (role) => User.create({ name: 'Synthetic ' + role,
    email: randomUUID() + '@example.test', password: 'unused', role });
  const [ownerUser, otherUser, doctorUser, admin] = await Promise.all([
    account('patient'), account('patient'), account('doctor'), account('admin'),
  ]);
  const [owner, other] = await Promise.all([
    Patient.create({ userId: ownerUser._id, name: 'Billing owner', age: 33,
      gender: 'Other', phone: 'PRIVATE PHONE' }),
    Patient.create({ userId: otherUser._id, name: 'Other patient', age: 34,
      gender: 'Other', phone: 'PRIVATE OTHER PHONE' }),
  ]);
  const department = await Department.create({ name: 'Care' });
  const doctor = await Doctor.create({ userId: doctorUser._id, name: 'Dr. Synthetic',
    specialization: 'General', qualification: 'MD', experience: 2,
    phone: 'PRIVATE DOCTOR PHONE', department: department._id, consultationFee: 100 });
  const request = async (path, user = ownerUser, claims = {}) => {
    const response = await fetch(baseUrl + path, { headers: user ? {
      Authorization: 'Bearer ' + jwt.sign({ sub: user.id, ...claims }, process.env.JWT_SECRET),
    } : {} });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  const summaryPath = '/api/patient/billing/summary';
  const invoicesPath = '/api/patient/billing/invoices';
  const empty = await request(summaryPath);
  assert.equal(empty.status, 200, JSON.stringify(empty.body));
  assert.deepEqual(empty.body.data, {
    currency: 'INR', totalBilledPaise: 0, totalPaidPaise: 0, totalOutstandingPaise: 0,
    invoiceCounts: { total: 0, issued: 0, void: 0 },
    paymentStatuses: { Paid: 0, 'Partially Paid': 0, Unpaid: 0, Void: 0 },
  });
  assert.deepEqual((await request(invoicesPath)).body.pagination,
    { page: 1, limit: 10, total: 0, totalPages: 0 });
  const createInvoice = async (patient, number, day, total, status = 'Issued') => {
    const appointment = await Appointment.create({ patient: patient._id, doctor: doctor._id,
      department: department._id, bookedBy: admin._id,
      appointmentDate: new Date(`2026-12-${day}T00:00:00.000Z`),
      startTime: '09:00', endTime: '09:30', reason: 'PRIVATE REASON', status: 'Completed' });
    return Invoice.create({ invoiceNumber: number, appointment: appointment._id,
      patient: patient._id, doctor: doctor._id, department: department._id,
      issuedBy: admin._id, issuedByName: 'PRIVATE ADMIN NAME',
      ...(number === 'INV-ZERO' ? {} : { issuerSnapshot: {
        name: 'Historical Hospital', address: '1 Historical Street',
        phone: '+91 55555', email: 'historical@example.test' } }),
      snapshot: { patientName: 'PRIVATE PATIENT NAME', doctorName: 'Historical doctor',
        departmentName: 'Historical department', appointmentDate: appointment.appointmentDate },
      lineItems: [{ type: 'Consultation', description: 'Consultation', amountPaise: total }],
      totalAmountPaise: total, issuedAt: new Date(`2026-12-${day}T12:00:00.000Z`), status });
  };
  const pay = (invoice, amount, method = 'Cash', date = '2026-12-16') => Payment.create({ invoice: invoice._id,
    receiptNumber: 'REC-' + randomUUID(), amountPaise: amount, method,
    recordedBy: admin._id, recordedByName: 'PRIVATE ADMIN NAME',
    ...(invoice.invoiceNumber === 'INV-PARTIAL' ? { issuerSnapshot: {
      name: 'Historical Receipt Hospital', address: '2 Historical Street',
      phone: '+91 66666', email: 'receipt@example.test' } } : {}),
    idempotencyKey: randomUUID(), paymentDate: new Date(date + 'T12:00:00.000Z'),
    remarks: 'PRIVATE ADMIN NOTE', transactionReference: 'PRIVATE REFERENCE' });
  const unpaid = await createInvoice(owner, 'INV-UNPAID', '01', 1001);
  const partial = await createInvoice(owner, 'INV-PARTIAL', '02', 1003);
  const full = await createInvoice(owner, 'INV-FULL', '03', 207);
  const voided = await createInvoice(owner, 'INV-VOID', '04', 709, 'Void');
  const zero = await createInvoice(owner, 'INV-ZERO', '05', 0);
  const otherInvoice = await createInvoice(other, 'INV-OTHER', '06', 99999);
  await Promise.all([pay(partial, 301), pay(full, 207), pay(voided, 101)]);
  const summary = await request(summaryPath);
  assert.equal(summary.status, 200, JSON.stringify(summary.body));
  assert.equal(summary.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(summary.body.data, {
    currency: 'INR', totalBilledPaise: 2211, totalPaidPaise: 609,
    totalOutstandingPaise: 1703,
    invoiceCounts: { total: 5, issued: 4, void: 1 },
    paymentStatuses: { Paid: 2, 'Partially Paid': 1, Unpaid: 1, Void: 1 },
  });
  const list = await request(invoicesPath + '?limit=2');
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.deepEqual(list.body.pagination, { page: 1, limit: 2, total: 5, totalPages: 3 });
  assert.deepEqual(list.body.data.map((row) => row.invoiceNumber), ['INV-ZERO', 'INV-VOID']);
  assert.deepEqual((await request(invoicesPath + '?limit=2&page=3')).body.data.map((row) => row.invoiceNumber),
    ['INV-UNPAID']);
  assert.deepEqual(list.body.data[0], { id: zero.id, invoiceNumber: 'INV-ZERO',
    issuedAt: '2026-12-05T12:00:00.000Z', doctorName: 'Historical doctor',
    departmentName: 'Historical department', currency: 'INR', totalAmountPaise: 0,
    amountPaidPaise: 0, outstandingBalancePaise: 0, paymentStatus: 'Paid', status: 'Issued' });
  assert.equal(list.body.data[1].amountPaidPaise, 101);
  assert.equal(list.body.data[1].outstandingBalancePaise, 0);
  assert.equal(list.body.data[1].paymentStatus, 'Void');
  assert.equal((await request(invoicesPath + '?paymentStatus=Partially%20Paid')).body.data[0].id, partial.id);
  assert.equal((await request(invoicesPath + '?paymentStatus=Unpaid')).body.data[0].id, unpaid.id);
  assert.equal((await request(invoicesPath + '?search=FULL')).body.pagination.total, 1);
  assert.equal((await request(invoicesPath + '?search=INV.')).body.pagination.total, 0);
  assert.deepEqual((await request(invoicesPath + '?from=2026-12-02&to=2026-12-03')).body.data
    .map((row) => row.invoiceNumber), ['INV-FULL', 'INV-PARTIAL']);
  assert.equal((await request(invoicesPath, otherUser)).body.pagination.total, 1);
  assert.equal((await request(summaryPath, otherUser)).body.data.totalBilledPaise, 99999);

  const later = await pay(partial, 201, 'UPI', '2026-12-17');
  const foreignPayment = await pay(otherInvoice, 100, 'Card', '2026-12-18');
  const invoiceDetail = await request(invoicesPath + '/' + partial.id);
  assert.equal(invoiceDetail.status, 200, JSON.stringify(invoiceDetail.body));
  assert.equal(invoiceDetail.headers.get('cache-control'), 'private, no-store');
  const partialList = await request(invoicesPath + '?search=PARTIAL');
  for (const key of Object.keys(partialList.body.data[0])) {
    assert.deepEqual(invoiceDetail.body.data[key], partialList.body.data[0][key]);
  }
  assert.deepEqual(invoiceDetail.body.data.snapshot, {
    patientName: 'PRIVATE PATIENT NAME', doctorName: 'Historical doctor',
    departmentName: 'Historical department', appointmentDate: '2026-12-02T00:00:00.000Z',
  });
  assert.deepEqual(invoiceDetail.body.data.lineItems,
    [{ type: 'Consultation', description: 'Consultation', amountPaise: 1003 }]);
  assert.equal(invoiceDetail.body.data.amountPaidPaise, 502);
  assert.equal(invoiceDetail.body.data.outstandingBalancePaise, 501);
  assert.equal(invoiceDetail.body.data.paymentStatus, 'Partially Paid');
  assert.equal((await request(invoicesPath + '/' + voided.id)).body.data.paymentStatus, 'Void');
  assert.equal((await request(invoicesPath + '/' + zero.id)).body.data.paymentStatus, 'Paid');
  assert.equal((await request(invoicesPath + '/' + otherInvoice.id)).status, 404);
  assert.equal((await request(invoicesPath + '/bad')).status, 400);
  assert.equal((await request(invoicesPath + '/' + partial.id + '?extra=1')).status, 400);
  assert.equal((await request(summaryPath)).body.data.totalPaidPaise, 810);
  assert.equal((await request(summaryPath)).body.data.totalOutstandingPaise, 1502);

  const paymentsPath = '/api/patient/billing/payments';
  const paymentList = await request(paymentsPath + '?limit=2');
  assert.equal(paymentList.status, 200, JSON.stringify(paymentList.body));
  assert.equal(paymentList.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(paymentList.body.pagination, { page: 1, limit: 2, total: 4, totalPages: 2 });
  assert.equal(paymentList.body.data[0].id, later.id);
  assert.equal((await request(paymentsPath + '?limit=2&page=2')).body.data.length, 2);
  const paymentDetail = await request(paymentsPath + '/' + later.id);
  assert.equal(paymentDetail.status, 200);
  assert.deepEqual(paymentDetail.body.data, {
    id: later.id, receiptNumber: later.receiptNumber,
    invoice: { id: partial.id, invoiceNumber: 'INV-PARTIAL' },
    currency: 'INR', amountPaise: 201, method: 'UPI',
    paymentDate: '2026-12-17T12:00:00.000Z',
  });
  assert.deepEqual(paymentList.body.data[0], paymentDetail.body.data);
  assert.equal((await request(paymentsPath + '?method=UPI')).body.pagination.total, 1);
  assert.equal((await request(paymentsPath + '?invoiceId=' + partial.id)).body.pagination.total, 2);
  assert.equal((await request(paymentsPath + '?receiptNumber=' + encodeURIComponent(later.receiptNumber)))
    .body.pagination.total, 1);
  assert.equal((await request(paymentsPath + '?receiptNumber=REC.')).body.pagination.total, 0);
  assert.equal((await request(paymentsPath + '?from=2026-12-17&to=2026-12-17')).body.pagination.total, 1);
  assert.equal((await request(paymentsPath + '?invoiceId=' + otherInvoice.id)).body.pagination.total, 0);
  assert.equal((await request(paymentsPath, otherUser)).body.pagination.total, 1);
  assert.equal((await request(paymentsPath + '/' + foreignPayment.id)).status, 404);
  assert.equal((await request(paymentsPath + '/bad')).status, 400);
  assert.equal((await request(paymentsPath + '/' + later.id + '?extra=1')).status, 400);
  for (const query of ['?limit=0', '?limit=101', '?page=0', '?method=Bitcoin',
    '?invoiceId=bad', '?from=2026-02-30', '?from=2026-12-18&to=2026-12-17', '?extra=1']) {
    assert.equal((await request(paymentsPath + query)).status, 400);
  }
  for (const response of [paymentList, paymentDetail]) {
    assert.ok(!JSON.stringify(response.body).includes('PRIVATE'));
    assert.ok(!JSON.stringify(response.body).includes('idempotencyKey'));
    assert.ok(!JSON.stringify(response.body).includes('recordedBy'));
  }

  const pdf = async (path, user = ownerUser) => {
    const response = await fetch(baseUrl + path, { headers: user ? {
      Authorization: 'Bearer ' + jwt.sign({ sub: user.id }, process.env.JWT_SECRET),
    } : {} });
    const bytes = Buffer.from(await response.arrayBuffer());
    return { status: response.status, headers: response.headers, bytes };
  };
  const invoicePdf = (invoice) => invoicesPath + '/' + invoice.id + '/pdf';
  const receiptPdf = (payment) => paymentsPath + '/' + payment.id + '/receipt/pdf';
  assert.equal((await pdf(invoicePdf(partial), null)).status, 401);
  assert.equal((await pdf(invoicePdf(partial), doctorUser)).status, 403);
  assert.equal((await pdf(invoicePdf(otherInvoice))).status, 404);
  assert.equal((await pdf(receiptPdf(foreignPayment))).status, 404);
  assert.equal((await pdf(invoicePdf(partial) + '?extra=1')).status, 400);
  assert.equal((await pdf(receiptPdf(later) + '?extra=1')).status, 400);
  assert.equal((await pdf(invoicesPath + '/bad/pdf')).status, 400);
  assert.equal((await pdf(paymentsPath + '/bad/receipt/pdf')).status, 400);
  const invoiceDocument = await pdf(invoicePdf(partial));
  assert.equal(invoiceDocument.status, 200);
  assert.equal(invoiceDocument.headers.get('content-type'), 'application/pdf');
  assert.equal(invoiceDocument.headers.get('x-content-type-options'), 'nosniff');
  assert.match(invoiceDocument.headers.get('cache-control'), /private, no-store/);
  assert.match(invoiceDocument.headers.get('content-disposition'), /^attachment; filename="invoice-INV-PARTIAL\.pdf"$/);
  const invoiceText = pdfPages(invoiceDocument.bytes).join('\n');
  for (const value of ['MediFlow', 'Historical Hospital', '1 Historical Street',
    'INV-PARTIAL', 'Historical doctor', 'Historical department', 'Partially Paid',
    'INR 10.03', 'INR 5.02', 'INR 5.01', 'Patient billing copy']) {
    assert.ok(invoiceText.includes(value), `Missing invoice PDF content: ${value}`);
  }
  assert.ok(invoiceText.replace(/\s+/g, '').includes(later.receiptNumber));
  assert.ok(!/PRIVATE ADMIN|PRIVATE REASON|PRIVATE REFERENCE|PRIVATE ADMIN NOTE|Administrative billing record/
    .test(invoiceText));
  const receiptDocument = await pdf(receiptPdf(later));
  assert.equal(receiptDocument.status, 200);
  assert.equal(receiptDocument.headers.get('content-type'), 'application/pdf');
  assert.equal(receiptDocument.headers.get('x-content-type-options'), 'nosniff');
  assert.match(receiptDocument.headers.get('content-disposition'), /^attachment; filename="receipt-REC-[a-z0-9-]+\.pdf"$/i);
  const receiptText = pdfPages(receiptDocument.bytes).join('\n');
  for (const value of ['MediFlow', 'Historical Receipt Hospital', '2 Historical Street',
    later.receiptNumber, 'INV-PARTIAL', 'INR 2.01', 'UPI']) {
    assert.ok(receiptText.includes(value), `Missing receipt PDF content: ${value}`);
  }
  assert.ok(!/PRIVATE ADMIN|PRIVATE REFERENCE|PRIVATE ADMIN NOTE|Recorded by|Remarks|Transaction reference/
    .test(receiptText));
  const voidPayment = await Payment.findOne({ invoice: voided._id });
  const voidReceipt = await pdf(receiptPdf(voidPayment));
  assert.equal(voidReceipt.status, 200);
  assert.ok(pdfPages(voidReceipt.bytes).join('\n').includes(voidPayment.receiptNumber));
  const legacyInvoice = await pdf(invoicePdf(zero));
  assert.equal(legacyInvoice.status, 200);
  assert.ok(pdfPages(legacyInvoice.bytes).join('\n').includes('MediFlow'));
  for (const response of [summary, list]) {
    assert.ok(!JSON.stringify(response.body).includes('PRIVATE'));
    assert.ok(!JSON.stringify(response.body).includes('paymentVersion'));
    assert.ok(!JSON.stringify(response.body).includes('issuedBy'));
  }
  assert.equal((await request(summaryPath, null)).status, 401);
  assert.equal((await request(summaryPath, doctorUser)).status, 403);
  for (const query of ['?limit=0', '?limit=101', '?page=0', '?paymentStatus=Bad',
    '?from=2026-02-30', '?from=2026-12-03&to=2026-12-02', '?extra=1']) {
    assert.equal((await request(invoicesPath + query)).status, 400);
  }
  assert.equal((await request(summaryPath + '?extra=1')).status, 400);
  await Patient.updateOne({ _id: owner._id }, { $set: { isArchived: true } });
  assert.equal((await request(summaryPath)).status, 403);
  assert.equal((await request(paymentsPath)).status, 403);
  assert.equal((await pdf(invoicePdf(partial))).status, 403);
  assert.equal((await pdf(receiptPdf(later))).status, 403);
  await Patient.updateOne({ _id: owner._id }, { $set: { isArchived: false } });
  assert.equal((await request(invoicesPath)).body.pagination.total, 5);
  assert.equal((await request(paymentsPath)).body.pagination.total, 4);
  await Invoice.collection.updateOne({ _id: full._id }, { $unset: { totalAmountPaise: '' } });
  assert.equal((await request(summaryPath)).status, 500);
  assert.equal((await request(invoicesPath)).status, 500);
  await Invoice.collection.updateOne({ _id: full._id }, { $set: { totalAmountPaise: 207 } });
  await Payment.collection.updateOne({ invoice: partial._id }, { $unset: { amountPaise: '' } });
  assert.equal((await request(summaryPath)).status, 500);
  assert.equal((await request(invoicesPath)).status, 500);
});
