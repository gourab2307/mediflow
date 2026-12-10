const mongoose = require('mongoose');
const id = (n) => new mongoose.Types.ObjectId(n.toString(16).padStart(24, '0'));
const day = (value) => new Date(value + 'T00:00:00Z');
const referenceTime = day('2026-01-03');
function financialFixture() {
  const invoice = (n, total, status, issuedAt, doctor = id(50), department = id(60)) => ({
    _id: id(n), invoiceNumber: 'DUMMY-INV-' + n, issuedAt: day(issuedAt), status, totalAmountPaise: total,
    doctor, department, currency: 'INR', snapshot: { patientName: 'PRIVATE', doctorName: 'Historical professional', departmentName: 'Historical department' },
  });
  const payment = (n, invoiceId, amount, paymentDate, method = 'Cash') => ({
    _id: id(n), receiptNumber: 'DUMMY-RECEIPT-' + n, invoice: id(invoiceId), amountPaise: amount,
    status: 'Successful', paymentDate: day(paymentDate), currency: 'INR', method, remarks: 'PRIVATE',
  });
  return { invoices: [invoice(1, 1000, 'Issued', '2025-12-01'), invoice(2, 600, 'Issued', '2026-01-01'),
    invoice(3, 400, 'Void', '2026-01-01'), invoice(4, 0, 'Issued', '2026-01-02'), invoice(5, 500, 'Issued', '2026-01-02', id(51), id(61)),
    invoice(6, 100, 'Issued', '2026-01-04')],
  payments: [payment(11, 1, 200, '2026-01-01', 'Cash'), payment(12, 1, 300, '2026-01-02', 'UPI'),
    payment(13, 2, 600, '2026-01-02', 'Card'), payment(14, 3, 100, '2026-01-02', 'Bank Transfer'), payment(15, 1, 100, '2026-01-04')],
  doctors: [{ _id: id(50), name: 'Renamed current professional', department: id(99), isActive: false }, { _id: id(51), name: 'Renamed current professional', isActive: true }],
  departments: [{ _id: id(60), name: 'Renamed current department', isActive: false }],
  };
}
function inventoryFixture() {
  const item = (n, category, extra = {}) => ({ _id: id(n), name: 'Dummy item ' + n, sku: 'DUMMY-' + n, category,
    stockUnit: n === 2 ? 'pack' : 'tablet', tracksExpiry: true, reorderLevel: 4, isArchived: false, ...extra });
  const batch = (n, itemId, quantity, cost, extra = {}) => ({ _id: id(n), batchNumber: 'DUMMY-BATCH-' + n, item: id(itemId), supplier: id(80),
    onHandQuantity: quantity, unitCostPaise: cost, currency: 'INR', isQuarantined: false, expiresOn: day('2026-01-10'), ...extra });
  const movement = (n, type, quantity, cost, extra = {}) => ({ _id: id(n), type, quantity, unitCostPaise: cost,
    recordedAt: day('2026-01-02'), item: id(1), batch: id(10), ...extra });
  return { items: [item(1, 'Medicine'), item(2, 'Consumable', { tracksExpiry: false }), item(3, 'Other'),
    item(4, 'Medical Equipment', { isArchived: true, tracksExpiry: false })],
  suppliers: [{ _id: id(80), name: 'Dummy supplier organization', isArchived: false, email: 'PRIVATE' }],
  departments: [{ _id: id(90), name: 'Dummy department', isActive: true }],
  batches: [batch(10, 1, 2, 100), batch(11, 1, 1, 200, { expiresOn: day('2026-01-03') }),
    batch(12, 1, 3, 100, { expiresOn: day('2026-01-01'), isQuarantined: true }), batch(13, 1, 1, 100, { expiresOn: day('2026-01-01') }),
    batch(14, 1, 1, 500, { expiresOn: null }), batch(15, 1, 0, 999, { isQuarantined: true }),
    batch(16, 2, 3, 11, { expiresOn: null }), batch(17, 4, 1, 1000, { expiresOn: null })],
  movements: [movement(100, 'Receipt', 8, 250, { recordedAt: day('2026-01-01') }),
    movement(101, 'Issue', 2, 100, { department: id(90), operationId: 'DUMMY-OP-201' }),
    movement(102, 'Issue', 1, 200, { department: id(90), operationId: 'DUMMY-OP-201', batch: id(11) }),
    movement(103, 'Adjustment Increase', 1, 100), movement(104, 'Adjustment Decrease', 1, 101), movement(105, 'Disposal', 1, 100),
    movement(106, 'Receipt', 1, 9999, { recordedAt: day('2026-01-04') })],
  operations: ['Receipt', 'Issue', 'Adjustment', 'Adjustment', 'Disposal'].map((type, n) => ({ _id: id(200 + n), type,
    recordedAt: day(n === 0 ? '2026-01-01' : '2026-01-02'), requestFingerprint: 'PRIVATE', result: { totalCostPaise: 100 } })),
  };
}
module.exports = { id, day, referenceTime, financialFixture, inventoryFixture };
