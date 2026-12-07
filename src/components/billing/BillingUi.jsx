import { useEffect, useId, useRef, useState } from 'react';
import { motion, useIsPresent, useReducedMotion } from 'motion/react';
import { Check, ChevronLeft, ChevronRight, CircleAlert, Copy, X } from 'lucide-react';
import { inputClass, panelClass } from './billingApi.js';

const buttons = {
  primary: 'bg-mf-accent text-mf-on-accent hover:bg-mf-accent-hover',
  secondary: 'border border-mf-border bg-mf-surface text-mf-text hover:bg-mf-soft',
  quiet: 'text-mf-accent hover:bg-mf-accent-soft',
};

export function Button({ children, variant = 'secondary', className = '', type = 'button', ...props }) {
  return (
    <button
      type={type}
      className={'inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-55 focus-visible:outline-2 focus-visible:outline-mf-accent ' + buttons[variant] + ' ' + className}
      {...props}
    >
      {children}
    </button>
  );
}

export function Identifier({ value, label, truncate = true }) {
  const [feedback, setFeedback] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback('Copied ' + label.toLowerCase() + '.');
    } catch {
      setFeedback('Copy is unavailable. Select the complete identifier below.');
    }
  }

  const failed = feedback.startsWith('Copy is unavailable');
  return (
    <div className="min-w-0 text-xs text-mf-muted">
      <div className="flex min-w-0 items-center gap-1">
        <span title={value} className={truncate ? 'min-w-0 truncate' : 'min-w-0 select-all [overflow-wrap:anywhere]'}>{value}</span>
        <button type="button" onClick={copy} aria-label={'Copy ' + label.toLowerCase() + ' ' + value}
          className="grid size-8 shrink-0 place-items-center rounded-lg hover:bg-mf-soft hover:text-mf-text">
          {feedback && !failed ? <Check size={14} aria-hidden="true" className="text-mf-success" /> : <Copy size={14} aria-hidden="true" />}
        </button>
      </div>
      <span role="status" className={failed ? 'block' : 'sr-only'}>{feedback}</span>
      {failed && <span className="block select-all [overflow-wrap:anywhere]">{value}</span>}
    </div>
  );
}

export const modalActions = 'sticky -bottom-4 z-10 -mx-4 flex flex-wrap justify-end gap-2 border-t border-mf-border bg-mf-surface px-4 py-3 sm:-bottom-6 sm:-mx-6 sm:px-6';

const badgeStyles = {
  Paid: 'bg-mf-success-soft text-mf-success',
  'Partially Paid': 'bg-mf-info-soft text-mf-info',
  Unpaid: 'bg-mf-warn-soft text-mf-warn',
  Void: 'bg-mf-soft text-mf-muted',
};

export function StatusBadge({ status }) {
  return (
    <span className={'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ' + (badgeStyles[status] ?? badgeStyles.Void)}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />{status}
    </span>
  );
}

export function Panel({ title, description, children, className = '' }) {
  return (
    <section className={panelClass + ' ' + className}>
      <header className="px-4 pt-4 @md:px-5 @md:pt-5">
        <h3 className="font-semibold tracking-tight text-mf-text">{title}</h3>
        {description && <p className="mt-1 text-sm leading-5 text-mf-muted">{description}</p>}
      </header>
      <div className="p-4 @md:p-5">{children}</div>
    </section>
  );
}

export function Field({ label, children, className = '' }) {
  return <label className={'grid min-w-0 gap-1.5 text-sm font-medium ' + className}><span>{label}</span>{children}</label>;
}

export function InlineError({ children, onRetry }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-mf-border bg-mf-danger-soft p-3 text-sm text-mf-danger" role="alert">
      <p className="flex min-w-0 flex-1 items-start gap-2 [overflow-wrap:anywhere]"><CircleAlert aria-hidden="true" size={17} className="mt-0.5 shrink-0" />{children}</p>
      {onRetry && <Button onClick={onRetry}>Try again</Button>}
    </div>
  );
}

