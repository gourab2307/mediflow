import { Activity, CalendarDays, ClipboardCheck, CreditCard, FileHeart, LockKeyhole,
  Package, Settings, ShieldCheck, Stethoscope, UserRound, Building2 } from 'lucide-react';

const moduleIcons = { Authentication: ShieldCheck, Patient: UserRound, Appointment: CalendarDays,
  Clinical: Stethoscope, Billing: CreditCard, Inventory: Package, Administration: Settings };
const labels = {
  ProfileUpdate: 'Administrator profile updated', PasswordChange: 'Administrator password changed',
  HospitalSettingsUpdate: 'Hospital information updated', UserUpdate: 'User account updated',
  DoctorSelfProfileUpdate: 'Doctor profile updated', DoctorSelfAvailabilityChange: 'Doctor availability changed',
  DoctorPasswordChange: 'Doctor password changed', PatientPasswordChange: 'Patient password changed',
  AvailabilityUpdate: 'Doctor working hours updated', ScheduleExceptionUpsert: 'Schedule exception saved',
  ScheduleExceptionDelete: 'Schedule exception removed', ConsultationFinalize: 'Consultation finalized',
  MedicalRecordRelease: 'Medical record released',
};
export const activityRoleStyles = Object.freeze({
  admin: 'bg-mf-violet-soft text-mf-violet',
  doctor: 'bg-mf-success-soft text-mf-success',
  patient: 'bg-mf-accent-soft text-mf-accent',
});
export const activityRoleLabels = Object.freeze({ admin: 'Administrator', doctor: 'Doctor', patient: 'Patient' });
export function activityActionLabel(value, module) {
  if (module === 'Patient' && value === 'Update') return 'Patient profile updated';
  return labels[value] ?? String(value ?? '').replace(/([a-z])([A-Z])/g, '$1 $2');
}
export function activityIcon(module, action) {
  if (module === 'Clinical' && action === 'MedicalRecordRelease') return FileHeart;
  if (module === 'Clinical' && action === 'ConsultationFinalize') return ClipboardCheck;
  if (module === 'Clinical' && action?.startsWith('Department')) return Building2;
  if (module === 'Authentication' && action?.includes('Password')) return LockKeyhole;
  return moduleIcons[module] ?? Activity;
}
// Explicit display projection prevents audit metadata or entity references from
// reaching the list or dashboard timeline, even if a response adds them later.
export function safeActivityView(row) {
  return { id: row.id, module: row.module, action: row.action,
    actionLabel: activityActionLabel(row.action, row.module), summary: row.summary, timestamp: row.timestamp,
    actor: { name: row.actor?.name || 'Unknown user', role: row.actor?.role || 'unknown' } };
}
