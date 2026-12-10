import { useId, useState } from 'react';
import { Activity, Building2, CalendarDays, CircleCheck, Percent, Stethoscope, Users } from 'lucide-react';
import { Button } from '../billing/BillingUi.jsx';
import { clinicalAccountLabels, clinicalQualityLabels } from './analyticsApi.js';
import { TrendChart } from './AnalyticsCharts.jsx';
import { AnalyticsDefinitions, AnalyticsMetric, AnalyticsPanel } from './AnalyticsUi.jsx';
import { count, outcomeStyles, percent } from './analyticsFormat.js';

const series = [
  { key: 'scheduled', label: 'Scheduled', color: 'var(--color-info)', read: (row) => row.metrics.scheduled },
  { key: 'completed', label: 'Currently Completed', color: 'var(--color-accent)', dash: '6 4', read: (row) => row.metrics.completed },
];
const statusLabels = { active: 'Active', inactive: 'Inactive', unknownStatus: 'Unknown state' };
const headers = ['Scheduled', 'Completed', 'Completion rate', 'Distinct patients', 'Distinct completed patients'];

function WorkloadRow({ row, max, other = false }) {
  const { completionRate, outcomes } = row;
  const state = statusLabels[row.directoryStatus] ?? (row.attribution === 'danglingReference' ? 'Directory record unavailable' : 'Missing or invalid reference');
  return <tr className="border-t border-mf-border align-top">
    <th scope="row" className="w-[29%] px-3 py-3 text-left font-medium">
      <span className="block [overflow-wrap:anywhere]">{row.name}</span>
      <span className="mt-1 block text-xs font-normal text-mf-muted">{other ? row.distinctPatientLimitation ?? 'Distinct counts across omitted groups are unavailable.' : state}</span>
      <details className="mt-2 text-xs font-normal">
        <summary className="cursor-pointer text-mf-accent">Outcome counts <span className="sr-only">for {row.name}</span></summary>
        <dl className="mt-2 grid gap-1">
          {Object.entries(outcomeStyles).map(([status, color]) => <div key={status} className="flex flex-wrap justify-between gap-x-2">
            <dt><span aria-hidden="true" className="mr-1.5 inline-block size-2 rounded-full" style={{ backgroundColor: color }} />{status}</dt>
            <dd className="tabular-nums">{count(outcomes[status])}</dd>
          </div>)}
        </dl>
      </details>
    </th>
    <td className="min-w-24 px-3 py-3 text-right font-semibold tabular-nums">
      {count(row.scheduled)}
      <span aria-hidden="true" className="mt-2 block h-1.5 overflow-hidden rounded-full bg-mf-soft">
        <span className="block h-full rounded-full bg-mf-accent" style={{ width: `${row.scheduled / max * 100}%` }} />
      </span>
    </td>
    <td className="px-3 py-3 text-right tabular-nums">{count(outcomes.Completed)}</td>
    <td className="px-3 py-3 text-right tabular-nums">
      {completionRate.percentage === null ? 'Unavailable' : percent(completionRate.percentage)}
      <span className="mt-1 block text-xs text-mf-muted">{count(completionRate.numerator)} / {count(completionRate.denominator)}</span>
    </td>
    <td className="px-3 py-3 text-right tabular-nums">{count(row.distinctPatients)}</td>
    <td className="px-3 py-3 text-right tabular-nums">{count(row.distinctCompletedPatients)}</td>
  </tr>;
}

function Workload({ title, group, description }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const { rows, other, ranking } = group;
  const pageSize = 5;
  const visible = expanded ? rows : rows.slice(0, pageSize);
  const max = Math.max(1, rows[0]?.scheduled ?? 0, other?.scheduled ?? 0);
  return <AnalyticsPanel title={title} description={description} compact>
    {rows.length === 0 ? <p className="rounded-xl bg-mf-soft px-3 py-2.5 text-sm text-mf-muted">No workload groups in this reporting period.</p> : <>
      <p className="mb-3 text-xs leading-5 text-mf-muted" id={id + '-summary'}>
        Showing {count(visible.length)} of {count(ranking.returnedGroups)} returned groups · up to {count(ranking.limit)} ranked by scheduled count.
        {other && ` Other summarizes ${count(ranking.omittedGroups)} omitted groups. ${count(ranking.totalGroups)} activity groups in total.`}
      </p>
      <p className="mb-2 text-xs text-mf-muted @4xl:hidden">Scroll the table to see all metrics.</p>
      <div id={id} role="region" aria-label={title + ' table'} aria-describedby={id + '-summary'} tabIndex={0} className="max-w-full overflow-x-auto rounded-xl border border-mf-border">
        <table className="w-full min-w-[47rem] text-sm">
          <caption className="sr-only">{title} for appointments scheduled in the selected period</caption>
          <thead className="bg-mf-soft text-xs text-mf-muted"><tr>
            <th scope="col" className="px-3 py-2 text-left">Directory group</th>
            {headers.map((label) => <th key={label} scope="col" className="px-3 py-2 text-right">{label}</th>)}
          </tr></thead>
          <tbody>
            {visible.map((row) => <WorkloadRow key={row.id ?? row.attribution} row={row} max={max} />)}
            {other && <WorkloadRow row={other} max={max} other />}
          </tbody>
        </table>
      </div>
      {rows.length > pageSize && <Button className="mt-3" aria-controls={id} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Show fewer groups' : `Show all ${count(ranking.returnedGroups)} ranked groups`}
      </Button>}
    </>}
  </AnalyticsPanel>;
}

