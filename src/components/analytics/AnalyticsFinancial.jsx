import { useId, useState } from 'react';
import { Activity, Banknote, CreditCard, FileText, Percent, Wallet } from 'lucide-react';
import { Button } from '../billing/BillingUi.jsx';
import { AnalyticsDefinitions, AnalyticsMetric, AnalyticsPanel } from './AnalyticsUi.jsx';
import { PopulationChart, TrendChart } from './AnalyticsCharts.jsx';
import { amount, count, percent, populationShare } from './analyticsFormat.js';
import { financialRankings } from './analyticsApi.js';

const series = [
  { key: 'billed', label: 'Issued value · issue date', color: 'var(--color-accent)', read: (row) => row.metrics.billedPaise },
  { key: 'collected', label: 'Collections · payment date', color: 'var(--color-violet)', dash: '6 4', read: (row) => row.metrics.collectedPaise },
];
const statusColors = {
  Paid: 'var(--color-success)', 'Partially Paid': 'var(--color-info)',
  Unpaid: 'var(--color-warning)', Void: 'var(--color-text-muted-strong)',
};
const rankingLabels = {
  billedByDoctor: 'Doctor issuance', collectedByDoctor: 'Doctor collections',
  billedByDepartment: 'Department issuance', collectedByDepartment: 'Department collections',
};

function Metrics({ id, title, scope, children }) {
  return <section aria-labelledby={id}>
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
      <h2 id={id} className="text-sm font-semibold">{title}</h2><p className="text-xs text-mf-muted">{scope}</p>
    </div>
    <div className="grid gap-3 @xs:grid-cols-2 @4xl:grid-cols-4">{children}</div>
  </section>;
}

