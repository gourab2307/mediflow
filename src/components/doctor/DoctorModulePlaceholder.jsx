import { doctorNavigation } from './DoctorNavigation.js';

export default function DoctorModulePlaceholder({ page }) {
  const Icon = doctorNavigation.find((item) => item.name === page)?.icon;
  return <section aria-labelledby="doctor-module-title" className="overflow-hidden rounded-3xl border border-mf-border bg-mf-surface p-6 shadow-sm sm:p-9">
    <div className="flex items-start gap-4">
      {Icon && <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-mf-accent-soft text-mf-accent"><Icon size={24} aria-hidden="true" /></span>}
      <div><p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">Doctor workspace</p>
        <h2 id="doctor-module-title" className="mt-1 text-xl font-bold tracking-tight sm:text-2xl">{page}</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-mf-muted">This section is being prepared. Clinical information and controls will appear here when the {page.toLowerCase()} module is implemented.</p>
      </div>
    </div>
  </section>;
}
