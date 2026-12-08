import { useId } from 'react';
import { CircleAlert } from 'lucide-react';
import { Button, InlineError } from '../billing/BillingUi.jsx';
const tones = {
  accent: 'bg-mf-accent-soft text-mf-accent',
  info: 'bg-mf-info-soft text-mf-info',
  warn: 'bg-mf-warn-soft text-mf-warn',
  danger: 'bg-mf-danger-soft text-mf-danger',
  violet: 'bg-mf-violet-soft text-mf-violet',
  neutral: 'bg-mf-soft text-mf-muted',
};

export const surface = 'min-w-0 rounded-2xl border border-mf-border bg-mf-surface shadow-sm';

export function Tag({ tone = 'neutral', children }) {
  return <span className={'inline-flex max-w-full rounded-md px-2 py-0.5 text-xs font-semibold ' + tones[tone]}>{children}</span>;
}

export function Metric({ label, value, detail, icon: Icon, tone = 'accent' }) {
  return (
    <div className={surface + ' flex min-w-0 flex-row items-start gap-2.5 p-3'}>
      <span className={'grid size-8 shrink-0 place-items-center rounded-lg ' + tones[tone]}><Icon size={17} aria-hidden="true" /></span>
      <div className="min-w-0">
        <dt className="text-sm font-medium text-mf-muted">{label}</dt>
        <dd className="mt-1 text-lg font-semibold tracking-tight tabular-nums [overflow-wrap:anywhere] @lg:text-2xl">{value}</dd>
        {detail && <dd className="mt-1 text-xs leading-5 text-mf-muted">{detail}</dd>}
      </div>
    </div>
  );
}

export function InventoryPanel({ title, description, action, children, className = '' }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={surface + ' ' + className}>
      <header className="flex flex-wrap items-start justify-between gap-3 px-4 pt-4 @md:px-5 @md:pt-5">
        <div className="min-w-0">
          <h3 id={id} className="font-semibold tracking-tight text-mf-text">{title}</h3>
          {description && <p className="mt-1 text-sm leading-5 text-mf-muted">{description}</p>}
        </div>
        {action}
      </header>
      <div className="p-4 @md:p-5">{children}</div>
    </section>
  );
}

export function Skeleton({ label, variant = 'rows' }) {
  const metric = variant === 'metrics';
  const chart = variant === 'chart';
  return (
    <div role="status" className={metric ? 'grid gap-3 @min-[21rem]:grid-cols-2 @3xl:grid-cols-3' : 'grid gap-3'}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: metric ? 6 : chart ? 1 : 3 }, (_, index) => (
        <div key={index} aria-hidden="true" className={'rounded-xl motion-safe:animate-pulse ' +
          (metric ? 'h-24 border border-mf-border bg-mf-skeleton' : chart ? 'h-52 bg-mf-skeleton' : 'h-14 bg-mf-skeleton')} />
      ))}
    </div>
  );
}

export function ReadState({ result, label, onRetry, variant, children }) {
  if (result.error && !result.value) {
    return <InlineError onRetry={result.error.status === 403 ? undefined : onRetry}>{result.error.message}</InlineError>;
  }
  if (!result.value) return <Skeleton label={'Loading ' + label} variant={variant} />;
  return (
    <div className="min-w-0 space-y-3" aria-busy={result.loading}>
      {result.error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-mf-warn-soft p-3 text-sm text-mf-warn">
          <p className="flex min-w-0 gap-2"><CircleAlert size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>Showing the last successful result. {result.error.message}</span>
          </p>
          <Button onClick={onRetry}>Try again</Button>
        </div>
      )}
      {children(result.value)}
    </div>
  );
}

export function FieldError({ id, children }) {
  return children ? <p id={id} role="alert" className="text-xs font-medium text-mf-danger">{children}</p> : null;
}

export function DetailsGrid({ fields }) {
  return (
    <dl className="grid gap-x-5 gap-y-0 sm:grid-cols-2">
      {fields.map(([label, value, note]) => (
        <div key={label} className="min-w-0 border-b border-mf-border py-2.5">
          <dt className="text-xs font-medium text-mf-muted">{label}</dt>
          <dd className="mt-0.5 whitespace-pre-wrap text-sm font-semibold tabular-nums [overflow-wrap:anywhere]">{value}</dd>
          {note && <dd className="mt-1 text-xs text-mf-warn">{note}</dd>}
        </div>
      ))}
    </dl>
  );
}