export function Loading({ label = 'Loading billing data', lines = 4 }) {
  return (
    <div role="status" className="space-y-2 py-2">
      <span className="sr-only">{label}</span>
      {Array.from({ length: lines }, (_, i) => <div key={i} aria-hidden="true" className="h-8 rounded-lg bg-mf-skeleton motion-safe:animate-pulse" />)}
    </div>
  );
}

export function Empty({ children }) {
  return <p className="rounded-xl border border-dashed border-mf-border bg-mf-soft px-4 py-7 text-center text-sm text-mf-muted">{children}</p>;
}

export function Pager({ pagination, onPage, disabled = false, label = 'Results' }) {
  if (!pagination) return null;
  const { page, total, totalPages } = pagination;
  const hasNext = page < Math.min(10000, totalPages);
  return (
    <nav aria-label={label + ' pages'} className="flex flex-wrap items-center justify-between gap-2 pt-3 text-sm text-mf-muted">
      <span>{total.toLocaleString('en-IN')} {total === 1 ? 'result' : 'results'}{total > 0 && ' · Page ' + page + ' of ' + totalPages}</span>
      <div className="flex gap-2">
        <Button disabled={disabled || page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page"><ChevronLeft size={17} aria-hidden="true" /></Button>
        <Button disabled={disabled || !hasNext} onClick={() => onPage(page + 1)} aria-label="Next page"><ChevronRight size={17} aria-hidden="true" /></Button>
      </div>
    </nav>
  );
}

export function DateFields({ from, to, onChange }) {
  return (
    <>
      <Field label="From (UTC)"><input className={inputClass} type="date" value={from} onChange={(event) => onChange('from', event.target.value)} /></Field>
      <Field label="To (UTC)"><input className={inputClass} type="date" value={to} onChange={(event) => onChange('to', event.target.value)} /></Field>
    </>
  );
}

export function Modal({ title, subtitle, children, busy, onClose, fallback }) {
  const id = useId();
  const dialog = useRef(null);
  const heading = useRef(null);
  const present = useIsPresent();
  const reduced = useReducedMotion();
  useEffect(() => {
    if (!present) return;
    const node = dialog.current;
    const previous = document.activeElement;
    const alternate = fallback?.current;
    node.showModal();
    return () => {
      node.close();
      if (previous?.isConnected && previous !== document.body && !previous.disabled) previous.focus();
      else if (alternate?.isConnected) alternate.focus();
    };
  }, [present, fallback]);

  useEffect(() => {
    if (present) heading.current.focus();
  }, [present, title]);

  return (
    <motion.dialog
      ref={dialog} aria-labelledby={id} inert={!present}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      initial={reduced ? false : { opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }}
      exit={reduced ? undefined : { opacity: 0, scale: 0.985 }}
      transition={{ duration: reduced ? 0 : 0.2 }}
      className={'fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-3xl overflow-x-hidden overflow-y-auto overscroll-contain rounded-2xl border border-mf-border bg-mf-surface text-mf-text shadow-xl backdrop:bg-mf-overlay ' + (!present ? 'pointer-events-none z-50 block' : '')}
    >
      <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-mf-border bg-mf-surface p-4 sm:px-6">
        <div className="min-w-0">
          <h2 id={id} ref={heading} tabIndex={-1} className="billing-dialog-title text-xl font-semibold tracking-tight">{title}</h2>
          {subtitle && <p className="mt-1 text-sm text-mf-muted [overflow-wrap:anywhere]">{subtitle}</p>}
        </div>
        <Button disabled={busy} onClick={onClose} aria-label="Close dialog" className="shrink-0 px-2.5"><X size={18} aria-hidden="true" /></Button>
      </div>
      <div className="space-y-4 p-4 sm:p-6">{children}</div>
    </motion.dialog>
  );
}
