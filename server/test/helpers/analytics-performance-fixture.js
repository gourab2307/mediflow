const { createHash } = require('node:crypto');
const mongoose = require('mongoose');
const DAY = 86400000;
const referenceTime = new Date('2026-12-09T12:00:00Z');
const start = new Date('2025-01-01T00:00:00Z');
const day = (offset) => new Date(start.getTime() + offset * DAY);
const ids = { User: 1, Patient: 2, Doctor: 3, Department: 4, Appointment: 5, Invoice: 6, Payment: 7,
  PatientLifecycleEvent: 8, InventoryItem: 9, Supplier: 10, InventoryBatch: 11, StockMovement: 12, InventoryOperation: 13 };
const id = (name, n) => new mongoose.Types.ObjectId((BigInt(ids[name]) * 100000000n + BigInt(n)).toString(16).padStart(24, '0'));
const scenarios = Object.freeze([
  { name: 'small', patients: 100, doctors: 10, departments: 5, appointments: 1000, items: 20 },
  { name: 'medium', patients: 1000, doctors: 30, departments: 10, appointments: 10000, items: 100 },
  { name: 'larger', patients: 5000, doctors: 100, departments: 20, appointments: 50000, items: 500 },
]);
function generateScenario(size) {
  const data = Object.fromEntries(Object.keys(ids).map((name) => [name, []]));
  const admin = id('User', 0);
  data.User.push({ _id: admin, name: 'Synthetic benchmark administrator', email: 'benchmark-admin@example.invalid',
    password: 'unused-synthetic-hash', role: 'admin', isActive: true });
  for (let n = 0; n < size.departments; n++) data.Department.push({ _id: id('Department', n), name: 'Synthetic department ' + n, isActive: n % 7 !== 0 });
  for (let n = 0; n < size.doctors; n++) {
    data.User.push({ _id: id('User', n + 1), name: 'Synthetic professional ' + n, email: 'benchmark-doctor-' + n + '@example.invalid',
      password: 'unused-synthetic-hash', role: 'doctor', isActive: n % 9 !== 0 });
    data.Doctor.push({ _id: id('Doctor', n), userId: id('User', n + 1), name: 'Synthetic professional ' + n, specialization: 'General medicine',
      qualification: 'Synthetic qualification', experience: 10, phone: '555-0100', department: id('Department', (n + 3) % size.departments),
      consultationFee: 500, availabilityStatus: 'Available', bookingLock: 0, ...(n % 17 ? { isActive: n % 9 !== 0 } : {}), createdAt: start, updatedAt: referenceTime });
  }
  for (let n = 0; n < size.patients; n++) {
    const createdAt = day(Math.floor(n / size.patients * 700));
    const archived = n % 10 === 0;
    data.Patient.push({ _id: id('Patient', n), name: 'PRIVATE-BENCH-PATIENT-' + n, age: 18 + n % 73,
      gender: ['Male', 'Female', 'Other'][n % 3], phone: '555-0100', ...(archived ? { isArchived: true } : n % 23 ? { isArchived: false } : {}), bookingVersion: 0, createdAt, updatedAt: referenceTime });
    if (archived || n % 10 === 1) {
      const at = new Date(Math.min(referenceTime.getTime() - 2 * DAY, createdAt.getTime() + 10 * DAY));
      data.PatientLifecycleEvent.push({ _id: id('PatientLifecycleEvent', n * 2), patient: id('Patient', n), actedBy: admin, action: 'Archive', createdAt: at, updatedAt: at });
      if (!archived) data.PatientLifecycleEvent.push({ _id: id('PatientLifecycleEvent', n * 2 + 1), patient: id('Patient', n), actedBy: admin, action: 'Reactivate', createdAt: new Date(at.getTime() + DAY), updatedAt: referenceTime });
    }
  }
  let invoiceN = 0, paymentN = 0;
  for (let n = 0; n < size.appointments; n++) {
    const dateOffset = Math.floor(n / size.appointments * 707);
    const availablePatients = Math.min(size.patients, Math.floor(dateOffset / 700 * size.patients) + 1);
    const patient = (n * 37) % availablePatients, doctor = n % size.doctors, department = (doctor + Math.floor(dateOffset / 180)) % size.departments;
    const appointmentDate = day(dateOffset);
    const createdAt = new Date(Math.max(data.Patient[patient].createdAt.getTime(), appointmentDate.getTime() - (n % 8) * DAY));
    const status = ['Completed', 'Completed', 'Pending', 'Confirmed', 'Cancelled', 'Rejected'][n % 6];
    data.Appointment.push({ _id: id('Appointment', n), patient: id('Patient', patient), doctor: id('Doctor', doctor), department: id('Department', department), bookedBy: admin,
      appointmentDate, startTime: '09:00', endTime: '09:30', type: n % 3 ? 'In-Person' : 'Teleconsultation', reason: 'PRIVATE-BENCH-REASON',
      status, consultationNotes: status === 'Completed' ? 'PRIVATE-BENCH-NOTE' : '', createdAt, updatedAt: referenceTime });
    if (n % 6 !== 0) continue;
    const total = invoiceN % 19 ? 10000 + invoiceN % 20 * 1000 : 0;
    const issuedAt = new Date(Math.min(day(707).getTime(), appointmentDate.getTime() + DAY));
    const state = invoiceN % 4;
    const invoice = { _id: id('Invoice', invoiceN), invoiceNumber: 'INV-BENCH-' + invoiceN, appointment: id('Appointment', n), patient: id('Patient', patient),
      doctor: id('Doctor', doctor), department: id('Department', department), issuedBy: admin,
      snapshot: { patientName: 'PRIVATE-BENCH-PATIENT-' + patient, doctorName: 'Historical professional ' + doctor, departmentName: 'Historical department ' + department, appointmentDate },
      lineItems: [{ type: 'Consultation', description: 'Synthetic consultation', amountPaise: total }], currency: 'INR', totalAmountPaise: total,
      issuedAt, status: state === 3 ? 'Void' : 'Issued', paymentVersion: 0, createdAt: issuedAt, updatedAt: referenceTime };
    data.Invoice.push(invoice);
    const amounts = !total || state === 2 ? [] : state === 0 ? [total / 2, total / 2] : [state === 1 ? total * 4 / 10 : total / 4];
    for (const [part, amount] of amounts.entries()) {
      const paymentDate = new Date(Math.min(referenceTime.getTime(), issuedAt.getTime() + part * 10 * DAY));
      data.Payment.push({ _id: id('Payment', paymentN), invoice: invoice._id, receiptNumber: 'RCT-BENCH-' + paymentN, amountPaise: amount, currency: 'INR',
        method: ['Cash', 'UPI', 'Card', 'Bank Transfer'][paymentN % 4], status: 'Successful', paymentDate, recordedBy: admin,
        idempotencyKey: 'bench-payment-' + paymentN, remarks: 'PRIVATE-BENCH-PAYMENT-NOTE', createdAt: paymentDate, updatedAt: paymentDate });
      paymentN++;
    }
    invoice.paymentVersion = amounts.length;
    invoiceN++;
  }
  const supplierCount = Math.max(2, Math.ceil(size.items / 5));
  for (let n = 0; n < supplierCount; n++) data.Supplier.push({ _id: id('Supplier', n), name: 'Synthetic supplier organization ' + n, code: 'SOURCE-' + n,
    isArchived: n % 10 === 0, ...(n % 10 === 0 ? { archivedAt: referenceTime, archivedBy: admin } : {}), createdBy: admin, lifecycleVersion: 0, email: 'PRIVATE-BENCH-SUPPLIER-' + n + '@example.invalid', createdAt: start, updatedAt: referenceTime });
  let movementN = 0, operationN = 0;
  function operation(type, at, item, allocations) {
    const number = 'OP-' + operationN.toString(16).padStart(32, '0').toUpperCase();
    const rows = allocations.map(({ batch, before, quantity, movementType }) => {
      const after = before + (['Receipt', 'Adjustment Increase'].includes(movementType) ? quantity : -quantity);
      const movement = { _id: id('StockMovement', movementN), movementNumber: 'MOV-BENCH-' + movementN++, item: item._id, batch: batch._id, type: movementType,
        quantity, quantityBefore: before, quantityAfter: after, unitCostPaise: batch.unitCostPaise,
        ...(movementType === 'Issue' ? { department: id('Department', operationN % size.departments) } : {}),
        reason: 'PRIVATE-BENCH-STOCK-NOTE', recordedBy: admin, recordedAt: at, operationId: number, createdAt: at, updatedAt: at };
      data.StockMovement.push(movement);
      return { movement: movement._id, batch: batch._id, movementNumber: movement.movementNumber, batchNumber: batch.batchNumber,
        quantity, quantityBefore: before, quantityAfter: after, unitCostPaise: batch.unitCostPaise, valuePaise: quantity * batch.unitCostPaise };
    });
    data.InventoryOperation.push({ _id: id('InventoryOperation', operationN), operationNumber: number, idempotencyKey: 'bench-stock-' + operationN,
      type, item: item._id, recordedBy: admin, requestFingerprint: createHash('sha256').update(number).digest('hex'), requestedQuantity: rows.reduce((sum, row) => sum + row.quantity, 0),
      result: { currency: 'INR', allocatedQuantity: rows.reduce((sum, row) => sum + row.quantity, 0), totalCostPaise: rows.reduce((sum, row) => sum + row.valuePaise, 0), allocations: rows },
      recordedAt: at, createdAt: at, updatedAt: at });
    operationN++;
  }
  for (let n = 0; n < size.items; n++) {
    const item = { _id: id('InventoryItem', n), name: 'Synthetic item ' + n, sku: 'ITEM-' + n, category: ['Medicine', 'Consumable', 'Medical Equipment', 'Other'][n % 4],
      stockUnit: ['tablet', 'pack', 'ml'][n % 3], tracksExpiry: n % 3 !== 0, reorderLevel: 10, isArchived: n % 20 === 0, ...(n % 20 === 0 ? { archivedAt: referenceTime, archivedBy: admin } : {}), createdBy: admin, stockVersion: 0, createdAt: start, updatedAt: referenceTime };
    data.InventoryItem.push(item);
    const receivedAt = day(Math.floor(n / size.items * 701));
    const batches = Array.from({ length: 4 }, (_, b) => {
      const index = n * 4 + b;
      const batch = { _id: id('InventoryBatch', index), item: item._id, supplier: id('Supplier', index % supplierCount), batchNumber: 'BATCH-BENCH-' + index,
        receivedAt, receivedQuantity: 20, onHandQuantity: index % 13 ? 17 : 0, unitCostPaise: 100 + index % 20 * 13, currency: 'INR',
        ...(item.tracksExpiry ? { expiresOn: index % 4 === 1 ? day(900) : new Date(receivedAt.getTime() + 90 * DAY) } : {}),
        isQuarantined: index % 11 === 0, ...(index % 11 === 0 ? { quarantinedAt: referenceTime, quarantinedBy: admin, quarantineReason: 'Synthetic hold' } : {}),
        createdBy: admin, createdAt: receivedAt, updatedAt: referenceTime };
      data.InventoryBatch.push(batch); return batch;
    });
    for (const batch of batches) operation('Receipt', receivedAt, item, [{ batch, before: 0, quantity: 20, movementType: 'Receipt' }]);
    operation('Issue', new Date(receivedAt.getTime() + DAY), item, batches.map((batch) => ({ batch, before: 20, quantity: 2, movementType: 'Issue' })));
    for (const batch of batches) {
      operation('Adjustment', new Date(receivedAt.getTime() + 2 * DAY), item, [{ batch, before: 18, quantity: 1, movementType: 'Adjustment Increase' }]);
      operation('Adjustment', new Date(receivedAt.getTime() + 3 * DAY), item, [{ batch, before: 19, quantity: 1, movementType: 'Adjustment Decrease' }]);
      operation('Disposal', new Date(receivedAt.getTime() + 4 * DAY), item, [{ batch, before: 18, quantity: 18 - batch.onHandQuantity, movementType: 'Disposal' }]);
    }
  }
  return { data, admin };
}
async function insertScenario(db, models, size) {
  if (!/^mediflow_integration_[a-f0-9]{32}$/.test(db.databaseName)) throw new Error('Benchmark requires a disposable harness database.');
  for (const Model of Object.values(models)) await Model.collection.deleteMany({});
  const { data, admin } = generateScenario(size);
  for (const [name, rows] of Object.entries(data)) {
    // Samples exercise real schema validation without materializing every document.
    for (const sample of [rows[0], rows.at(-1)]) if (sample) await new models[name](sample).validate();
    for (let offset = 0; offset < rows.length; offset += 500) await models[name].collection.insertMany(rows.slice(offset, offset + 500));
  }
  return { admin, data, counts: Object.fromEntries(Object.entries(data).map(([name, rows]) => [name, rows.length])) };
}
module.exports = { referenceTime, scenarios, generateScenario, insertScenario };
