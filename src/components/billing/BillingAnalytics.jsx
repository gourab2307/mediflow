import { useId, useState } from 'react';
import {
  Activity, ArrowDownLeft, ArrowUpRight, CalendarCheck2, CircleDollarSign,
  FileText, Landmark, Receipt, Wallet,
} from 'lucide-react';
import { Button, DateFields, Empty, Field, Identifier, InlineError, Loading, Panel, StatusBadge } from './BillingUi.jsx';
import {
  dateLabel, dateRangeError, defaultAnalytics, inputClass, money, panelClass, periodLabel, queryPath, useBillingRead,
} from './billingApi.js';

const number = new Intl.NumberFormat('en-IN');
const chartNumber = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', notation: 'compact', maximumFractionDigits: 1 });
const statusColors = {
  Unpaid: 'var(--color-warning)', 'Partially Paid': 'var(--color-info)',
  Paid: 'var(--color-accent)', Void: 'var(--color-text-muted)',
};

export function FinancialSummary({ result, onRetry }) {
  const data = result.value?.data;
  if (!data) return result.error ? <InlineError onRetry={onRetry}>{result.error.message}</InlineError> : <Loading label="Loading lifetime billing totals" lines={3} />;
  const cards = [
    { label: 'Total billed', value: money(data.totalBilledPaise), icon: FileText, color: 'bg-mf-info-soft text-mf-info' },
    { label: 'Total collected', value: money(data.totalCollectedPaise), icon: Wallet, color: 'bg-mf-accent-soft text-mf-accent' },
    { label: 'Outstanding balance', value: money(data.totalOutstandingPaise), icon: CircleDollarSign, color: 'bg-mf-warn-soft text-mf-warn' },
    { label: 'Collection rate', value: number.format(data.collectionRatePercent) + '%', icon: Activity, color: 'bg-mf-accent-soft text-mf-accent' },
    { label: 'Issued invoices', value: number.format(data.totalIssuedInvoices), icon: Receipt, color: 'bg-mf-soft text-mf-text' },
    { label: 'Appointments awaiting billing', value: number.format(data.eligibleCompletedAppointments), icon: CalendarCheck2, color: 'bg-mf-soft text-mf-text' },
  ];
  const wideAmounts = cards.some(({ value }) => value.length > 16);
  return (
    <section className="space-y-3" aria-label="Lifetime statistics" aria-busy={result.loading}>
      {result.error && <InlineError onRetry={onRetry}>{result.error.message}</InlineError>}
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <h2 className="font-semibold tracking-tight">Lifetime statistics</h2>
        <p className="text-xs text-mf-muted">All dates · INR</p>
      </div>
      <dl className={'grid gap-2 @4xl:grid-cols-3 ' + (wideAmounts ? '@xl:grid-cols-2' : '@min-[20rem]:grid-cols-2')}>
        {cards.map(({ label, value, icon: Icon, color }) => (
          <div key={label} className={panelClass + ' flex flex-col items-start gap-2 p-3 @lg:flex-row @lg:gap-3 @lg:p-4'}>
            <span className={'grid size-8 shrink-0 @lg:size-10 place-items-center rounded-xl ' + color}><Icon size={18} aria-hidden="true" /></span>
            <div className="min-w-0">
              <dt className="text-sm font-medium text-mf-muted">{label}</dt>
              <dd className="mt-1 text-lg font-semibold tracking-tight tabular-nums [overflow-wrap:anywhere] @lg:text-2xl">{value}</dd>
            </div>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-5 text-mf-muted">
        Collections include historical payments on Void invoices{data.collectedOnVoidInvoicesPaise > 0 ? ' (' + money(data.collectedOnVoidInvoicesPaise) + ')' : ''}.
        {' '}Outstanding balances and the collection rate use issued invoices only.
      </p>
    </section>
  );
}

function TrendChart({ trends }) {
  const id = useId();
  const [active, setActive] = useState(null);
  if (!trends.some(({ billedPaise, collectedPaise }) => billedPaise || collectedPaise)) return <Empty>No billing or collection activity in this date range.</Empty>;
  const peak = Math.max(...trends.flatMap(({ billedPaise, collectedPaise }) => [billedPaise, collectedPaise]), 1);
  const ticks = [...new Set([peak, Math.round(peak * 0.75), Math.round(peak * 0.5), Math.round(peak * 0.25), 0])];
  const step = Math.max(1, Math.ceil((trends.length - 1) / 5));
  const x = (i) => trends.length === 1 ? 380 : 75 + i * 600 / (trends.length - 1);
  const y = (amount) => 171 - amount / peak * 147;
  const series = [{ key: 'billedPaise', name: 'Billed', color: 'var(--color-info)' }, { key: 'collectedPaise', name: 'Collected', color: 'var(--color-accent)' }];
  const selected = trends[active] ?? null;

  return (
    <figure className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs font-medium text-mf-muted">
        {series.map(({ name, color }, index) => (
          <span key={name} className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className={'w-5 border-t-2 ' + (index === 0 ? 'border-dashed' : '')} style={{ borderColor: color }} />{name}
          </span>
        ))}
      </div>
      <div className="mt-2 overflow-x-auto">
        <svg viewBox="0 0 710 210" className="h-auto w-full min-w-[410px]" role="group" aria-labelledby={id}>
          <title id={id}>Billed and collected amounts by UTC period</title>
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1="75" x2="675" y1={y(tick)} y2={y(tick)} stroke="var(--color-border)" />
              <text x="68" y={y(tick) + 4} textAnchor="end" fill="var(--color-text-muted-strong)" fontSize="11">
                {peak < 100000 ? money(tick) : chartNumber.format(tick / 100)}
              </text>
            </g>
          ))}
          {series.map(({ key, color }, index) => (
            <polyline key={key} fill="none" stroke={color} strokeWidth="2.5" strokeDasharray={index === 0 ? '5 4' : undefined} strokeLinejoin="round"
              points={trends.map((row, i) => x(i) + ',' + y(row[key])).join(' ')} />
          ))}
          {trends.map((row, i) => {
            const label = periodLabel(row.period) + ' · Billed ' + money(row.billedPaise) + ' · Collected ' + money(row.collectedPaise);
            const hitWidth = trends.length === 1 ? 32 : Math.min(26, 600 / (trends.length - 1));
            return (
              <g key={row.period} tabIndex={0} aria-label={label} onFocus={() => setActive(i)} onBlur={() => setActive(null)}
                onPointerEnter={() => setActive(i)} onPointerLeave={() => setActive(null)} className="focus-visible:outline-none">
                <title>{label}</title>
                {active === i && <line x1={x(i)} x2={x(i)} y1="23" y2="171" stroke="var(--color-text-muted)" strokeDasharray="3 3" />}
                {series.map(({ key, color }) => <circle key={key} cx={x(i)} cy={y(row[key])} r={active === i ? 5 : trends.length > 30 ? 1.6 : 3} fill={color} />)}
                <rect x={x(i) - hitWidth / 2} y="20" width={hitWidth} height="153" fill="transparent" />
                {(i % step === 0 || i === trends.length - 1) && (i === trends.length - 1 || trends.length - 1 - i >= step / 2) && (
                  <text x={x(i)} y="193" textAnchor={trends.length === 1 ? 'middle' : i === 0 ? 'start' : i === trends.length - 1 ? 'end' : 'middle'}
                    fill="var(--color-text-muted-strong)" fontSize="10">{periodLabel(row.period)}</text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <figcaption className="min-h-6 text-xs text-mf-muted" aria-live="polite">
        {selected && <>{periodLabel(selected.period)} · Billed {money(selected.billedPaise)} · Collected {money(selected.collectedPaise)}</>}
      </figcaption>
      <details className="mt-1 text-sm">
        <summary className="cursor-pointer font-medium text-mf-accent">View trend values</summary>
        <div className="mt-2 max-h-60 overflow-auto rounded-xl border border-mf-border">
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="sticky top-0 bg-mf-soft"><tr><th scope="col" className="p-2">UTC period</th><th scope="col">Billed</th><th scope="col">Collected</th></tr></thead>
            <tbody className="divide-y divide-mf-border">{trends.map((row) => <tr key={row.period}><th scope="row" className="p-2 font-medium">{periodLabel(row.period)}</th><td>{money(row.billedPaise)}</td><td>{money(row.collectedPaise)}</td></tr>)}</tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

function StatusChart({ distribution }) {
  const total = distribution.reduce((sum, { count }) => sum + count, 0);
  if (!total) return <Empty>No invoices were issued in this date range.</Empty>;
  const arcs = distribution.reduce((list, row) => {
    const share = row.count * 100 / total;
    const offset = list.length ? list.at(-1).offset + list.at(-1).share : 0;
    return [...list, { ...row, share, offset }];
  }, []);
  return (
    <div className="grid items-center gap-3 @sm:grid-cols-[auto_1fr] @lg:gap-5">
      <svg viewBox="0 0 112 112" role="img" aria-label={number.format(total) + ' invoices by payment status'} className="mx-auto size-28 shrink-0 lg:size-36 xl:size-44">
        <circle cx="56" cy="56" r="43" stroke="var(--color-border)" strokeWidth="11" fill="none" />
        {arcs.filter(({ count }) => count > 0).map(({ status, count, share, offset }) => (
          <circle key={status} cx="56" cy="56" r="43" pathLength="100" stroke={statusColors[status]} strokeWidth="11" fill="none"
            strokeDasharray={share + ' ' + (100 - share)} strokeDashoffset={-offset} transform="rotate(-90 56 56)">
            <title>{status + ': ' + number.format(count)}</title>
          </circle>
        ))}
        <text x="56" y="60" textAnchor="middle" fill="var(--color-text)" fontSize={total > 99999 ? 13 : 19} fontWeight="600">{number.format(total)}</text>
        <text x="56" y="76" textAnchor="middle" fill="var(--color-text-muted-strong)" fontSize="9">invoices</text>
      </svg>
      <ul className="space-y-2 text-sm">
        {distribution.map(({ status, count }) => (
          <li key={status} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 text-mf-muted"><span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: statusColors[status] }} />{status}</span>
            <span className="font-semibold tabular-nums">{number.format(count)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AmountBreakdown({ rows, empty, methods = false }) {
  if (!rows.some(({ amountPaise, transactionCount }) => amountPaise > 0 || (transactionCount ?? 0) > 0)) return <Empty>{empty}</Empty>;
  const peak = Math.max(...rows.map(({ amountPaise }) => amountPaise), 1);
  return (
    <ul className="space-y-3">
      {rows.map(({ key, label, amountPaise, transactionCount }) => (
        <li key={key}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 text-sm">
            <span className="font-medium [overflow-wrap:anywhere]">{label}</span>
            <span className="text-right font-semibold tabular-nums">{money(amountPaise)}</span>
          </div>
          <div aria-hidden="true" className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-mf-soft">
            <div className={'h-full rounded-full ' + (methods ? 'bg-mf-info' : 'bg-mf-accent')} style={{ width: amountPaise / peak * 100 + '%' }} />
          </div>
          {methods && <p className="mt-1 text-xs text-mf-muted">{number.format(transactionCount)} {transactionCount === 1 ? 'transaction' : 'transactions'}</p>}
        </li>
      ))}
    </ul>
  );
}

function departmentRows(breakdown) {
  return [
    ...breakdown.data.map((row) => ({ key: row.departmentId ?? 'unattributed', label: row.departmentName, amountPaise: row.amountPaise })),
    ...(breakdown.otherAmountPaise > 0 ? [{ key: 'other', label: 'Other departments', amountPaise: breakdown.otherAmountPaise }] : []),
  ];
}

function ActivityList({ payments, onView }) {
  if (!payments.length) return <Empty>No successful payments were recorded in this range.</Empty>;
  return (
    <ul className="divide-y divide-mf-border">
      {payments.map((payment) => (
        <li key={payment.paymentId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3 first:pt-0 last:pb-0">
          <div className="flex min-w-0 flex-1 basis-40 items-start gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-mf-accent-soft text-mf-accent"><ArrowDownLeft size={16} aria-hidden="true" /></span>
            <div className="min-w-0">
              <p className="text-sm font-semibold">{payment.method} <span className="font-normal text-mf-muted">· {dateLabel(payment.paymentDate)}</span></p>
              <Identifier label="Receipt number" value={payment.receiptNumber} />
              {payment.invoiceStatus === 'Void' && <span className="text-xs text-mf-muted">Invoice is Void</span>}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-sm font-semibold tabular-nums">{money(payment.amountPaise)}</span>
            {payment.invoiceNumber && <Button variant="quiet" onClick={() => onView(payment.invoiceId)} aria-label={'View invoice for ' + payment.receiptNumber} className="px-2"><ArrowUpRight size={16} aria-hidden="true" /></Button>}
          </div>
        </li>
      ))}
    </ul>
  );
}

export default function BillingAnalytics({ request, revision, onView }) {
  const [applied, setApplied] = useState(defaultAnalytics);
  const [draft, setDraft] = useState(applied);
  const [retry, setRetry] = useState(0);
  const path = queryPath('/analytics', { ...applied, recentLimit: 5 });
  const result = useBillingRead(request, path, revision + retry);
  const data = result.value?.data;
  const validation = dateRangeError(draft, true);
  const changed = Object.keys(applied).some((key) => draft[key] !== applied[key]);
  const update = (key, value) => setDraft((previous) => ({ ...previous, [key]: value }));

  return (
    <section className="space-y-4" aria-label="Financial analytics">
      <Panel title="Financial analytics" description="Billed amounts use invoice issue dates. Collections use payment dates.">
        <form className="grid grid-cols-2 items-end gap-2 @2xl:flex @2xl:flex-wrap" onSubmit={(event) => { event.preventDefault(); if (!validation) setApplied(draft); }}>
          <Field label="Interval">
            <select className={inputClass} value={draft.interval} onChange={(event) => {
              const interval = event.target.value;
              setDraft((previous) => {
                const next = { ...previous, interval };
                return dateRangeError(next, true) ? defaultAnalytics(interval) : next;
              });
            }}>
              <option value="daily">Daily</option><option value="monthly">Monthly</option>
            </select>
          </Field>
          <DateFields from={draft.from} to={draft.to} onChange={update} />
          <Button type="submit" variant="primary" disabled={Boolean(validation) || !changed}>Apply range</Button>
        </form>
        {validation && <p role="alert" className="mt-2 text-sm text-mf-danger">{validation}</p>}
        <p className="mt-2 text-xs text-mf-muted">Dates are inclusive UTC days. Up to 92 daily or 24 monthly periods.</p>
      </Panel>
      {result.error && <InlineError onRetry={() => setRetry((value) => value + 1)}>{result.error.message}</InlineError>}
      {!data && result.loading && <Loading label="Loading financial analytics" lines={5} />}
      {data && (
        <div className="grid gap-4 @4xl:grid-cols-2" aria-busy={result.loading}>
          <Panel title="Billed vs. collected" description={dateLabel(data.range.from) + ' – ' + dateLabel(data.range.to) + ' · UTC'} className="@4xl:col-span-2">
            <TrendChart trends={data.trends} />
          </Panel>
          <Panel title="Invoice status" description="Current status of invoices issued in this range."><StatusChart distribution={data.invoiceStatusDistribution} /></Panel>
          <Panel title="Collections by payment method" description="Bar lengths compare amounts collected. The longest bar marks the highest amount.">
            <AmountBreakdown methods empty="No payments in this date range." rows={data.paymentMethods.map((row) => ({ ...row, key: row.method, label: row.method }))} />
          </Panel>
          <Panel title="Billed by department" description="Issued invoice amounts, grouped by department.">
            <AmountBreakdown rows={departmentRows(data.billedByDepartment)} empty="No issued invoice amounts in this date range." />
          </Panel>
          <Panel title="Collected by department" description="Payments received, including historical collections on Void invoices.">
            <AmountBreakdown rows={departmentRows(data.collectedByDepartment)} empty="No department collections in this date range." />
          </Panel>
          <Panel title="Recent invoices">
            {data.recentInvoices.length ? <ul className="divide-y divide-mf-border">{data.recentInvoices.map((invoice) => (
              <li key={invoice.invoiceId} className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0 text-sm">
                <div className="min-w-0 flex-1 basis-32">
                  <p className="flex items-center gap-2 font-medium [overflow-wrap:anywhere]"><Landmark size={15} aria-hidden="true" />{invoice.departmentName ?? 'Unattributed'}</p>
                  <p className="mt-1 text-xs text-mf-muted">{dateLabel(invoice.issuedAt)} · {money(invoice.totalAmountPaise)}</p>
                  <Identifier label="Invoice number" value={invoice.invoiceNumber} />
                </div>
                <div className="flex items-center gap-1"><StatusBadge status={invoice.paymentStatus} /><Button variant="quiet" onClick={() => onView(invoice.invoiceId)} aria-label={'View ' + invoice.invoiceNumber} className="px-2"><ArrowUpRight size={16} aria-hidden="true" /></Button></div>
              </li>
            ))}</ul> : <Empty>No invoices were issued in this date range.</Empty>}
          </Panel>
          <Panel title="Recent payment activity"><ActivityList payments={data.recentPayments} onView={onView} /></Panel>
        </div>
      )}
    </section>
  );
}
