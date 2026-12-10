import { Activity, CalendarDays, CalendarPlus, CircleCheck, Percent } from 'lucide-react';
import { appointmentDiagnostics, appointmentTypes } from './analyticsApi.js';
import { PopulationBars, PopulationChart, TrendChart } from './AnalyticsCharts.jsx';
import { AnalyticsDefinitions, AnalyticsMetric, AnalyticsPanel } from './AnalyticsUi.jsx';
import { count, outcomeStyles, percent } from './analyticsFormat.js';

const activitySeries = [
  { key: 'booked', label: 'Booked · creation date', color: 'var(--color-accent)', read: (row) => row.metrics.booked },
  { key: 'scheduled', label: 'Scheduled · appointment date', color: 'var(--color-info)', dash: '6 4', read: (row) => row.metrics.scheduled },
];
const outcomeSeries = Object.entries(outcomeStyles).map(([status, color]) => ({
  key: status, label: status, color, read: (row) => row.metrics[status],
}));
const typeColors = ['var(--color-accent)', 'var(--color-info)', outcomeStyles.Unknown];
const noScheduled = 'No appointments scheduled in this period.';
const rateValue = (rate) => rate.percentage === null ? 'No applicable appointments' : percent(rate.percentage);
const rateDetail = (rate, numerator, denominator) => `${count(rate.numerator)} ${numerator} / ${count(rate.denominator)} ${denominator}`;

function AppointmentDefinitions({ quality }) {
  const diagnostics = Object.entries(appointmentDiagnostics);
  return <AnalyticsDefinitions notice={diagnostics.some(([key]) => quality[key] > 0) ? 'review diagnostics' : ''}>
    <p>Bookings use appointment creation dates. Scheduled activity, types, outcomes and rates use appointment dates. These date ranges can include different appointments.</p>
    <p>{quality.outcomeSemantics} Exact status-transition timestamps are unavailable in this report.</p>
    <p>Completion and cancellation rates include Unknown statuses in the scheduled denominator. Finalized completion uses only Completed, Cancelled and Rejected appointments.</p>
    <p>{quality.invalidDateScope}</p>
    <dl className="grid gap-2 @2xl:grid-cols-2">
      {diagnostics.map(([key, label]) => <div key={key} className="flex flex-wrap justify-between gap-x-3 rounded-lg bg-mf-soft px-3 py-2">
        <dt>{label}</dt><dd className="font-semibold tabular-nums text-mf-text">{count(quality[key])}</dd>
      </div>)}
    </dl>
  </AnalyticsDefinitions>;
}

export default function AnalyticsAppointments({ data }) {
  const { range, periodMetrics: activity, trends, breakdowns, dataQuality } = data;
  const { booked, scheduled, completed, completionRate, cancellationRate, finalizedCompletionRate } = activity;
  const outcomes = outcomeSeries.map(({ key, label, color }) => ({ label, color, value: breakdowns.outcomes[key] }));
  const types = appointmentTypes.map((label, index) => ({ label, value: breakdowns.types[label], color: typeColors[index] }));
  return <div className="space-y-5">
    <section aria-labelledby="analytics-appointments-heading">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="analytics-appointments-heading" className="text-sm font-semibold">Selected-period appointments</h2>
        <p className="text-xs text-mf-muted">{booked || scheduled ? 'Inclusive UTC reporting dates' : 'No booking or scheduled activity in the selected UTC dates'}</p>
      </div>
      <div className="grid grid-cols-1 gap-3 @xs:grid-cols-2 @4xl:grid-cols-4">
        <AnalyticsMetric icon={CalendarPlus} accent label="Appointments booked" value={count(booked)} detail="By creation date" />
        <AnalyticsMetric icon={CalendarDays} label="Appointments scheduled" value={count(scheduled)} detail="By scheduled appointment date" />
        <AnalyticsMetric icon={CircleCheck} label="Completed appointments" value={count(completed)} detail="Current status in the scheduled cohort" />
        <AnalyticsMetric icon={Percent} accent label="Completion rate" value={rateValue(completionRate)} detail={rateDetail(completionRate, 'completed', 'scheduled')} />
      </div>
    </section>
    <div className="grid min-w-0 items-start gap-5 @4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="min-w-0 space-y-5">
        <AnalyticsPanel title="Appointment activity" description="Compare bookings by creation date with appointments by scheduled date." action={<Activity size={18} aria-hidden="true" className="text-mf-accent" />}>
          <TrendChart title="Appointment activity" rows={trends} series={activitySeries} interval={range.interval} />
        </AnalyticsPanel>
        <AnalyticsPanel title="Scheduled outcome trends" description="Current statuses grouped by scheduled appointment date.">
          <TrendChart title="Scheduled outcome trends" rows={trends} series={outcomeSeries} interval={range.interval} stacked />
        </AnalyticsPanel>
      </div>
      <div className="min-w-0 space-y-5">
        <AnalyticsPanel compact title="Appointment outcomes" description="Current statuses of appointments scheduled during the selected dates.">
          <p className="mb-2 text-xs text-mf-muted"><strong className="font-semibold text-mf-text">{count(scheduled)}</strong> scheduled appointments</p>
          <PopulationChart rows={outcomes} total={scheduled} empty={noScheduled} donut centerLabel="Scheduled" />
        </AnalyticsPanel>
        <AnalyticsPanel compact title="Appointment types" description="Recorded types as a share of all scheduled appointments in this period.">
          {scheduled === 0 && <p className="mb-3 rounded-lg bg-mf-soft px-3 py-2 text-xs text-mf-muted">{noScheduled}</p>}
          <PopulationBars rows={types} total={scheduled} showPercent />
        </AnalyticsPanel>
        <AnalyticsPanel compact title="Additional outcome rates" description="Rates use current statuses within the scheduled cohort.">
          <dl className="grid gap-2">
            {[
              ['Cancellation rate', cancellationRate, 'cancelled', 'scheduled'],
              ['Finalized completion rate', finalizedCompletionRate, 'completed', 'finalized'],
            ].map(([label, rate, numerator, denominator]) => <div key={label} className="rounded-xl bg-mf-soft px-3 py-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3"><dt className="text-xs font-medium">{label}</dt>
                <dd className="text-sm font-semibold tabular-nums">{rateValue(rate)}</dd></div>
              <dd className="mt-1 text-xs text-mf-muted">{rateDetail(rate, numerator, denominator)}{denominator === 'finalized' && ' (Completed, Cancelled or Rejected)'}</dd>
            </div>)}
          </dl>
        </AnalyticsPanel>
      </div>
    </div>
    <AppointmentDefinitions quality={dataQuality} />
  </div>;
}
