import { useState } from 'react';
import { ArrowRight, CalendarDays, ClipboardList, Package, Clock3, Users, UserRound, Building2, CreditCard, Settings, ShieldCheck } from 'lucide-react';
import { AnalyticsPanel } from '../analytics/AnalyticsUi.jsx';
import { DepartmentChart } from '../analytics/AnalyticsCharts.jsx';
import { count, outcomeRows, utcDate, updatedLabel } from '../analytics/analyticsFormat.js';

const cardLink = 'inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-mf-accent hover:bg-mf-accent-soft focus-visible:outline-2 focus-visible:outline-mf-accent';
const safeTime = (value) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : 'Time unavailable';
const timestamp = (value) => value && Number.isFinite(Date.parse(value)) ? updatedLabel(value) : 'Time unavailable';
const activityIcons = { Patient: Users, Appointment: CalendarDays, Clinical: UserRound, Billing: CreditCard,
  Inventory: Package, Administration: Settings, Authentication: ShieldCheck };

export function DashboardOutcomes({ outcomes, scheduled }) {
  const rows = outcomeRows(outcomes);
  const [active, setActive] = useState(null);
  const selected = rows.find((row) => row.status === active) ?? rows[0];
  const total = rows.reduce((sum, row) => sum + BigInt(row.value), 0n);
  return <AnalyticsPanel title="Appointment outcomes" description="Current statuses of appointments scheduled in the selected UTC period.">
    {!rows.length ? <p className="rounded-xl bg-mf-soft p-4 text-sm text-mf-muted">No appointments were scheduled in this period.</p> : <div className="flex flex-wrap items-center gap-5">
      <svg viewBox="0 0 144 144" role="img" aria-label={`Appointment outcomes for ${count(scheduled)} scheduled appointments. Select a status below for its exact count.`} className="mx-auto size-36 shrink-0">
        {rows.map((row, index) => { const share = Number(BigInt(row.value) * 10000n / total) / 100;
          const start = Number(rows.slice(0, index).reduce((sum, entry) => sum + BigInt(entry.value), 0n) * 10000n / total) / 100;
          return <circle key={row.status} cx="72" cy="72" r="54" pathLength="100" fill="none" stroke={row.color} strokeWidth="13"
            strokeDasharray={`${share} ${100 - share}`} strokeDashoffset={-start} transform="rotate(-90 72 72)"><title>{row.status}: {count(row.value)}</title></circle>; })}
        <text x="72" y="68" textAnchor="middle" fill="var(--color-text)" fontSize="16" fontWeight="600">{count(selected.value).length > 10 ? 'Count' : count(selected.value)}</text>
        <text x="72" y="86" textAnchor="middle" fill="var(--color-text-muted-strong)" fontSize="10">{selected.status}</text>
      </svg>
      <div className="min-w-0 flex-1"><div role="group" aria-label="Inspect appointment outcome" className="space-y-1">{rows.map((row) => <button key={row.status} type="button" aria-pressed={selected.status === row.status}
        onClick={() => setActive(row.status)} className={'flex w-full items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left text-sm focus-visible:outline-2 focus-visible:outline-mf-accent ' + (selected.status === row.status ? 'bg-mf-soft' : 'hover:bg-mf-soft')}>
        <span className="flex items-center gap-2"><span className="size-2 rounded-full" style={{ backgroundColor: row.color }} />{row.status}</span><span className="font-semibold tabular-nums">{count(row.value)}</span></button>)}</div>
        <p aria-live="polite" className="mt-2 text-xs text-mf-muted">{selected.status}: {count(selected.value)} of {count(scheduled)} scheduled appointments.</p>
      </div>
    </div>}
  </AnalyticsPanel>;
}

export function DashboardDepartments({ departments, onNavigate }) {
  return <AnalyticsPanel title="Department activity" description="Scheduled appointments in the selected UTC period; includes Other and Unattributed when present."
    action={<button type="button" onClick={() => onNavigate('Departments')} className={cardLink}>Departments <ArrowRight size={14} aria-hidden="true" /></button>}>
    <DepartmentChart departments={departments} compactIds />
  </AnalyticsPanel>;
}

export function TodaySchedule({ today, onNavigate }) {
  const shown = today.schedule.length;
  return <AnalyticsPanel title="Today's schedule" description={`${utcDate(today.date)} · UTC · ${count(today.scheduledCount)} Pending or Confirmed`}
    action={<button type="button" onClick={() => onNavigate('Appointments')} className={cardLink}>Appointments <ArrowRight size={14} aria-hidden="true" /></button>}>
    {shown ? <ol className="divide-y divide-mf-border">{today.schedule.map((row) => <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 first:pt-0 last:pb-0">
      <span className="min-w-14 rounded-lg bg-mf-accent-soft px-2 py-1 text-center text-xs font-bold tabular-nums text-mf-accent">{safeTime(row.startTime)}</span>
      <div className="min-w-0 flex-1"><p className="text-sm font-semibold [overflow-wrap:anywhere]">{row.department?.name || 'Unknown department'}</p><p className="text-xs text-mf-muted [overflow-wrap:anywhere]">{row.doctor?.name || 'Unknown doctor'} · {row.type || 'Type unavailable'}</p></div>
      <span className="rounded-full bg-mf-soft px-2 py-1 text-xs text-mf-secondary">{row.status}</span>
    </li>)}</ol> : <p className="rounded-xl bg-mf-soft p-4 text-sm text-mf-muted">{today.scheduledCount ? 'The schedule list is unavailable. Open Appointments to review today’s bookings.' : 'No Pending or Confirmed appointments are scheduled today.'}</p>}
    {today.scheduledCount > shown && <p className="mt-3 text-xs text-mf-muted">Showing {count(shown)} of {count(today.scheduledCount)} appointments. Open Appointments for the full schedule.</p>}
  </AnalyticsPanel>;
}

