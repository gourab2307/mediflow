import { Activity, Banknote, Building2, CalendarDays, CircleCheck, Package, UserRound, Users } from 'lucide-react';
import { AnalyticsDefinitions, AnalyticsMetric, AnalyticsPanel } from './AnalyticsUi.jsx';
import { DepartmentChart, OutcomeChart, TrendChart } from './AnalyticsCharts.jsx';
import { amount, count, percent } from './analyticsFormat.js';
const appointmentSeries = [
  { key: 'booked', label: 'Booked · creation date', color: 'var(--color-accent)', read: (row) => row.metrics.appointments.booked },
  { key: 'scheduled', label: 'Scheduled · appointment date', color: 'var(--color-info)', dash: '6 4', read: (row) => row.metrics.appointments.scheduled },
];
const financialSeries = [
  { key: 'billed', label: 'Issued invoice value', color: 'var(--color-accent)', read: (row) => row.metrics.financial.billedPaise },
  { key: 'collected', label: 'Payments collected', color: 'var(--color-violet)', dash: '6 4', read: (row) => row.metrics.financial.collectedPaise },
];
const registrationSeries = [{ key: 'registrations', label: 'Patient registrations', color: 'var(--color-accent)', read: (row) => row.metrics.patients.registrations }];
function InventoryHealth({ inventory, quality }) {
  const valuation = inventory.valuation;
  const issues = valuation.incompleteFields.length || valuation.overflowingFields.length || quality.incompleteFields.length || quality.overflowingFields.length;
  const stats = [
    ['Low-stock items', inventory.lowStockItemCount], ['Out-of-stock items', inventory.outOfStockItemCount],
    [`Expiring within ${count(inventory.expiringSoonDays)} days · batches`, inventory.expiringSoonBatchCount],
    ['Expired batches', inventory.expiredBatchCount], ['Quarantined batches', inventory.quarantinedBatchCount],
  ];
  return <AnalyticsPanel title="Inventory health" description="Current stock · acquisition costs, independent of reporting dates." action={<Package size={18} aria-hidden="true" className="text-mf-accent" />}>
    <dl className="space-y-3">{[['Physical stock value', valuation.physicalCostPaise], ['Usable stock value', valuation.usableCostPaise], ['Unavailable stock value', valuation.unavailableCostPaise]].map(([label, value]) => <div key={label} className="rounded-xl bg-mf-soft px-3 py-2.5"><dt className="text-xs text-mf-muted">{label}</dt><dd className="mt-1 text-base font-semibold tabular-nums [overflow-wrap:anywhere]">{amount(value)}</dd></div>)}</dl>
    {Boolean(issues) && <p role="status" className="mt-3 rounded-xl bg-mf-warn-soft p-3 text-xs leading-5 text-mf-warn">Some recorded acquisition costs are incomplete or exceed safe reporting limits. Unavailable values are not zero.</p>}
    <dl className="mt-4 divide-y divide-mf-border">{stats.map(([label, value]) => <div key={label} className="flex items-start justify-between gap-3 py-2.5 text-xs"><dt className="text-mf-muted">{label}</dt><dd className="shrink-0 font-semibold tabular-nums">{count(value)}</dd></div>)}</dl>
    <p className="mt-2 text-xs leading-5 text-mf-muted">{count(inventory.activeItemCount)} active items. Alert categories may overlap; batch counts are separate from item counts.</p>
  </AnalyticsPanel>;
}
function QualityNotes({ quality }) {
  const directories = quality.directories;
  const accountIssues = Object.entries(directories.doctorLinkedAccounts).filter(([key, value]) => !['active', 'inactive'].includes(key) && value > 0);
  const dates = [
    ['Patient registration dates unavailable', quality.patients.invalidRegistrationDates],
    ['Booking dates unavailable', quality.appointments.invalidBookingDates],
    ['Scheduled dates unavailable', quality.appointments.invalidScheduledDates],
    ['Scheduled appointments with missing patient references', quality.appointments.missingPatientReferences],
    ['Missing or invalid department references', quality.appointments.missingOrInvalidReferenceAppointments],
    ['Missing department directory records', quality.appointments.danglingReferenceAppointments],
  ].filter(([, value]) => value > 0);
  const hasIssues = dates.length || accountIssues.length || directories.doctorUnknownFlags || directories.departmentUnknownFlags;
  return <AnalyticsDefinitions notice={hasIssues ? 'review diagnostics' : ''}>
    <p>Snapshot values reflect the report’s generation time. Activity uses inclusive UTC dates; partial first and last monthly buckets are retained. Scheduled-cohort outcomes are current statuses, not completion events.</p>
      <p>Issued value excludes Void invoices. Collections use payment dates and retain successful historical payments, including those on Void invoices. Selected-period collections may relate to invoices issued outside this period.</p>
      <p>Archived patient and inactive doctor history remains included. Missing dates are excluded from the affected trend, not converted into zero events. All amounts use exact integer paise.</p>
      <p>Unknown directory states: {count(directories.doctorUnknownFlags)} doctors · {count(directories.departmentUnknownFlags)} departments.</p>
      {accountIssues.length > 0 && <p>Doctor linked-account diagnostics: {accountIssues.map(([key, value]) => `${key}: ${count(value)}`).join(' · ')}.</p>}
      {dates.map(([label, value]) => <p key={label}>{label}: {count(value)}.</p>)}
      {(quality.inventory.invalidQuantityBatchCount > 0 || quality.inventory.unknownValueBatchCount > 0 || quality.inventory.overflowingValueBatchCount > 0) && <p>Inventory diagnostics: {count(quality.inventory.invalidQuantityBatchCount)} invalid quantity batches · {count(quality.inventory.unknownValueBatchCount)} unknown value batches · {count(quality.inventory.overflowingValueBatchCount)} overflowing value batches.</p>}
      <p>Each response uses one database snapshot; reports do not automatically update when another transaction commits. Refresh to retrieve a new snapshot.</p>
  </AnalyticsDefinitions>;
}
export default function AnalyticsOverview({ data }) {
  const current = data.currentSnapshot;
  const period = data.periodMetrics;
  const appointments = period.appointments;
  return <div className="space-y-5">
    <section aria-labelledby="analytics-current-heading"><div className="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h2 id="analytics-current-heading" className="text-sm font-semibold">Current hospital snapshot</h2><p className="text-xs text-mf-muted">Independent of selected reporting dates</p></div>
      <div className="grid grid-cols-1 gap-3 @xs:grid-cols-2 @4xl:grid-cols-4">
        <AnalyticsMetric icon={Users} accent label="Active patient profiles" value={count(current.patients.active)} detail={`${count(current.patients.archived)} archived · ${count(current.patients.total)} total profiles`} />
        <AnalyticsMetric icon={UserRound} label="Active doctors" value={count(current.doctors.active)} detail={`${count(current.doctors.inactive)} inactive · ${count(current.doctors.unknownStatus)} unknown state`} />
        <AnalyticsMetric icon={Building2} label="Active departments" value={count(current.departments.active)} detail={`${count(current.departments.inactive)} inactive · ${count(current.departments.unknownStatus)} unknown state`} />
        <AnalyticsMetric icon={Banknote} accent label="Current outstanding" value={amount(current.financial.totalOutstandingPaise)} detail="Collectible Issued invoices · all dates" />
      </div>
    </section>
    <section aria-labelledby="analytics-period-heading"><div className="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h2 id="analytics-period-heading" className="text-sm font-semibold">Selected-period activity</h2><p className="text-xs text-mf-muted">UTC reporting range shown above</p></div>
      <div className="grid grid-cols-1 gap-3 @xs:grid-cols-2 @4xl:grid-cols-4">
        <AnalyticsMetric icon={Users} label="Patient registrations" value={count(period.patients.registrations)} detail="Profiles created within the selected dates" />
        <AnalyticsMetric icon={CalendarDays} label="Scheduled appointments" value={count(appointments.scheduled)} detail={`${count(appointments.booked)} booked by creation date`} />
        <AnalyticsMetric icon={CircleCheck} label="Scheduled-cohort completion" value={percent(appointments.completionRate.percentage)} detail={`${count(appointments.completionRate.numerator)} completed / ${count(appointments.completionRate.denominator)} scheduled`} />
        <AnalyticsMetric icon={Banknote} accent label="Payments collected" value={amount(period.financial.collectedPaise)} detail={`${count(period.financial.successfulPaymentCount)} successful payments · by payment date`} />
      </div>
    </section>
    <div className="grid min-w-0 items-start gap-5 @4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="min-w-0 space-y-5">
        <AnalyticsPanel title="Appointment activity" description="Creation dates and scheduled dates measure different activity." action={<Activity size={18} aria-hidden="true" className="text-mf-accent" />}><TrendChart title="Appointment activity" rows={data.trends} series={appointmentSeries} /></AnalyticsPanel>
        <AnalyticsPanel title="Financial activity" description="Period invoice issuance and actual cash collections; these are different populations.">
          <dl className="mb-4 grid min-w-0 grid-cols-1 gap-3 @md:grid-cols-2">{[['Issued invoice value', period.financial.billedPaise], ['Payments collected', period.financial.collectedPaise]].map(([label, value]) => <div key={label} className="min-w-0 rounded-xl bg-mf-soft p-3"><dt className="text-xs text-mf-muted">{label}</dt><dd className="mt-1 text-lg font-semibold tabular-nums [overflow-wrap:anywhere]">{amount(value)}</dd></div>)}</dl>
          <TrendChart title="Financial activity" rows={data.trends} series={financialSeries} monetary />
          <p className="mt-3 text-xs leading-5 text-mf-muted">{count(period.financial.issuedInvoiceCount)} Issued invoices · {count(period.financial.voidInvoiceCount)} Void invoices excluded from issued value. Collections are not profit or a settlement rate for this range.</p>
        </AnalyticsPanel>
        <AnalyticsPanel title="Department activity" description="Scheduled appointments · server-ranked departments, plus Other and Unattributed."><DepartmentChart departments={data.breakdowns.departments} /></AnalyticsPanel>
      </div>
      <div className="min-w-0 space-y-5">
        <AnalyticsPanel title="Appointment outcomes" description="Current statuses of the scheduled cohort, not completion events."><OutcomeChart outcomes={data.breakdowns.appointmentOutcomes} scheduled={appointments.scheduled} /></AnalyticsPanel>
        <InventoryHealth inventory={current.inventory} quality={data.dataQuality.inventory} />
        <AnalyticsPanel title="Patient registrations" compact description="New patient profiles grouped by their creation date."><TrendChart title="Patient registrations" rows={data.trends} series={registrationSeries} compact /></AnalyticsPanel>
      </div>
    </div>
    <QualityNotes quality={data.dataQuality} />
  </div>;
}
