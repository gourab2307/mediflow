import { useEffect, useRef, useState } from 'react';
import { Activity, CalendarDays, ClipboardList, Download, FileSpreadsheet, FileText, HeartPulse, LoaderCircle, Package, WalletCards, X } from 'lucide-react';
import { Button } from '../billing/BillingUi.jsx';
import AnalyticsFilters from './AnalyticsFilters.jsx';
import { intervalLabels } from './analyticsDateRange.js';
import { rangeLabel } from './analyticsFormat.js';
import { reportError, reportFailure, reportIntervals, reportTypes, requestReport, startReportDownload } from './reportDownloads.js';

const icons = { overview: Activity, patients: HeartPulse, appointments: CalendarDays, 'clinical-activity': ClipboardList, financial: WalletCards, inventory: Package };
const formats = [
  { id: 'pdf', title: 'PDF Report', icon: FileText, description: 'Printable A4 pages with summary, chart, complete tables, definitions and page numbers.' },
  { id: 'csv', title: 'CSV Spreadsheet', icon: FileSpreadsheet, description: 'Detailed aggregates with full Unicode text and exact decimal INR for spreadsheet import.' },
];
function Choice({ selected, onClick, icon: Icon, title, description, name }) {
  return <button type="button" role="radio" aria-checked={selected} onClick={onClick}
    className={'group min-w-0 rounded-2xl border p-4 text-left shadow-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mf-accent motion-reduce:transition-none ' +
      (selected ? 'border-mf-accent bg-mf-accent-soft' : 'border-mf-border bg-mf-surface hover:border-mf-accent')}>
    <span className="flex items-start gap-3"><span className={'grid size-10 shrink-0 place-items-center rounded-xl ' + (selected ? 'bg-mf-surface text-mf-accent' : 'bg-mf-soft text-mf-muted')}><Icon size={20} aria-hidden="true" /></span>
      <span className="min-w-0 flex-1"><span className="block font-semibold text-mf-text">{title}</span><span className="mt-1 block text-xs leading-5 text-mf-muted">{description}</span></span>
      <span aria-hidden="true" className={'mt-1 grid size-5 shrink-0 place-items-center rounded-full border text-xs ' + (selected ? 'border-mf-accent bg-mf-accent text-white' : 'border-mf-border')}>{selected ? '✓' : ''}</span></span>
    {selected && <span className="mt-3 block text-xs font-semibold text-mf-accent">Selected {name}</span>}
  </button>;
}

