import { patientNavigation } from './patientNavigation.js';

export default function PatientModulePlaceholder({ page }) {
  const Icon = patientNavigation.find((item) => item.name === page)?.icon;
  return <section aria-labelledby="patient-module-title" className="overflow-hidden rounded-3xl border border-mf-border bg-mf-surface p-6 shadow-sm sm:p-9">
    <div className="flex items-start gap-4">
      {Icon && <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-mf-accent-soft text-mf-accent"><Icon size={24} aria-hidden="true" /></span>}
      <div><p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">Patient workspace</p>
        <h2 id="patient-module-title" className="mt-1 text-xl font-bold tracking-tight sm:text-2xl">{page}</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-mf-muted">This section is being prepared. Your {page.toLowerCase()} information and controls will appear here when this module is available.</p>
      </div>
    </div>
  </section>;
}
