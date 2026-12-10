import { Archive, CalendarDays, CircleCheck, RotateCcw, UserPlus, UserRoundCheck, Users } from 'lucide-react';
import { patientAgeBands, patientDiagnostics, patientGenderCategories } from './analyticsApi.js';
import { PopulationBars, PopulationChart, TrendChart } from './AnalyticsCharts.jsx';
import { AnalyticsDefinitions, AnalyticsMetric, AnalyticsPanel } from './AnalyticsUi.jsx';
import { count } from './analyticsFormat.js';

const teal = 'var(--color-accent)';
const blue = 'var(--color-info)';
const violet = 'var(--color-violet)';
const neutral = 'var(--color-text-muted-strong)';
const registrations = [{ key: 'registrations', label: 'Profiles registered', color: teal, read: (row) => row.metrics.registrations }];
const lifecycle = [
  { key: 'archive', label: 'Archive events', color: violet, read: (row) => row.metrics.archiveEvents },
  { key: 'reactivate', label: 'Reactivate events', color: teal, dash: '6 4', read: (row) => row.metrics.reactivateEvents },
];

function PatientMetrics({ id, title, scope, children }) {
  return <section aria-labelledby={id}>
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
      <h2 id={id} className="text-sm font-semibold">{title}</h2>
      <p className="text-xs text-mf-muted">{scope}</p>
    </div>
    <div className="grid grid-cols-1 gap-3 @2xl:grid-cols-3">{children}</div>
  </section>;
}

function PatientQuality({ quality, unclassified }) {
  const diagnostics = Object.entries(patientDiagnostics).filter(([key]) => quality[key] > 0);
  return <AnalyticsDefinitions notice={diagnostics.length || !quality.classificationComplete ? 'review diagnostics' : ''}>
    <p>Registrations use profile creation dates. Appointment activity uses scheduled dates and current appointment statuses. Lifecycle activity uses the creation dates of recorded audit events.</p>
    <p>{quality.referenceSemantics}</p>
    <p>{quality.historyLimitations}</p>
    <p>First recorded means the earliest recorded Completed appointment was scheduled within the selected dates. Returning means that appointment was scheduled before the selected dates.</p>
    <p>{quality.ageLimitations}</p>
    {(diagnostics.length > 0 || unclassified > 0) && <>
      <p>{quality.invalidDateScope}</p>
      <dl className="grid gap-2 @2xl:grid-cols-2">
        {diagnostics.map(([key, label]) => <div key={key} className="flex min-w-0 flex-wrap justify-between gap-x-3 rounded-lg bg-mf-soft px-3 py-2"><dt>{label}</dt><dd className="font-semibold tabular-nums text-mf-text">{count(quality[key])}</dd></div>)}
        {unclassified > 0 && <div className="flex min-w-0 flex-wrap justify-between gap-x-3 rounded-lg bg-mf-soft px-3 py-2"><dt>Distinct completed patient references with unclassified history</dt><dd className="font-semibold tabular-nums text-mf-text">{count(unclassified)}</dd></div>}
      </dl>
    </>}
  </AnalyticsDefinitions>;
}

