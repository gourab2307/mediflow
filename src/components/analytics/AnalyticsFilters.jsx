import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { Button, Field } from '../billing/BillingUi.jsx';
import { inputClass } from '../billing/billingApi.js';
import { intervalLabels, presets, presetRange, rangeError } from './analyticsDateRange.js';
export default function AnalyticsFilters({ applied, appliedPreset, onApply, supported, reportName }) {
  const [preset, setPreset] = useState(appliedPreset);
  const [draft, setDraft] = useState(applied);
  const [submitted, setSubmitted] = useState(false);
  const error = rangeError(draft, supported);
  const unsupported = !supported.includes(draft.interval);
  const needsAdjustment = !supported.includes(applied.interval);
  function choosePreset(value) {
    setPreset(value); setSubmitted(needsAdjustment);
    if (value !== 'custom') {
      const next = { ...presetRange(value), interval: draft.interval };
      setDraft(next);
      if (!rangeError(next, supported)) onApply(next, value);
    }
  }
  function changeInterval(interval) {
    const next = { ...draft, interval }; setDraft(next); setSubmitted(true);
    if (preset !== 'custom' && !rangeError(next, supported)) onApply(next, preset);
  }
  function reset() {
    const next = { ...presetRange(), interval: 'daily' };
    setPreset('last30'); setDraft(next); setSubmitted(false); onApply(next, 'last30');
  }
  const pending = Object.keys(draft).some((key) => draft[key] !== applied[key]);
  return <form aria-label="Reporting filters" onSubmit={(event) => { event.preventDefault(); setSubmitted(true); if (!error) onApply(draft, preset); }}
    className="rounded-2xl border border-mf-border bg-mf-surface p-3 @lg:p-4">
    <div className="flex flex-wrap items-end gap-3">
      <Field label="Reporting period" className="min-w-36 flex-1 @3xl:max-w-48"><select aria-label="Reporting period" className={inputClass} value={preset} onChange={(e) => choosePreset(e.target.value)}>{presets.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
      {preset === 'custom' && <><Field label="From (UTC)" className="min-w-36 flex-1"><input type="date" aria-label="From (UTC)" required value={draft.from} className={inputClass} onChange={(e) => setDraft({ ...draft, from: e.target.value })} /></Field>
        <Field label="To (UTC)" className="min-w-36 flex-1"><input type="date" aria-label="To (UTC)" required value={draft.to} className={inputClass} onChange={(e) => setDraft({ ...draft, to: e.target.value })} /></Field></>}
      <Field label="Interval" className="min-w-28 flex-1 @3xl:max-w-36"><select aria-label="Reporting interval" className={inputClass} value={draft.interval} onChange={(e) => changeInterval(e.target.value)}>{unsupported && <option value={draft.interval} disabled>{intervalLabels[draft.interval]}</option>}{supported.map((value) => <option key={value} value={value}>{intervalLabels[value]}</option>)}</select></Field>
      {preset === 'custom' && <Button type="submit" variant="primary">Apply range</Button>}
      <Button onClick={reset} aria-label="Reset reporting filters"><RotateCcw size={15} aria-hidden="true" />Reset</Button>
      <p className="text-xs leading-5 text-mf-muted @3xl:ml-auto">UTC calendar days · inclusive dates<br />{pending ? 'Draft changes are not yet applied.' : supported.includes('weekly') ? 'Daily ≤ 92 days · Weekly ≤ 52 Monday-based weeks · Monthly ≤ 24 months' : 'Daily ≤ 92 days · Monthly ≤ 24 months'}</p>
    </div>
    {needsAdjustment && <p role="status" className="mt-3 text-sm leading-5 text-mf-warn">{reportName} supports Daily and Monthly reports. Choose a supported interval to run this report. {preset === 'custom' && 'Apply range to confirm your selection.'}</p>}
    {submitted && error && !unsupported && <p role="alert" className="mt-3 text-sm text-mf-danger">{error}</p>}
  </form>;
}