function Attribution({ title, billed, collected }) {
  const id = useId();
  const [showCollected, setShowCollected] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const { rows, other, ranking, totalAmountPaise } = showCollected ? collected : billed;
  const visible = expanded ? rows : rows.slice(0, 5);
  const shown = other ? [...visible, other] : visible;
  function choose(next) {
    setShowCollected(next);
    setExpanded(false);
  }
  return <AnalyticsPanel title={title} description="Ranked by amount using recorded invoice references and historical snapshot names." compact>
    <div role="group" aria-label={title + ' population'} className="mb-3 flex flex-wrap gap-2">
      <Button aria-pressed={!showCollected} variant={showCollected ? 'secondary' : 'primary'} onClick={() => choose(false)}>Issued invoices</Button>
      <Button aria-pressed={showCollected} variant={showCollected ? 'primary' : 'secondary'} onClick={() => choose(true)}>Collections</Button>
    </div>
    {rows.length === 0 ? <p className="rounded-xl bg-mf-soft px-3 py-2.5 text-sm text-mf-muted">No attribution groups for this population in the selected period.</p> : <>
      <p id={id + '-summary'} className="mb-3 text-xs leading-5 text-mf-muted">
        {amount(totalAmountPaise)} total · showing {count(visible.length)} of {count(ranking.returnedGroups)} returned groups (limit {count(ranking.limit)}).
        {other && ` Other summarizes ${count(ranking.omittedGroups)} omitted groups. ${count(ranking.totalGroups)} groups in total.`}
      </p>
      <p className="mb-2 text-xs text-mf-muted @2xl:hidden">Scroll the table to see all metrics.</p>
      <div id={id} role="region" aria-label={title + ' table'} aria-describedby={id + '-summary'} tabIndex={0} className="max-w-full overflow-x-auto rounded-xl border border-mf-border">
        <table className="w-full min-w-[28rem] table-fixed text-sm">
          <caption className="sr-only">{title} by {showCollected ? 'successful payment date' : 'invoice issue date'}</caption>
          <thead className="bg-mf-soft text-xs text-mf-muted"><tr>
            <th scope="col" className="w-2/5 px-3 py-2 text-left">Historical group</th>
            <th scope="col" className="w-2/5 px-3 py-2 text-right">{showCollected ? 'Collected amount' : 'Issued value'}</th>
            <th scope="col" className="px-3 py-2 text-right">{showCollected ? 'Payments' : 'Invoices'}</th>
          </tr></thead>
          <tbody>{shown.map((row, index) => <tr key={row.id ?? index} className="border-t border-mf-border align-top">
            <th scope="row" className="px-3 py-3 text-left font-medium [overflow-wrap:anywhere]">
              {row.name}
              {row.attribution === 'danglingReference' && <span className="block text-xs font-normal text-mf-muted">Directory record unavailable</span>}
              {row.attribution === 'missingOrInvalidReference' && <span className="block text-xs font-normal text-mf-muted">Missing or invalid invoice reference</span>}
            </th>
            <td className="px-3 py-3 text-right font-semibold tabular-nums [overflow-wrap:anywhere]">{amount(row.amountPaise)}</td>
            <td className="px-3 py-3 text-right tabular-nums [overflow-wrap:anywhere]">{count(row.count)}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {rows.length > 5 && <Button className="mt-3" aria-controls={id} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Show fewer groups' : `Show all ${count(ranking.returnedGroups)} ranked groups`}
      </Button>}
    </>}
  </AnalyticsPanel>;
}

function PaymentMethods({ rows, total }) {
  return <>
    {total === 0 && <p className="mb-2 text-xs text-mf-muted">No successful payments in this period.</p>}
    <dl className="space-y-2">
    {rows.map((row) => <div key={row.method}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs">
        <dt className="text-mf-muted">{row.method} · {count(row.transactionCount)} payments</dt>
        <dd className="min-w-0 font-semibold tabular-nums [overflow-wrap:anywhere]">{amount(row.amountPaise)}</dd>
      </div>
      <div aria-hidden="true" className="mt-1 h-1.5 overflow-hidden rounded-full bg-mf-soft">
        <div className="h-full rounded-full bg-mf-violet" style={{ width: `${populationShare(row.amountPaise, total) ?? 0}%` }} />
      </div>
    </div>)}
    </dl>
  </>;
}

function FinancialDefinitions({ snapshot, breakdowns }) {
  return <AnalyticsDefinitions>
    <p>The current snapshot is all-time. Selected-period issuance uses invoice issue dates and collections use successful payment dates, including payments against older or Void invoices. Multiple successful payments can belong to one invoice.</p>
    <p>Collectible outstanding includes currently Issued invoices only. The all-time collection rate uses payments applied to currently Issued invoices, capped at each invoice’s value, divided by issued value. Billing reports 0% when issued value is zero.</p>
    <p>Zero-value Issued invoices are Paid. The selected-period invoice distribution reflects current payment status for invoices issued during the period.</p>
    <p>Attribution follows recorded invoice references and historical snapshot names. Invalid or incomplete monetary records and integer overflow can make the report unavailable.</p>
    <dl className="grid gap-2 @2xl:grid-cols-3">
      {[
        ['Collections on Issued invoices', snapshot.collectedOnIssuedInvoicesPaise],
        ['Collections on Void invoices', snapshot.collectedOnVoidInvoicesPaise],
        ['Unattributed collections', snapshot.unattributedCollectedPaise],
      ].map(([label, value]) => <div key={label} className="rounded-lg bg-mf-soft px-3 py-2"><dt>{label}</dt><dd className="font-semibold text-mf-text [overflow-wrap:anywhere]">{amount(value)}</dd></div>)}
    </dl>
    <dl className="grid gap-2 @2xl:grid-cols-2">
      {financialRankings.map((key) => {
        const { dataQuality, ranking } = breakdowns[key];
        return <div key={key} className="rounded-lg bg-mf-soft px-3 py-2"><dt className="font-semibold text-mf-text">{rankingLabels[key]}</dt>
          <dd>{count(dataQuality.missingReferenceCount)} missing or invalid references · {count(dataQuality.danglingReferenceCount)} unavailable directory references · {count(ranking.omittedGroups)} omitted groups</dd></div>;
      })}
    </dl>
  </AnalyticsDefinitions>;
}

export default function AnalyticsFinancial({ data }) {
  const { currentSnapshot: snapshot, periodMetrics: period, breakdowns, trends } = data;
  const statuses = breakdowns.invoiceStatusDistribution.map(({ status, count: value }) => ({ label: status, value, color: statusColors[status] }));
  return <div className="space-y-5">
    <Metrics id="financial-snapshot" title="Current financial snapshot" scope="All-time · independent of reporting dates">
      <AnalyticsMetric icon={FileText} label="Issued invoice value" value={amount(snapshot.totalBilledPaise)} detail={`${count(snapshot.totalIssuedInvoices)} Issued · ${count(snapshot.voidInvoices)} Void excluded`} />
      <AnalyticsMetric icon={Banknote} accent label="Recorded collections" value={amount(snapshot.totalCollectedPaise)} detail={`${count(snapshot.successfulPaymentCount)} successful payments · includes Void and unattributed collections`} />
      <AnalyticsMetric icon={Wallet} accent label="Collectible outstanding" value={amount(snapshot.totalOutstandingPaise)} detail={`${count(snapshot.paidInvoices)} paid · ${count(snapshot.partiallyPaidInvoices)} partially paid · ${count(snapshot.unpaidInvoices)} unpaid`} />
      <AnalyticsMetric icon={Percent} label="All-time collection rate" value={percent(snapshot.collectionRatePercent)} detail={`${amount(snapshot.appliedToIssuedInvoicesPaise)} applied to Issued invoice value`} />
    </Metrics>
    <Metrics id="financial-period" title="Selected-period financial activity" scope="Inclusive UTC reporting dates">
      <AnalyticsMetric icon={FileText} label="Issued value" value={amount(period.billedPaise)} detail="Currently Issued invoices by issue date" />
      <AnalyticsMetric icon={Banknote} accent label="Payments collected" value={amount(period.collectedPaise)} detail="Successful payments by payment date" />
      <AnalyticsMetric icon={FileText} label="Issued invoices" value={count(period.issuedInvoiceCount)} detail={`${count(period.allInvoiceCount)} total in issue-date cohort · ${count(period.voidInvoiceCount)} Void`} />
      <AnalyticsMetric icon={CreditCard} label="Successful payments" value={count(period.successfulPaymentCount)} detail="Includes payments on older or Void invoices" />
    </Metrics>
    <AnalyticsPanel title="Financial activity trend" description="Issued invoice value by issue date and successful collections by payment date." action={<Activity size={18} aria-hidden="true" className="text-mf-accent" />}>
      <TrendChart title="Financial activity trend" rows={trends} series={series} monetary interval={data.range.interval} />
    </AnalyticsPanel>
    <div className="grid min-w-0 items-start gap-5 @4xl:grid-cols-2">
      <AnalyticsPanel title="Invoice payment statuses" description="Current status of invoices issued in the selected dates, including Void." compact>
        <PopulationChart rows={statuses} total={period.allInvoiceCount} empty="No invoices in the selected issue-date cohort." donut centerLabel="Invoices" />
      </AnalyticsPanel>
      <AnalyticsPanel title="Payment methods" description="Successful payments by payment date, including payments on Void invoices." compact>
        <PaymentMethods rows={breakdowns.paymentMethods} total={period.collectedPaise} />
      </AnalyticsPanel>
    </div>
    <Attribution title="Department financial attribution" billed={breakdowns.billedByDepartment} collected={breakdowns.collectedByDepartment} />
    <Attribution title="Doctor financial attribution" billed={breakdowns.billedByDoctor} collected={breakdowns.collectedByDoctor} />
    <FinancialDefinitions snapshot={snapshot} breakdowns={breakdowns} />
  </div>;
}
