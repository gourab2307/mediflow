import { useEffect, useRef, useState } from 'react';
import { Bell, Search, X, RefreshCw, ArrowRight, Package, CalendarDays } from 'lucide-react';
import { count, updatedLabel } from '../analytics/analyticsFormat.js';
import { searchCommands } from './adminSearch.js';
import { activeAlertCount, alertSnapshotIsStale } from './dashboardAlerts.js';

const focusable = 'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

function Modal({ open, label, onClose, initialFocus, children }) {
  const dialog = useRef(null);
  const restore = useRef(null);
  useEffect(() => {
    if (!open || !dialog.current) return;
    const node = dialog.current;
    restore.current = document.activeElement;
    node.showModal();
    const frame = requestAnimationFrame(() => (initialFocus?.current ?? node.querySelector(focusable))?.focus());
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      cancelAnimationFrame(frame);
      if (node.open) node.close();
      document.body.style.overflow = previousOverflow;
      if (restore.current?.isConnected) restore.current.focus();
    };
  }, [open, initialFocus]);
  return <dialog ref={dialog} aria-label={label} onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    className="fixed inset-0 m-auto w-[min(94vw,36rem)] max-h-[85dvh] overflow-y-auto rounded-2xl border border-mf-border bg-mf-surface p-0 text-mf-text shadow-2xl backdrop:bg-mf-overlay">
    {children}
  </dialog>;
}

function SearchPalette({ open, onClose, onNavigate }) {
  const input = useRef(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const results = searchCommands(query);
  const select = (page) => { if (onNavigate(page) !== false) onClose(); };
  return <Modal open={open} label="Search admin pages" onClose={onClose} initialFocus={input}>
    <div className="sticky top-0 flex items-center gap-3 border-b border-mf-border bg-mf-surface px-4 py-3"><Search size={19} aria-hidden="true" className="text-mf-muted" />
      <input ref={input} type="search" value={query} onChange={(event) => { setQuery(event.target.value); setSelected(0); }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setSelected((current) => Math.max(0, Math.min(results.length - 1, current + (event.key === 'ArrowDown' ? 1 : -1)))); }
          if (event.key === 'Enter' && results[selected]) { event.preventDefault(); select(results[selected].page); }
        }}
        role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls="admin-command-results" aria-activedescendant={results[selected] ? 'admin-command-' + results[selected].page.replaceAll(' ', '-') : undefined}
        placeholder="Search pages and actions…" aria-label="Search pages and actions" className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-mf-muted" />
      <button type="button" onClick={onClose} aria-label="Close search" className="rounded-lg p-2 text-mf-muted hover:bg-mf-soft"><X size={18} /></button>
    </div>
    <div className="p-2"><p className="px-3 py-2 text-xs font-semibold uppercase tracking-wide text-mf-muted">Admin pages</p>
      {results.length ? <div id="admin-command-results" role="listbox" aria-label="Search results" className="max-h-[55dvh] overflow-y-auto">{results.map((command, index) => <button key={command.page} id={'admin-command-' + command.page.replaceAll(' ', '-')}
        role="option" aria-selected={selected === index} type="button" onMouseEnter={() => setSelected(index)} onClick={() => select(command.page)}
        className={'flex w-full items-center justify-between rounded-xl px-3 py-3 text-left text-sm focus-visible:outline-2 focus-visible:outline-mf-accent ' + (selected === index ? 'bg-mf-accent-soft text-mf-accent' : 'hover:bg-mf-soft')}>
        <span>{command.label}</span><ArrowRight size={16} aria-hidden="true" /></button>)}</div>
        : <p id="admin-command-results" className="px-3 py-8 text-center text-sm text-mf-muted">No pages or navigation actions match “{query}”.</p>}
    </div><p className="border-t border-mf-border px-5 py-3 text-xs text-mf-muted">↑ ↓ to choose · Enter to open · Esc to close</p>
  </Modal>;
}

const valid = (value) => Number.isSafeInteger(value) && value >= 0;
const quantity = (value) => valid(value) ? count(value) : 'Unavailable';

