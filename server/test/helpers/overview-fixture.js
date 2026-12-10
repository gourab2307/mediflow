const { id, day, financialFixture, inventoryFixture } = require('./reporting-fixtures');
function overviewFixture() {
  const financial = financialFixture();
  const stock = inventoryFixture();
  const appt = (n, patient, status, department = id(60), date = '2026-01-02', createdAt = '2025-12-30') => ({
    _id: id(900 + n), patient, doctor: id(50), department, status, appointmentDate: day(date), createdAt: day(createdAt),
    type: 'In-Person', reason: 'PRIVATE', consultationNotes: 'PRIVATE',
  });
  return { ...financial, ...stock, doctors: financial.doctors,
    departments: [...financial.departments, ...stock.departments],
    patients: [{ _id: id(800), createdAt: day('2025-12-01'), name: 'PRIVATE', gender: 'Male', age: 50 },
      { _id: id(801), createdAt: day('2026-01-01'), name: 'PRIVATE', isArchived: true, gender: 'Female', age: 31 },
      { _id: id(802), createdAt: day('2026-01-02'), name: 'PRIVATE', isArchived: false, gender: 'Other', age: 17 },
      { _id: id(803), createdAt: day('2026-01-03'), name: 'PRIVATE' }],
    appointments: [appt(1, id(800), 'Completed'), appt(2, id(800), 'Completed'), appt(3, id(800), 'Cancelled', id(90)),
      appt(4, id(801), 'Pending', id(90), '2026-01-01', '2026-01-01'), appt(5, id(802), 'Confirmed', id(90), '2026-01-02', '2026-01-02'),
      appt(6, id(802), 'Rejected', id(91)), appt(7, null, 'unsupported', null),
      appt(8, id(801), 'Completed', id(60), '2025-12-20'), appt(9, id(802), 'Pending', id(60), '2026-01-03', '2026-01-02')],
  };
}
module.exports = { overviewFixture };