function Diagnostics({ data }) {
  const { currentSnapshot, dataQuality, breakdowns } = data;
  const groups = Object.entries({ doctors: 'Doctor', departments: 'Department' }).flatMap(([key, label]) => {
    const { diagnostics, ranking } = breakdowns[key];
    return [
      [`${label} groups omitted from ranking`, ranking.omittedGroups],
      [`Appointments with missing or invalid ${label.toLowerCase()} references`, diagnostics.missingOrInvalidReferenceAppointments],
      [`Appointments with unavailable ${label.toLowerCase()} records`, diagnostics.danglingReferenceAppointments],
      [`${label} directory records with unknown state`, currentSnapshot[key].unknownStatus],
    ];
  });
  const quality = [...Object.entries(clinicalQualityLabels).map(([key, label]) => [label, dataQuality[key]]), ...groups];
  const accounts = Object.entries(clinicalAccountLabels).map(([key, label]) => [label, currentSnapshot.doctors.linkedAccounts[key]]);
  const list = (items) => <dl className="grid gap-2 @2xl:grid-cols-2">{items.map(([label, value]) => <div key={label} className="flex flex-wrap justify-between gap-x-3 rounded-lg bg-mf-soft px-3 py-2">
    <dt>{label}</dt><dd className="font-semibold text-mf-text tabular-nums">{count(value)}</dd>
  </div>)}</dl>;
  return <AnalyticsDefinitions notice={quality.some(([, value]) => value > 0) || accounts.slice(2).some(([, value]) => value > 0) ? 'review diagnostics' : ''}>
    <p>Current names and directory states describe today’s records. Historical workload uses the doctor and department references recorded on each appointment.</p>
    <p>{dataQuality.referenceSemantics} A patient can occur in multiple groups. The global distinct count comes directly from the report.</p>
    <p>Completion rates divide current Completed appointments by all scheduled appointments, including Unknown outcomes. Status-transition timestamps are unavailable. Workload measures recorded appointment activity. Clinical quality, working capacity and utilization are outside this report.</p>
    <p>{dataQuality.invalidDateScope}</p>
    {list(quality)}
    <h4 className="pt-2 font-semibold text-mf-text">Linked doctor accounts</h4>
    <p>These counts describe links from current profiles to login accounts. Activity mismatches can overlap other account categories.</p>
    {list(accounts)}
  </AnalyticsDefinitions>;
}

const directoryDetail = (directory) => `${count(directory.active)} active · ${count(directory.inactive)} inactive · ${count(directory.unknownStatus)} unknown state`;

export default function AnalyticsClinicalActivity({ data }) {
  const { range, currentSnapshot, periodMetrics, trends, breakdowns } = data;
  const rate = periodMetrics.completionRate;
  return <div className="space-y-5">
    <section aria-labelledby="clinical-directory">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="clinical-directory" className="text-sm font-semibold">Current clinical directory</h2>
        <p className="text-xs text-mf-muted">Current snapshot · independent of reporting dates</p>
      </div>
      <div className="grid gap-3 @xs:grid-cols-2">
        <AnalyticsMetric icon={Stethoscope} accent label="Total doctor profiles" value={count(currentSnapshot.doctors.total)} detail={directoryDetail(currentSnapshot.doctors)} />
        <AnalyticsMetric icon={Building2} label="Total departments" value={count(currentSnapshot.departments.total)} detail={directoryDetail(currentSnapshot.departments)} />
      </div>
    </section>
    <section aria-labelledby="clinical-workload">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="clinical-workload" className="text-sm font-semibold">Selected-period clinical workload</h2>
        <p className="text-xs text-mf-muted">By scheduled appointment date · UTC</p>
      </div>
      <div className="grid gap-3 @xs:grid-cols-2 @4xl:grid-cols-4">
        <AnalyticsMetric icon={CalendarDays} accent label="Scheduled appointments" value={count(periodMetrics.scheduled)} detail="All current statuses" />
        <AnalyticsMetric icon={CircleCheck} label="Completed appointments" value={count(periodMetrics.completed)} detail="Current status in the scheduled cohort" />
        <AnalyticsMetric icon={Users} label="Distinct scheduled patient references" value={count(periodMetrics.distinctPatients)} detail={`${count(periodMetrics.distinctCompletedPatients)} distinct references with Completed appointments`} />
        <AnalyticsMetric icon={Percent} label="Completion rate" value={rate.percentage === null ? 'Unavailable' : percent(rate.percentage)} detail={`${count(rate.numerator)} completed / ${count(rate.denominator)} scheduled`} />
      </div>
    </section>
    <AnalyticsPanel title="Clinical activity trend" description="Scheduled volume and currently Completed appointments grouped by scheduled date." action={<Activity size={18} aria-hidden="true" className="text-mf-accent" />}>
      <TrendChart title="Clinical activity trend" rows={trends} series={series} interval={range.interval} />
    </AnalyticsPanel>
    <Workload title="Department workload" group={breakdowns.departments} description="Ranked by scheduled appointments using the department reference recorded on each appointment." />
    <Workload title="Doctor workload" group={breakdowns.doctors} description="Ranked by scheduled appointments using the doctor reference recorded on each appointment." />
    <Diagnostics data={data} />
  </div>;
}
