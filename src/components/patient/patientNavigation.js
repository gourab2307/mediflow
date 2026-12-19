import { CalendarDays, ClipboardList, CreditCard, FileHeart, LayoutDashboard, Pill, Settings } from 'lucide-react';

export const patientNavigation = Object.freeze([
  { name: 'Overview', icon: LayoutDashboard },
  { name: 'Book Appointment', icon: CalendarDays },
  { name: 'My Appointments', icon: ClipboardList },
  { name: 'Medical Records', icon: FileHeart },
  { name: 'My Prescriptions', icon: Pill },
  { name: 'Billing & Payments', icon: CreditCard },
  { name: 'Settings', icon: Settings },
]);

export function patientInitials(name) {
  return String(name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((part) => Array.from(part)[0]?.toLocaleUpperCase()).join('') || 'P';
}

export function canLeavePatientModule(hasUnsavedChanges, confirmDiscard) {
  return !hasUnsavedChanges?.() || confirmDiscard();
}
