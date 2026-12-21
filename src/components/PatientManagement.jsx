import { API_BASE_URL } from '../api/config.js';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion, useIsPresent, useReducedMotion } from 'motion/react';
import {
  Archive, ArchiveRestore, CheckCircle2, ChevronLeft, ChevronRight, CircleAlert,
  Pencil, Plus, RefreshCw, Search, SearchX, UserRoundCheck, Users, X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { INDIAN_MOBILE_HELP, normalizeIndianMobile } from '../utils/indianMobile.js';

const API_URL = API_BASE_URL + '/api/patients';
const PAGE_SIZE = 10;
const REASON_LIMIT = 500;
const genders = ['Male', 'Female', 'Other'];
const number = new Intl.NumberFormat();

const focus = 'focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-mf-accent';
const surface = 'rounded-2xl border border-mf-border bg-mf-surface shadow-sm transition-colors duration-200';
const control = 'w-full min-w-0 rounded-xl border border-mf-border bg-mf-surface px-3 py-2.5 text-sm text-mf-text transition-colors duration-200 placeholder:text-mf-muted focus:border-mf-accent ' + focus;
const button = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition duration-150 motion-safe:enabled:active:scale-[.98] ' + focus;
const primary = button + ' bg-mf-accent text-mf-on-accent enabled:hover:bg-mf-accent-hover';
const secondary = button + ' border border-mf-border bg-mf-surface text-mf-text enabled:hover:bg-mf-soft';
const archiveButton = button + ' bg-mf-danger-action text-white enabled:hover:bg-mf-danger-action-hover';
const iconButton = 'inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-mf-muted transition duration-150 enabled:hover:bg-mf-soft enabled:hover:text-mf-text motion-safe:enabled:active:scale-95 ' + focus;

const dialogs = {
  add: { title: 'Add patient', submit: 'Register patient', busy: 'Registering…', icon: Plus },
  edit: { title: 'Edit patient', submit: 'Save changes', busy: 'Saving…', icon: Pencil },
  archive: { title: 'Archive patient', submit: 'Archive patient', busy: 'Archiving…', icon: Archive },
  reactivate: { title: 'Reactivate patient', submit: 'Reactivate patient', busy: 'Reactivating…', icon: ArchiveRestore },
};

class PatientApiError extends Error {
  constructor(status, result) {
    super(result?.message || 'The patient request could not be completed.');
    this.status = status;
    this.blockerCount = result?.blockerCount;
  }
}

async function patientRequest(token, path, { method = 'GET', body, signal } = {}) {
  const response = await fetch(API_URL + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.success) throw new PatientApiError(response.status, result);
  return result.data;
}

function Skeleton({ className }) {
  return (
    <span aria-hidden="true" className={'relative block overflow-hidden rounded-md bg-mf-skeleton ' + className}>
      <span className="absolute inset-0 bg-linear-to-r from-transparent via-mf-surface/65 to-transparent motion-safe:animate-[mediflow-patient-shimmer_1.65s_ease-in-out_infinite]" />
    </span>
  );
}

function PatientStats({ counts, loading, reducedMotion }) {
  const stats = [
    { label: 'Total patients', value: counts?.total, icon: Users, style: 'bg-mf-soft text-mf-text' },
    { label: 'Active patients', value: counts?.active, icon: UserRoundCheck, style: 'bg-mf-accent-soft text-mf-accent' },
    { label: 'Archived patients', value: counts?.archived, icon: Archive, style: 'bg-mf-warn-soft text-mf-warn' },
  ];

  return (
    <dl aria-label="Patient statistics" aria-busy={loading} className="grid gap-3 @lg:grid-cols-3 @xl:gap-4">
      {stats.map(({ label, value, icon: Icon, style }, index) => (
        <motion.div
          key={label}
          initial={reducedMotion ? false : { opacity: 0, y: 7 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reducedMotion ? 0 : 0.24, delay: reducedMotion ? 0 : index * 0.045 }}
          className={surface + ' flex min-w-0 items-center justify-between gap-3 p-4 hover:border-mf-accent-line @lg:p-5'}
        >
          <div className="min-w-0">
            <dt className="text-sm font-medium text-mf-muted">{label}</dt>
            <dd className="mt-1 text-3xl leading-none font-semibold tracking-tight tabular-nums">
              {value !== undefined ? number.format(value) : loading ? <Skeleton className="h-8 w-12" /> : '—'}
            </dd>
          </div>
          <span className={'grid size-10 shrink-0 place-items-center rounded-xl @xl:size-11 ' + style}>
            <Icon size={20} strokeWidth={1.8} aria-hidden="true" />
          </span>
        </motion.div>
      ))}
    </dl>
  );
}

function StatusTabs({ id, activeTab, counts, onChange, reducedMotion }) {
  const tabs = [
    { key: 'active', label: 'Active', icon: UserRoundCheck },
    { key: 'archived', label: 'Archived', icon: Archive },
  ];

  function onTabKey(event, current) {
    const keys = { ArrowLeft: true, ArrowRight: true, Home: true, End: true };
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 'active'
      : event.key === 'End' ? 'archived'
        : current === 'active' ? 'archived' : 'active';
    onChange(next);
    event.currentTarget.parentElement.querySelector('[data-tab="' + next + '"]')?.focus();
  }

  return (
    <LayoutGroup id={id}>
      <div role="tablist" aria-label="Patient status" className="flex min-w-0 flex-wrap gap-x-4 @lg:gap-x-6">
        {tabs.map(({ key, label, icon: Icon }) => (
          <button
            key={key} id={id + '-' + key} data-tab={key} role="tab" type="button"
            aria-selected={activeTab === key} aria-controls={id + '-panel'} tabIndex={activeTab === key ? 0 : -1}
            onClick={() => onChange(key)} onKeyDown={(event) => onTabKey(event, key)}
            className={'relative inline-flex min-h-12 items-center gap-1.5 rounded-t-lg px-1.5 text-sm font-semibold transition-colors hover:text-mf-accent ' +
              (activeTab === key ? 'text-mf-accent ' : 'text-mf-muted ') + focus}
          >
            <Icon size={16} className="hidden @sm:block" aria-hidden="true" />
            {label}
            {counts && <span className="rounded-md bg-mf-soft px-1.5 py-0.5 text-xs tabular-nums">{number.format(counts[key])}</span>}
            {activeTab === key && (
              <motion.span
                aria-hidden="true" layoutId={reducedMotion ? undefined : 'status-indicator'}
                className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-mf-accent"
                transition={{ duration: reducedMotion ? 0 : 0.2, ease: 'easeOut' }}
              />
            )}
          </button>
        ))}
      </div>
    </LayoutGroup>
  );
}

function PatientTable({ patients, onAction }) {
  const headers = ['Patient', 'Phone', 'Age', 'Gender', 'Status', 'Actions'];
  const cell = 'min-w-0 px-3 py-1 @3xl:px-4 @3xl:py-3.5';
  const mobileLabel = 'block text-xs font-medium text-mf-muted @3xl:hidden';

  return (
    <table role="table" aria-label="Patient records" className="block w-full text-left text-sm @3xl:table">
      <thead role="rowgroup" className="sr-only bg-mf-soft @3xl:not-sr-only @3xl:table-header-group">
        <tr role="row">
          {headers.map((label) => (
            <th key={label} role="columnheader" scope="col" className={'px-4 py-3 text-xs font-semibold text-mf-muted' + (label === 'Actions' ? ' text-right' : '')}>{label}</th>
          ))}
        </tr>
      </thead>
      <tbody role="rowgroup" className="block divide-y divide-mf-border @3xl:table-row-group">
        {patients.map((patient) => {
          const archived = patient.isArchived === true;
          const initials = patient.name?.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join('').toLocaleUpperCase() || '?';
          return (
            <tr key={patient._id} role="row" className="grid grid-cols-1 items-center gap-y-2 px-1 py-3 transition-colors duration-150 hover:bg-mf-soft @sm:grid-cols-2 @3xl:table-row">
              <td role="cell" className={cell + ' @sm:col-span-2'}>
                <div className="flex min-w-0 items-center gap-3">
                  <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-mf-accent-soft text-xs font-semibold text-mf-accent ring-1 ring-inset ring-mf-accent-line/45">{initials}</span>
                  <span className="font-semibold break-words [overflow-wrap:anywhere]">{patient.name}</span>
                </div>
              </td>
              <td role="cell" className={cell + ' @sm:col-span-2 text-mf-muted tabular-nums [overflow-wrap:anywhere]'}>
                <span className={mobileLabel}>Phone</span>{patient.phone}
              </td>
              <td role="cell" className={cell + ' tabular-nums'}><span className={mobileLabel}>Age</span>{patient.age}</td>
              <td role="cell" className={cell}><span className={mobileLabel}>Gender</span>{patient.gender}</td>
              <td role="cell" className={cell}>
                <span className={'inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-semibold ' +
                  (archived ? 'bg-mf-warn-soft text-mf-warn' : 'bg-mf-accent-soft text-mf-accent')}>
                  <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />{archived ? 'Archived' : 'Active'}
                </span>
              </td>
              <td role="cell" className={cell}>
                <div className="flex flex-wrap gap-0.5 @sm:justify-end">
                  {archived ? (
                    <RowAction label="Reactivate" icon={ArchiveRestore} patient={patient} onClick={() => onAction('reactivate', patient)} />
                  ) : (
                    <>
                      <RowAction label="Edit" icon={Pencil} patient={patient} onClick={() => onAction('edit', patient)} />
                      <RowAction label="Archive" icon={Archive} patient={patient} onClick={() => onAction('archive', patient)} />
                    </>
                  )}
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function RowAction({ label, icon: Icon, patient, onClick }) {
  return (
    <button
      type="button" aria-label={label + ' ' + patient.name} onClick={onClick}
      className={iconButton + ' group relative w-auto gap-1.5 px-2 @sm:w-10 @sm:px-0'}
    >
      <Icon size={17} aria-hidden="true" />
      <span aria-hidden="true" className="text-xs font-semibold @sm:sr-only">{label}</span>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute right-0 bottom-full z-10 mb-1 hidden rounded-md border border-mf-border bg-mf-surface px-2 py-1 text-xs font-medium whitespace-nowrap text-mf-text opacity-0 shadow-sm transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 @sm:block"
      >
        {label} patient
      </span>
    </button>
  );
}

function Pagination({ page, totalPages, total, onChange }) {
  const first = (page - 1) * PAGE_SIZE + 1;
  const last = Math.min(first + PAGE_SIZE - 1, total);
  return (
    <nav aria-label="Patient pagination" className="flex flex-wrap items-center justify-between gap-3 border-t border-mf-border px-4 py-3 @lg:px-5">
      <p role="status" className="text-sm text-mf-muted">
        Showing <span className="font-semibold text-mf-text">{number.format(first)}–{number.format(last)}</span> of {number.format(total)}
      </p>
      <div className="flex items-center gap-1.5">
        <button type="button" title="Previous page" aria-label="Previous page" disabled={page === 1} onClick={() => onChange(page - 1)} className={iconButton + ' border border-mf-border'}>
          <ChevronLeft size={17} aria-hidden="true" />
        </button>
        <span className="px-1 text-xs whitespace-nowrap text-mf-muted tabular-nums">Page {number.format(page)} of {number.format(totalPages)}</span>
        <button type="button" title="Next page" aria-label="Next page" disabled={page === totalPages} onClick={() => onChange(page + 1)} className={iconButton + ' border border-mf-border'}>
          <ChevronRight size={17} aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}

function EmptyState({ icon: Icon, title, description, action, onAction }) {
  return (
    <div className="grid justify-items-center px-4 py-12 text-center @lg:py-16">
      <span className="grid size-12 place-items-center rounded-2xl bg-mf-soft text-mf-accent"><Icon size={22} aria-hidden="true" /></span>
      <p className="mt-3 font-semibold">{title}</p>
      <p className="mt-1 max-w-sm text-sm leading-6 text-mf-muted">{description}</p>
      {action && <button type="button" onClick={onAction} className={secondary + ' mt-4'}>{action}</button>}
    </div>
  );
}

function Feedback({ message, error = false, onDismiss }) {
  const Icon = error ? CircleAlert : CheckCircle2;
  return (
    <div className={'flex items-start gap-3 rounded-xl border border-mf-border bg-mf-surface p-3 text-sm shadow-sm transition-colors ' + (error ? 'text-mf-danger' : 'text-mf-accent')}>
      <Icon size={19} className="mt-0.5 shrink-0" aria-hidden="true" />
      <p role={error ? 'alert' : 'status'} className="min-w-0 flex-1 leading-5 font-medium [overflow-wrap:anywhere]">{message}</p>
      {onDismiss && <button type="button" aria-label="Dismiss notification" title="Dismiss notification" onClick={onDismiss} className={iconButton + ' -my-1 -mr-1 size-8'}><X size={16} aria-hidden="true" /></button>}
    </div>
  );
}

function PatientDialog({ action, patient, opener, focusFallback, busy, problem, onClose, onSave, reducedMotion }) {
  const dialogRef = useRef(null);
  const id = useId();
  const isPresent = useIsPresent();
  const [reason, setReason] = useState('');
  const [validation, setValidation] = useState('');
  const { title, submit, busy: busyLabel, icon: Icon } = dialogs[action];
  const form = action === 'add' || action === 'edit';
  const description = action === 'archive'
    ? 'Patient records, appointments and billing history are preserved. Archiving suspends any linked login and prevents new bookings.'
    : action === 'reactivate'
      ? 'This profile returns to the active list and can be booked again. A linked patient must sign in again, and any separate account restriction still applies.'
      : null;

  useEffect(() => {
    if (!isPresent) return;
    const dialog = dialogRef.current;
    const fallback = focusFallback.current;
    dialog.showModal();
    dialog.querySelector('[data-initial-focus]')?.focus();
    return () => {
      dialog.close();
      if (opener?.isConnected && opener.getClientRects().length > 0) opener.focus();
      else if (fallback?.isConnected) fallback.focus();
    };
  }, [focusFallback, isPresent, opener]);

  function submitDialog(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    let payload;
    if (form) {
      const name = String(data.get('name') ?? '').trim();
      const phone = String(data.get('phone') ?? '').trim();
      const enteredAge = data.get('age');
      const age = Number(enteredAge);
      if (!name || !phone || !enteredAge || !Number.isInteger(age) || age < 0) {
        setValidation('Enter a name, phone number and valid age.');
        return;
      }
      if ((!patient || phone !== patient.phone) && !normalizeIndianMobile(phone)) {
        setValidation(INDIAN_MOBILE_HELP);
        return;
      }
      payload = { name, age, gender: data.get('gender') };
      if (!patient || phone !== patient.phone) payload.phone = normalizeIndianMobile(phone);
    } else if (action === 'archive') {
      payload = reason.trim() ? { reason: reason.trim() } : undefined;
    }
    setValidation('');
    onSave(action, patient, payload);
  }

  return (
    <motion.dialog
      ref={dialogRef}
      aria-labelledby={id + '-title'} aria-describedby={description ? id + '-description' : undefined}
      inert={!isPresent}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      initial={reducedMotion ? false : { opacity: 0, scale: 0.98 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.985, pointerEvents: 'none' }}
      transition={{ duration: reducedMotion ? 0 : 0.2, ease: 'easeOut' }}
      className={'fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-2xl border border-mf-border bg-mf-surface text-mf-text shadow-xl backdrop:bg-mf-overlay' +
        (isPresent ? '' : ' pointer-events-none z-[60] block')}
    >
      <div className="flex items-start justify-between gap-4 p-5 pb-0 sm:p-6 sm:pb-0">
        <div>
          <span className={'mb-3 grid size-10 place-items-center rounded-xl ' + (action === 'archive' ? 'bg-mf-warn-soft text-mf-warn' : 'bg-mf-accent-soft text-mf-accent')}>
            <Icon size={20} aria-hidden="true" />
          </span>
          <h3 id={id + '-title'} className="text-xl font-semibold tracking-tight">{title}</h3>
          {!form && <p className="mt-1 text-sm font-semibold [overflow-wrap:anywhere]">{patient.name}</p>}
        </div>
        <button type="button" aria-label="Close dialog" title="Close dialog" onClick={onClose} disabled={busy} className={iconButton}><X size={19} aria-hidden="true" /></button>
      </div>

      <form onSubmit={submitDialog} className="p-5 pt-4 sm:p-6 sm:pt-4">
        {description && <p id={id + '-description'} className="mb-4 text-sm leading-6 text-mf-muted">{description}</p>}
        <fieldset disabled={busy} className="min-w-0">
          {form ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1.5 text-sm font-medium sm:col-span-2">
                Patient name<input data-initial-focus name="name" autoComplete="off" required defaultValue={patient?.name ?? ''} className={control} />
              </label>
              <label className="grid gap-1.5 text-sm font-medium">
                Age<input name="age" type="number" min="0" step="1" required defaultValue={patient?.age ?? ''} className={control} />
              </label>
              <label className="grid gap-1.5 text-sm font-medium">
                Gender
                <select name="gender" required defaultValue={patient?.gender ?? 'Male'} className={control}>
                  {genders.map((gender) => <option key={gender}>{gender}</option>)}
                </select>
              </label>
              <label className="grid gap-1.5 text-sm font-medium sm:col-span-2">
                Phone number<input name="phone" type="tel" autoComplete="off" required defaultValue={patient?.phone ?? ''} onChange={(event) => setValidation(event.target.value && (!patient || event.target.value.trim() !== patient.phone) && !normalizeIndianMobile(event.target.value) ? INDIAN_MOBILE_HELP : '')} className={control} />
              </label>
            </div>
          ) : action === 'archive' && (
            <label className="grid gap-1.5 text-sm font-medium">
              <span>Archive reason <span className="font-normal text-mf-muted">(optional)</span></span>
              <textarea
                value={reason} onChange={(event) => setReason(event.target.value)} rows={3} maxLength={REASON_LIMIT}
                aria-describedby={id + '-counter'} className={control + ' resize-y'}
              />
              <span id={id + '-counter'} className="text-right text-xs text-mf-muted tabular-nums">{reason.length} / {REASON_LIMIT}</span>
            </label>
          )}
        </fieldset>
        <AnimatePresence>
          {(validation || problem) && (
            <motion.div
              key={validation || problem}
              initial={reducedMotion ? false : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? undefined : { opacity: 0 }}
              transition={{ duration: reducedMotion ? 0 : 0.16 }}
              className="mt-4"
            >
              <Feedback error message={validation || problem} />
            </motion.div>
          )}
        </AnimatePresence>
        <div className="mt-5 flex flex-wrap justify-end gap-2 border-t border-mf-border pt-4">
          <button type="button" data-initial-focus={form ? undefined : ''} disabled={busy} onClick={onClose} className={secondary}>Cancel</button>
          <button type="submit" disabled={busy} className={action === 'archive' ? archiveButton : primary}>{busy ? busyLabel : submit}</button>
        </div>
      </form>
    </motion.dialog>
  );
}

function PatientDirectory({ token, logout }) {
  const reducedMotion = useReducedMotion();
  const tabsId = useId();
  const headingRef = useRef(null);
  const listRequest = useRef(null);
  const mutation = useRef(null);
  const [revision, setRevision] = useState(0);
  const [list, setList] = useState({ rows: null, error: '', revision: -1 });
  const [tab, setTab] = useState('active');
  const [search, setSearch] = useState('');
  const [gender, setGender] = useState('');
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [toast, setToast] = useState(null);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    listRequest.current = controller;
    const { signal } = controller;

    async function load() {
      try {
        const rows = await patientRequest(token, '?status=all', { signal });
        if (!Array.isArray(rows)) throw new Error('The patient directory response was incomplete.');
        if (!signal.aborted) setList({ rows, error: '', revision });
      } catch (error) {
        if (signal.aborted) return;
        if (error.status === 401) {
          logout();
          return;
        }
        const message = error instanceof PatientApiError ? error.message : 'Could not load patient records. Please try again.';
        setList((previous) => ({ ...previous, error: message, revision }));
        setToast({ error: true, message });
      }
    }

    load();
    return () => controller.abort();
  }, [logout, revision, token]);

  useEffect(() => () => mutation.current?.abort(), []);
  useEffect(() => {
    if (!toast || toast.error) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const active = useMemo(() => list.rows?.filter((patient) => patient.isArchived !== true), [list.rows]);
  const archived = useMemo(() => list.rows?.filter((patient) => patient.isArchived === true), [list.rows]);
  const counts = active && archived ? { total: list.rows.length, active: active.length, archived: archived.length } : null;
  const tabRows = tab === 'active' ? active : archived;
  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return (tabRows ?? []).filter((patient) => (
      (!gender || patient.gender === gender) &&
      (!query || [patient.name, patient.phone, patient.gender].some((value) => value?.toLocaleLowerCase().includes(query)))
    )).sort((left, right) => (right.createdAt ?? '').localeCompare(left.createdAt ?? ''));
  }, [gender, search, tabRows]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const hasFilters = Boolean(search.trim() || gender);
  const loading = list.revision !== revision;
  const listError = loading ? '' : list.error;

  function refresh() {
    listRequest.current?.abort();
    setRevision((value) => value + 1);
    setToast((value) => value?.error ? null : value);
  }

  function selectTab(value) {
    if (value !== tab) {
      setTab(value);
      setPage(1);
    }
  }

  function resetFilters() {
    setSearch('');
    setGender('');
    setPage(1);
  }

  function openDialog(action, patient) {
    setProblem('');
    setDialog({ action, patient, opener: document.activeElement });
  }

  function closeDialog() {
    if (!mutation.current) setDialog(null);
  }

  async function save(action, patient, body) {
    if (!token || mutation.current) return;
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true);
    setProblem('');
    setToast(null);

    const path = action === 'add' ? ''
      : '/' + patient._id + (action === 'reactivate' ? '/reactivate' : '');
    const method = { add: 'POST', edit: 'PUT', archive: 'DELETE', reactivate: 'PATCH' }[action];
    try {
      const updated = await patientRequest(token, path, { method, body, signal: controller.signal });
      if (controller.signal.aborted) return;
      refresh();
      if (updated?._id) {
        setList((previous) => {
          if (!previous.rows) return previous;
          const exists = previous.rows.some((record) => record._id === updated._id);
          return {
            ...previous,
            rows: exists ? previous.rows.map((record) => record._id === updated._id ? updated : record) : [updated, ...previous.rows],
          };
        });
      }
      if (action === 'add') {
        setTab('active');
        resetFilters();
      }
      setDialog(null);
      setToast({ message: {
        add: 'Patient registered.', edit: 'Patient details updated.',
        archive: 'Patient archived. Their history was preserved.',
        reactivate: 'Patient reactivated.',
      }[action] });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error.status === 401) {
        logout();
        return;
      }
      const count = error.blockerCount;
      setProblem(
        action === 'archive' && error.status === 409 && Number.isInteger(count) && count > 0
          ? 'This patient has ' + number.format(count) + (count === 1 ? ' pending or confirmed appointment. ' : ' pending or confirmed appointments. ') + 'Resolve them in Appointments, then try again.'
          : error instanceof PatientApiError
            ? error.message
            : 'The request could not be confirmed. Close this dialog and refresh before trying again.'
      );
    } finally {
      mutation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby={tabsId + '-heading'}
      className="@container min-w-0"
    >
      <style>{'@keyframes mediflow-patient-shimmer { from { transform: translateX(-100%) } to { transform: translateX(100%) } }'}</style>
      <motion.div
        initial={reducedMotion ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: reducedMotion ? 0 : 0.26, ease: 'easeOut' }}
        className="space-y-5 @xl:space-y-6"
      >
        <header className="flex flex-col items-start justify-between gap-4 @xl:flex-row @xl:items-center">
          <div className="min-w-0">
            <h2 id={tabsId + '-heading'} ref={headingRef} tabIndex={-1} className="text-2xl font-semibold tracking-tight @lg:text-3xl">Patient management</h2>
            <p className="mt-1.5 text-sm leading-6 text-mf-muted">Register patients and manage active and archived records.</p>
          </div>
          <button type="button" onClick={() => openDialog('add')} className={primary + ' max-w-full shrink-0 px-4'}>
            <Plus size={18} aria-hidden="true" /> Add patient
          </button>
        </header>

        <PatientStats counts={counts} loading={loading} reducedMotion={reducedMotion} />

        <section aria-label="Patient directory" className={surface}>
          <div className="border-b border-mf-border px-3 @lg:px-5">
            <StatusTabs id={tabsId} activeTab={tab} counts={counts} onChange={selectTab} reducedMotion={reducedMotion} />
          </div>
          <div
            id={tabsId + '-panel'} role="tabpanel" aria-labelledby={tabsId + '-' + tab}
            aria-busy={loading} tabIndex={0} className={'rounded-b-2xl ' + focus}
          >
            <div className="flex flex-wrap items-center gap-2.5 px-3 py-3 @lg:px-5 @lg:py-4">
              <label className="relative block min-w-0 flex-[1_1_12rem]">
                <span className="sr-only">Search patients</span>
                <Search size={17} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-mf-muted" aria-hidden="true" />
                <input
                  type="search" placeholder="Search by name, phone or gender" value={search}
                  onChange={(event) => { setSearch(event.target.value); setPage(1); }}
                  className={control + ' pl-9'}
                />
              </label>
              <label className="min-w-0 grow @lg:grow-0">
                <span className="sr-only">Filter by gender</span>
                <select className={control} value={gender} onChange={(event) => { setGender(event.target.value); setPage(1); }}>
                  <option value="">All genders</option>
                  {genders.map((value) => <option key={value}>{value}</option>)}
                </select>
              </label>
              {hasFilters && <button type="button" onClick={resetFilters} className={secondary}>Clear filters</button>}
              <button type="button" title="Refresh patients" aria-label="Refresh patients" onClick={refresh} disabled={loading} className={iconButton + ' border border-mf-border'}>
                <RefreshCw size={17} aria-hidden="true" className={loading ? 'motion-safe:animate-spin' : ''} />
              </button>
            </div>

            {listError && list.rows && (
              <p className="mx-3 mb-3 rounded-lg bg-mf-warn-soft px-3 py-2 text-sm text-mf-warn @lg:mx-5">The directory could not refresh. Showing the last loaded records.</p>
            )}

            <motion.div
              key={tab}
              initial={reducedMotion ? false : { opacity: 0.65, y: 3 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: reducedMotion ? 0 : 0.25, ease: 'easeOut' }}
              className="border-t border-mf-border"
            >
              {!list.rows && loading ? (
                <div role="status" className="divide-y divide-mf-border">
                  <span className="sr-only">Loading patient records</span>
                  {Array.from({ length: 5 }, (_, index) => (
                    <div key={index} className="flex items-center gap-3 px-4 py-3.5 @lg:px-5">
                      <Skeleton className="size-9 shrink-0 rounded-full" />
                      <div className="min-w-0 flex-1 space-y-2">
                        <Skeleton className="h-3 w-1/2 max-w-44" />
                        <Skeleton className="h-2.5 w-1/3 max-w-28" />
                      </div>
                      <Skeleton className="hidden h-5 w-20 @sm:block" />
                    </div>
                  ))}
                </div>
              ) : !list.rows && listError ? (
                <EmptyState icon={CircleAlert} title="Patient records are unavailable" description={listError} action="Try again" onAction={refresh} />
              ) : visible.length === 0 ? (
                hasFilters
                  ? <EmptyState icon={SearchX} title="No matching patients" description="Try a different search term or clear the filters." action="Clear filters" onAction={resetFilters} />
                  : tab === 'active'
                    ? <EmptyState icon={Users} title="No active patients" description="Register a patient to start a new record." action="Add patient" onAction={() => openDialog('add')} />
                    : <EmptyState icon={Archive} title="No archived patients" description="Archived records will appear here when a patient is archived." />
              ) : (
                <>
                  <PatientTable patients={visible} onAction={openDialog} />
                  <Pagination page={currentPage} totalPages={totalPages} total={filtered.length} onChange={setPage} />
                </>
              )}
            </motion.div>
          </div>
        </section>
      </motion.div>

      <AnimatePresence>
        {dialog && (
          <PatientDialog
            key={dialog.action + (dialog.patient?._id ?? '')} {...dialog}
            focusFallback={headingRef} busy={busy} problem={problem} onClose={closeDialog}
            onSave={save} reducedMotion={reducedMotion}
          />
        )}
      </AnimatePresence>

      <div className="pointer-events-none fixed inset-x-3 bottom-3 z-50 flex justify-end sm:inset-x-6 sm:bottom-6">
        <AnimatePresence initial={false}>
          {toast && (
            <motion.div
              key={toast.message} initial={reducedMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }} exit={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 5 }}
              transition={{ duration: reducedMotion ? 0 : 0.18, ease: 'easeOut' }}
              className="pointer-events-auto w-full max-w-sm"
            >
              <Feedback {...toast} onDismiss={() => setToast(null)} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}

export default function PatientManagement() {
  const { token, logout } = useAuth();
  return <PatientDirectory key={token} token={token} logout={logout} />;
}