function AlertSection({ title, icon: Icon, countValue, shown, children, onOpen, target }) {
  return <div className="rounded-xl border border-mf-border bg-mf-soft p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h4 className="flex items-center gap-2 text-sm font-semibold"><Icon size={16} aria-hidden="true" className="text-mf-warn" />{title}</h4><span className="rounded-full bg-mf-warn-soft px-2 py-0.5 text-xs font-bold text-mf-warn">{count(countValue)}</span></div>
    {countValue ? <>{children}{countValue > shown && <p className="mt-2 text-xs text-mf-muted">Showing {count(shown)} of {count(countValue)}.</p>}
      <button type="button" onClick={() => onOpen(target)} className={cardLink}>Open {target} <ArrowRight size={14} aria-hidden="true" /></button></>
      : <p className="mt-2 text-xs text-mf-muted">No items need attention in this group.</p>}
  </div>;
}

export function AttentionRequired({ alerts, onNavigate }) {
  return <AnalyticsPanel title="Attention required" description="Current inventory alerts and appointments still Pending today.">
    <div className="space-y-3">
      <AlertSection title="Inventory" icon={Package} countValue={alerts.inventory.total} shown={alerts.inventory.data.length} onOpen={onNavigate} target="Inventory">
        <ul className="mt-3 space-y-2">{alerts.inventory.data.map((item) => <li key={`${item.batchId ?? item.itemId}:${item.type}`} className="rounded-lg bg-mf-surface p-2 text-xs">
          <div className="flex flex-wrap justify-between gap-x-2"><span className="min-w-0 font-medium [overflow-wrap:anywhere]">{item.name || item.item?.name || 'Inventory item'}</span><span className="text-mf-warn">{item.type?.replaceAll('-', ' ') || 'Alert'}</span></div>
          {item.type === 'low-stock' && <p className="mt-1 text-mf-muted">Usable {count(item.usableQuantity)} · Reorder threshold {count(item.reorderThreshold)}{Number.isSafeInteger(item.shortfall) ? ` · Shortfall ${count(item.shortfall)}` : ''}</p>}
        </li>)}</ul>
      </AlertSection>
      <AlertSection title="Pending appointments" icon={CalendarDays} countValue={alerts.appointments.count} shown={alerts.appointments.data.length} onOpen={onNavigate} target="Appointments">
        <ul className="mt-3 space-y-2">{alerts.appointments.data.map((item) => <li key={item.id} className="flex justify-between gap-2 text-xs"><span>Appointment awaiting confirmation</span><span className="font-semibold tabular-nums">{safeTime(item.startTime)} UTC</span></li>)}</ul>
      </AlertSection>
    </div>
  </AnalyticsPanel>;
}

export function RecentActivity({ activity, onNavigate }) {
  return <AnalyticsPanel title="Recent activity" description="Latest recorded hospital actions · timestamps in UTC"
    action={<button type="button" onClick={() => onNavigate('Activity Logs')} className={cardLink}>Activity Logs <ArrowRight size={14} aria-hidden="true" /></button>}>
    {activity.data.length ? <ol className="space-y-0">{activity.data.map((row) => { const Icon = row.module === 'Clinical' && row.action?.startsWith('Department') ? Building2 : activityIcons[row.module] ?? ClipboardList;
      return <li key={row.id} className="relative flex gap-3 pb-4 last:pb-0">
      <span className="relative z-10 grid size-8 shrink-0 place-items-center rounded-full bg-mf-accent-soft text-mf-accent"><Icon size={15} aria-hidden="true" /></span>
      <div className="min-w-0 flex-1 border-b border-mf-border pb-3 last:border-0"><div className="flex flex-wrap items-baseline justify-between gap-2"><p className="text-sm font-semibold [overflow-wrap:anywhere]">{row.summary}</p><span className="text-xs text-mf-muted">{timestamp(row.timestamp)}</span></div>
        <p className="mt-1 text-xs text-mf-secondary [overflow-wrap:anywhere]">{row.module} · {row.action} · {row.actor?.name || 'Unknown user'} ({row.actor?.role || 'Unknown role'})</p>
      </div>
    </li>; })}</ol> : <div className="flex items-center gap-2 rounded-xl bg-mf-soft p-4 text-sm text-mf-muted"><Clock3 size={18} aria-hidden="true" />No recorded activity yet.</div>}
    {activity.data.length === activity.limit && <p className="mt-3 text-xs text-mf-muted">Showing up to {count(activity.limit)} recent actions. Open Activity Logs for more.</p>}
  </AnalyticsPanel>;
}