export default function AnalyticsReports({ token, logout, range, preset, onApply }) {
  const [type, setType] = useState('overview');
  const [format, setFormat] = useState('pdf');
  const [status, setStatus] = useState(null);
  const [active, setActive] = useState(null);
  const activeRef = useRef(null);
  const sequence = useRef(0);
  const typeRef = useRef(type);
  const rangeRef = useRef(range);
  const formatRef = useRef(format);
  useEffect(() => { typeRef.current = type; rangeRef.current = range; formatRef.current = format; }, [type, range, format]);
  const chosen = reportTypes.find((report) => report.id === type);
  const problem = reportError(type, format, range);

  function cancel() {
    if (!activeRef.current) return;
    activeRef.current.controller.abort();
    activeRef.current = null;
    sequence.current++;
    setActive(null);
    setStatus({ kind: 'cancel', message: 'Generation cancelled. No download was started.' });
  }
  function selectType(next) { if (next !== type) { cancel(); setType(next); setStatus(null); } }
  function selectFormat(next) { if (next !== format) { cancel(); setFormat(next); setStatus(null); } }
  function apply(next, nextPreset) { cancel(); setStatus(null); onApply(next, nextPreset); }

  useEffect(() => () => { activeRef.current?.controller.abort(); activeRef.current = null; sequence.current++; }, []);
  function generate() {
    if (activeRef.current || problem) return;
    const config = { type, format, range: { ...range } };
    const controller = new AbortController();
    const id = ++sequence.current;
    activeRef.current = { controller, id };
    setActive(config);
    setStatus(null);
    requestReport(config, token, controller.signal).then(({ blob, filename }) => {
      if (controller.signal.aborted || activeRef.current?.id !== id || typeRef.current !== config.type
        || formatRef.current !== config.format || rangeRef.current.from !== config.range.from
        || rangeRef.current.to !== config.range.to || rangeRef.current.interval !== config.range.interval) return;
      startReportDownload(blob, filename);
      setStatus({ kind: 'success', message: `${reportTypes.find((item) => item.id === config.type).title} ${config.format.toUpperCase()} download started.` });
    }).catch((error) => {
      if (controller.signal.aborted || activeRef.current?.id !== id) return;
      if (error.status === 401) logout();
      const failure = error.status === undefined ? reportFailure(0) : error;
      setStatus({ kind: 'error', message: failure.message, advice: failure.advice, status: failure.status });
    }).finally(() => {
      if (activeRef.current?.id === id) { activeRef.current = null; setActive(null); }
    });
  }

  return <div className="min-w-0 space-y-5">
    <section className="rounded-2xl border border-mf-border bg-mf-surface p-4 @lg:p-5"><p className="text-xs font-semibold uppercase tracking-wider text-mf-accent">Administrative exports</p><h2 className="mt-1 text-xl font-bold tracking-tight @lg:text-2xl">Reports &amp; Exports</h2><p className="mt-1 text-sm leading-6 text-mf-muted">Select an aggregate hospital report, its reporting dates and a download format. Generation starts only when you choose to download.</p></section>
    <section aria-labelledby="report-selection" className="space-y-3"><div><h3 id="report-selection" className="text-base font-semibold">Choose a report</h3><p className="text-xs text-mf-muted">Each report is generated from the current authoritative database records.</p></div>
      <div role="radiogroup" aria-labelledby="report-selection" className="grid gap-3 @lg:grid-cols-2 @4xl:grid-cols-3">{reportTypes.map((report) => <Choice key={report.id} name="report" selected={type === report.id} onClick={() => selectType(report.id)} icon={icons[report.id]} title={report.title} description={report.description} />)}</div>
    </section>
    <section className="space-y-3"><div><h3 className="text-base font-semibold">Reporting dates</h3><p className="text-xs text-mf-muted">The applied Analytics workspace dates determine this download. Custom draft dates must be applied first.</p></div>
      <AnalyticsFilters key={type} applied={range} appliedPreset={preset} onApply={apply} supported={reportIntervals(type)} reportName={chosen.title} />
      {problem && <p role="alert" id="report-configuration-error" className="rounded-xl border border-mf-warn bg-mf-surface px-3 py-2 text-sm text-mf-warn">{problem} Select a supported interval or adjust the dates before generating.</p>}
    </section>
    <section aria-labelledby="format-selection" className="space-y-3"><h3 id="format-selection" className="text-base font-semibold">Download format</h3><div role="radiogroup" aria-labelledby="format-selection" className="grid gap-3 @lg:grid-cols-2">{formats.map((item) => <Choice key={item.id} name="format" selected={format === item.id} onClick={() => selectFormat(item.id)} icon={item.icon} title={item.title} description={item.description} />)}</div></section>
    <section className="rounded-2xl border border-mf-border bg-mf-surface p-4 @lg:p-5"><h3 className="font-semibold">Ready to generate</h3><dl className="mt-3 grid gap-3 text-sm @lg:grid-cols-2 @4xl:grid-cols-3">
      {[['Report', chosen.title], ['Selected dates', rangeLabel(range)], ['Start (UTC)', range.from], ['End (UTC)', range.to], ['Interval', intervalLabels[range.interval] ?? range.interval], ['Format', format.toUpperCase()], ['Timezone', 'UTC']].map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-mf-muted">{label}</dt><dd className="font-medium text-mf-text [overflow-wrap:anywhere]">{value}</dd></div>)}
    </dl><p className="mt-4 text-xs leading-5 text-mf-muted">Current snapshots are independent of these dates. Selected activity follows each metric’s documented date basis. Exports contain aggregate administrative information from current authoritative records.</p>
      <div className="mt-4 flex flex-wrap items-center gap-3"><Button variant="primary" onClick={generate} disabled={Boolean(active) || Boolean(problem)} aria-describedby={problem ? 'report-configuration-error' : undefined} aria-busy={Boolean(active)}><Download size={16} aria-hidden="true" />Generate &amp; Download</Button>
        {active && <Button onClick={cancel}><X size={15} aria-hidden="true" />Cancel</Button>}
        {status?.kind === 'error' && !active && status.status !== 401 && status.status !== 403 && !problem && <Button onClick={generate}>Retry download</Button>}</div>
      {active && <p role="status" className="mt-3 flex items-center gap-2 text-sm text-mf-accent"><LoaderCircle size={16} aria-hidden="true" className="motion-safe:animate-spin" />Generating {reportTypes.find((item) => item.id === active.type).title} {active.format.toUpperCase()}… This may take several seconds.</p>}
      {status && <p role={status.kind === 'error' ? 'alert' : 'status'} className={'mt-3 text-sm leading-5 ' + (status.kind === 'error' ? 'text-mf-danger' : 'text-mf-muted')}>{status.message}{status.advice && ` ${status.advice}`}</p>}
    </section>
    <details className="rounded-2xl border border-mf-border bg-mf-surface p-4 text-xs leading-5 text-mf-muted"><summary className="cursor-pointer font-medium text-mf-text">Format guidance &amp; limitations</summary><div className="mt-3 space-y-2"><p>PDF includes detailed tables and can span many A4 pages. Its standard font has limited glyph support; CSV preserves full Unicode text.</p><p>Spreadsheet applications may round large numbers. Import the CSV value column as text to preserve exact large decimal INR values.</p><p>Dates use UTC. Current snapshots do not change with the selected dates. Financial and inventory amounts use authoritative exact monetary values.</p></div></details>
  </div>;
}