export default function AnalyticsPatients({ data }) {
  const { range, currentSnapshot: directory, periodMetrics: activity, trends, breakdowns, dataQuality } = data;
  const emptyPeriod = [activity.registrations, activity.scheduled, activity.archiveEvents, activity.reactivateEvents, dataQuality.unknownLifecycleEvents].every((value) => value === 0);
  const genderColors = [teal, violet, blue, neutral];
  const gender = patientGenderCategories.map((label, i) => ({ label, color: genderColors[i], value: breakdowns.gender[label] }));
  const ages = patientAgeBands.map((label) => ({ label, color: label === 'Unknown' ? neutral : teal, value: breakdowns.ageBands[label] }));
  const completed = [
    { label: 'First recorded', value: activity.firstCompleted, color: teal },
    { label: 'Returning', value: activity.returning, color: blue },
    { label: 'Unclassified', value: activity.unclassifiedCompletedPatients, color: neutral },
  ];
  return <div className="space-y-5">
    <PatientMetrics id="analytics-directory-heading" title="Current patient directory" scope="Current snapshot · independent of reporting dates">
      <AnalyticsMetric icon={Users} accent label="Registered patient profiles" value={count(directory.total)} detail="Includes archived profiles and profiles without login accounts" />
      <AnalyticsMetric icon={UserRoundCheck} accent label="Active patient profiles" value={count(directory.active)} detail="Profiles currently in the active directory" />
      <AnalyticsMetric icon={Archive} label="Archived patient profiles" value={count(directory.archived)} detail="Profiles currently marked as archived" />
    </PatientMetrics>
    <PatientMetrics id="analytics-patient-activity-heading" title="Selected-period patient activity" scope={emptyPeriod ? 'No recorded activity in the selected UTC dates' : 'Inclusive UTC reporting dates'}>
      <AnalyticsMetric icon={UserPlus} accent label="Patient registrations" value={count(activity.registrations)} detail="Profiles created during the selected dates" />
      <AnalyticsMetric icon={CalendarDays} label="Patients with scheduled appointments" value={count(activity.scheduled)} detail="Distinct patient references · by scheduled appointment date" />
      <AnalyticsMetric icon={CircleCheck} label="Patients with Completed appointments" value={count(activity.completed)} detail="Distinct patient references · current status of scheduled appointments" />
    </PatientMetrics>
    <div className="grid min-w-0 items-start gap-5 @4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="min-w-0 space-y-5">
        <AnalyticsPanel title="Patient registrations" description="Patient profiles grouped by their creation date." action={<UserPlus size={18} aria-hidden="true" className="text-mf-accent" />}>
          <TrendChart title="Patient registrations" rows={trends} series={registrations} interval={range.interval} />
        </AnalyticsPanel>
        <AnalyticsPanel title="Recorded lifecycle activity" description="Archive and Reactivate audit events by event creation date. Earlier history may be incomplete." action={<RotateCcw size={18} aria-hidden="true" className="text-mf-violet" />}>
          <dl className="mb-3 grid grid-cols-2 gap-2">
            {[[lifecycle[0].label, activity.archiveEvents], [lifecycle[1].label, activity.reactivateEvents]].map(([label, value]) => <div key={label} className="min-w-0 rounded-xl bg-mf-soft px-3 py-2">
              <dt className="text-xs text-mf-muted">{label}</dt>
              <dd className="mt-1 font-semibold tabular-nums [overflow-wrap:anywhere]">{count(value)}</dd>
            </div>)}
          </dl>
          <TrendChart title="Recorded lifecycle activity" rows={trends} series={lifecycle} interval={range.interval} compact />
        </AnalyticsPanel>
      </div>
      <div className="min-w-0 space-y-5">
        <AnalyticsPanel compact title="Recorded gender" description="Current registered profiles, including archived profiles.">
          <PopulationChart rows={gender} total={directory.total} empty="No registered profiles in the current directory." donut />
        </AnalyticsPanel>
        <AnalyticsPanel compact title="Recorded patient age" description="Current registered profiles grouped by editable recorded age.">
          {directory.total === 0 && <p className="mb-3 rounded-lg bg-mf-soft px-3 py-2 text-xs text-mf-muted">No registered profiles in the current directory.</p>}
          <PopulationBars rows={ages} total={directory.total} />
        </AnalyticsPanel>
        <AnalyticsPanel compact title="First-recorded and returning patients" description="Based on the earliest scheduled date of a recorded Completed appointment.">
          <p className="mb-3 text-xs text-mf-muted"><strong className="font-semibold text-mf-text tabular-nums">{count(activity.completed)}</strong> distinct completed patient references in this period</p>
          <PopulationChart rows={completed} total={activity.completed} empty="No distinct completed patient references in this period." />
          {!dataQuality.classificationComplete && <p className="mt-3 text-xs leading-5 text-mf-warn">Some recorded history or appointment references are unavailable. See report definitions and data quality.</p>}
        </AnalyticsPanel>
      </div>
    </div>
    <PatientQuality quality={dataQuality} unclassified={activity.unclassifiedCompletedPatients} />
  </div>;
}
