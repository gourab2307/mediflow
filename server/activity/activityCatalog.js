// Labels are code-owned so callers cannot put patient details into summaries.
const actions = Object.freeze({
  Patient: Object.freeze({ Create: 'Patient profile created', Update: 'Patient profile updated', Archive: 'Patient profile archived', Reactivate: 'Patient profile reactivated' }),
  Authentication: Object.freeze({ Register: 'Patient account registered', Login: 'Account login succeeded', DoctorPasswordChange: 'Doctor password changed', PatientPasswordChange: 'Patient password changed' }),
  Appointment: Object.freeze({ Create: 'Appointment created', StatusChange: 'Appointment status changed' }),
  Clinical: Object.freeze({ DoctorSelfProfileUpdate: 'Doctor profile updated', DoctorSelfAvailabilityChange: 'Doctor availability status changed', AvailabilityUpdate: 'Doctor availability updated', ScheduleExceptionUpsert: 'Doctor schedule exception saved', ScheduleExceptionDelete: 'Doctor schedule exception removed', ConsultationFinalize: 'Consultation finalized', MedicalRecordRelease: 'Medical record released to patient', DoctorCreate: 'Doctor profile created', DoctorUpdate: 'Doctor profile updated', DoctorDeactivate: 'Doctor profile deactivated', DoctorReactivate: 'Doctor profile reactivated', DepartmentCreate: 'Department created', DepartmentUpdate: 'Department updated', DepartmentDeactivate: 'Department deactivated', DepartmentReactivate: 'Department reactivated' }),
  Billing: Object.freeze({ InvoiceIssue: 'Invoice issued', InvoiceVoid: 'Invoice voided', PaymentRecord: 'Payment recorded' }),
  Inventory: Object.freeze({ Quarantine: 'Inventory batch quarantined', Release: 'Inventory batch released',
    Receipt: 'Stock received', Issue: 'Stock issued', Adjustment: 'Stock adjusted', Disposal: 'Stock disposed', ItemCreate: 'Inventory item created', ItemUpdate: 'Inventory item updated', ItemArchive: 'Inventory item archived', ItemReactivate: 'Inventory item reactivated', SupplierCreate: 'Supplier created', SupplierUpdate: 'Supplier updated', SupplierArchive: 'Supplier archived', SupplierReactivate: 'Supplier reactivated' }),
  Administration: Object.freeze({ UserUpdate: 'User account updated', ProfileUpdate: 'Administrator profile updated', PasswordChange: 'Administrator password changed', HospitalSettingsUpdate: 'Hospital settings updated' }),
});

const entities = Object.freeze({
  Patient: Object.freeze(['Patient']),
  Authentication: Object.freeze(['User']),
  Appointment: Object.freeze(['Appointment']),
  Clinical: Object.freeze(['Doctor', 'Department', 'Consultation', 'MedicalRecordRelease', 'DoctorAvailability', 'DoctorScheduleException']),
  Billing: Object.freeze(['Invoice', 'Payment']),
  Inventory: Object.freeze(['InventoryBatch', 'InventoryItem', 'InventoryOperation', 'StockMovement', 'Supplier']),
  Administration: Object.freeze(['User', 'HospitalSettings']),
});

module.exports = { actions, entities };