function NotificationPanel({ open, onClose, dashboard, onNavigate }) {
  const { data, lastData, loading, error, stale, refresh } = dashboard;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!open) return;
    const immediate = setTimeout(() => setNow(Date.now()), 0);
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => { clearTimeout(immediate); clearInterval(timer); };
  }, [open]);
  const source = data ?? lastData;
  const alerts = source?.alerts;
  const total = activeAlertCount(alerts);
  const aged = source && alertSnapshotIsStale(source.generatedAt, now);
  const navigate = (page) => { if (onNavigate(page) !== false) onClose(); };
  return <Modal open={open} label="Dashboard alerts" onClose={onClose}>
    <div className="flex items-start justify-between gap-3 border-b border-mf-border p-5"><div><h2 className="text-lg font-bold">Attention required</h2>
      <p className="mt-1 text-xs text-mf-muted">Current inventory alerts and Pending appointments today · UTC</p></div>
      <button type="button" onClick={onClose} aria-label="Close alerts" className="rounded-lg p-2 text-mf-muted hover:bg-mf-soft"><X size={18} /></button></div>
    <div className="max-h-[65dvh] space-y-4 overflow-y-auto p-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-mf-muted">{source ? `Snapshot ${updatedLabel(source.generatedAt)}` : 'Waiting for dashboard snapshot'}{stale && ' · showing previous data'}{aged && ' · older than 5 minutes'}</p>
        <button type="button" onClick={refresh} disabled={loading} className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-mf-accent hover:bg-mf-accent-soft disabled:opacity-60"><RefreshCw size={14} className={loading ? 'motion-safe:animate-spin' : ''} />Refresh</button></div>
      {loading && <p role="status" className="rounded-xl bg-mf-soft p-3 text-sm text-mf-muted">Loading current alerts…</p>}
      {error && <p role="alert" className="rounded-xl bg-mf-danger-soft p-3 text-sm text-mf-danger">{error.message}{source && ' Showing the previous snapshot.'}</p>}
      {!source && !loading && !error && <p className="rounded-xl bg-mf-soft p-3 text-sm text-mf-muted">Alerts are unavailable.</p>}
      {alerts && <>{total === 0n && <p className="rounded-xl bg-mf-soft p-4 text-sm text-mf-muted">No current inventory or pending appointment alerts.</p>}
        <section className="rounded-xl border border-mf-border p-4"><h3 className="flex items-center justify-between gap-2 text-sm font-semibold"><span className="flex items-center gap-2"><Package size={17} className="text-mf-warn" />Inventory alerts</span><span>{count(alerts.inventory.total)}</span></h3>
          {alerts.inventory.data.length ? <ul className="mt-3 space-y-3">{alerts.inventory.data.map((item) => <li key={`${item.batchId ?? item.itemId}:${item.type}`} className="border-t border-mf-border pt-3 text-xs first:border-0 first:pt-0">
            <p className="font-semibold [overflow-wrap:anywhere]">{item.name || item.item?.name || 'Inventory item'} · {item.type?.replaceAll('-', ' ') || 'Alert'}</p>
            {!item.batchId && <p className="mt-1 text-mf-muted">Usable {quantity(item.usableQuantity)} · Reorder threshold {quantity(item.reorderThreshold)}{valid(item.shortfall) ? ` · Shortfall ${count(item.shortfall)}` : ''}</p>}
            {item.batchId && <p className="mt-1 text-mf-muted">Physical {quantity(item.physicalQuantity)} · Usable {quantity(item.usableQuantity)}{item.expiresOn ? ` · Expires ${item.expiresOn.slice(0, 10)} UTC` : ''}</p>}
          </li>)}</ul> : <p className="mt-2 text-xs text-mf-muted">No inventory alerts.</p>}
          {alerts.inventory.total > alerts.inventory.data.length && <p className="mt-2 text-xs text-mf-muted">Showing {count(alerts.inventory.data.length)} of {count(alerts.inventory.total)}.</p>}
          {alerts.inventory.total > 0 && <button type="button" onClick={() => navigate('Inventory')} className="mt-3 text-xs font-semibold text-mf-accent hover:underline">Open Inventory</button>}
        </section>
        <section className="rounded-xl border border-mf-border p-4"><h3 className="flex items-center justify-between gap-2 text-sm font-semibold"><span className="flex items-center gap-2"><CalendarDays size={17} className="text-mf-warn" />Pending today</span><span>{count(alerts.appointments.count)}</span></h3>
          {alerts.appointments.data.length ? <ul className="mt-3 space-y-2">{alerts.appointments.data.map((item) => <li key={item.id} className="text-xs">Appointment awaiting confirmation · {item.startTime} UTC</li>)}</ul> : <p className="mt-2 text-xs text-mf-muted">No Pending appointments today.</p>}
          {alerts.appointments.count > alerts.appointments.data.length && <p className="mt-2 text-xs text-mf-muted">Showing {count(alerts.appointments.data.length)} of {count(alerts.appointments.count)}.</p>}
          {alerts.appointments.count > 0 && <button type="button" onClick={() => navigate('Appointments')} className="mt-3 text-xs font-semibold text-mf-accent hover:underline">Open Appointments</button>}
        </section></>}
    </div>
  </Modal>;
}

export default function AdminTopbarTools({ dashboard, onNavigate }) {
  const [mode, setMode] = useState(null);
  const searchButton = useRef(null);
  const bellButton = useRef(null);
  useEffect(() => {
    const keydown = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        if (document.querySelector('dialog[open]') && mode !== 'search') return;
        event.preventDefault(); setMode('search');
      }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [mode]);
  const current = dashboard.data ?? dashboard.lastData;
  const total = activeAlertCount(current?.alerts);
  return <><button ref={searchButton} type="button" onClick={() => setMode('search')} aria-label="Search admin pages" aria-haspopup="dialog" aria-expanded={mode === 'search'}
      className="inline-flex size-11 items-center justify-center gap-2 rounded-lg border border-mf-border text-mf-muted hover:bg-mf-soft @xl:w-auto @xl:px-3"><Search size={18} aria-hidden="true" /><span className="hidden text-sm @xl:inline">Search</span><kbd className="hidden rounded bg-mf-soft px-1 text-[10px] @2xl:inline">⌘K</kbd></button>
    <button ref={bellButton} type="button" onClick={() => setMode('alerts')} aria-label={total === null ? 'Dashboard alerts' : `Dashboard alerts: ${total.toString()} active`}
      aria-haspopup="dialog" aria-expanded={mode === 'alerts'} className="relative grid size-11 place-items-center rounded-xl border border-mf-border text-mf-muted hover:bg-mf-soft">
      <Bell size={19} aria-hidden="true" />{total > 0n && <span aria-hidden="true" className="absolute right-1 top-0 rounded-full border border-mf-warn bg-mf-warn-soft px-1 text-[10px] font-bold text-mf-warn">{total > 99n ? '99+' : total.toString()}</span>}
    </button>
    {mode === 'search' && <SearchPalette open onClose={() => setMode(null)} onNavigate={onNavigate} />}
    {mode === 'alerts' && <NotificationPanel open onClose={() => setMode(null)} dashboard={dashboard} onNavigate={onNavigate} />}
  </>;
}