import { Activity, Menu, PanelLeftClose, X } from 'lucide-react';
import { doctorNavigation, LogOut } from './DoctorNavigation.js';
import { doctorInitials } from './doctorDisplay.js';

export default function DoctorSidebar({ user, activePage, expanded, desktop, onSelect, onExpand, onCollapse, onLogout }) {
  return <>
    <div className="flex h-20 items-center justify-between border-b border-mf-border px-4">
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mf-accent text-mf-on-accent"><Activity size={22} aria-hidden="true" /></span>
        {expanded && <span className="truncate text-xl font-bold tracking-tight">Medi<span className="text-mf-accent">Flow</span></span>}
      </div>
      {expanded && <button type="button" onClick={onCollapse} aria-label={desktop ? 'Collapse sidebar' : 'Close navigation'}
        className="rounded-xl p-2 text-mf-muted hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent">{desktop ? <PanelLeftClose size={19} aria-hidden="true" /> : <X size={19} aria-hidden="true" />}</button>}
    </div>
    {!expanded && <button type="button" onClick={onExpand} aria-label="Expand sidebar"
      className="mx-auto mt-4 rounded-xl p-2 text-mf-muted hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><Menu size={21} aria-hidden="true" /></button>}
    <nav aria-label="Doctor navigation" className="min-h-0 flex-1 overflow-y-auto px-3 py-6">
      {expanded && <p className="mb-3 px-3 text-[10px] font-bold tracking-[0.15em] text-mf-muted">DOCTOR WORKSPACE</p>}
      <div className="space-y-1">{doctorNavigation.map(({ name, icon: Icon }) =>
        <button type="button" key={name} onClick={() => onSelect(name)} title={!expanded ? name : undefined}
          aria-label={name} aria-current={activePage === name ? 'page' : undefined}
          className={'flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mf-accent/60 ' +
            (activePage === name ? 'bg-mf-accent-soft text-mf-accent' : 'text-mf-muted hover:bg-mf-soft hover:text-mf-text')}>
          <Icon size={20} className="shrink-0" aria-hidden="true" />{expanded && <span>{name}</span>}
        </button>)}</div>
    </nav>
    <footer className="border-t border-mf-border p-3">
      <div className="flex min-w-0 items-center gap-3 rounded-xl px-2 py-2">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-mf-accent-soft font-bold text-mf-accent">{doctorInitials(user?.name)}</span>
        {expanded && <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{user?.name || 'Doctor'}</p><p className="text-xs text-mf-muted">Doctor</p></div>}
      </div>
      <button type="button" onClick={onLogout} aria-label="Logout" title="Logout"
        className="mt-1 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-mf-muted hover:bg-mf-danger-soft hover:text-mf-danger focus-visible:outline-2 focus-visible:outline-mf-accent">
        <LogOut size={19} aria-hidden="true" />{expanded && 'Logout'}
      </button>
    </footer>
  </>;
}
