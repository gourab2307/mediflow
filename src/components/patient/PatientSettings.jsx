import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Eye, EyeOff, LockKeyhole, Moon, RefreshCw, RotateCcw, Save, Sun, UserRound } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useTheme } from '../../context/ThemeContext.jsx';
import { patientIdentityUpdate, patientProfileRead, patientProfileSave, profileDirty,
  profileForm, profileMatches, profilePayload, profileValidation } from './patientSettingsApi.js';
import { selectPatientTheme } from './patientSettingsApi.js';
import { blankPatientPassword, passwordChangeGate, changePatientPasswordAndLogout,
  patientPasswordValidation } from './patientSettingsApi.js';

const panel = 'min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-5 shadow-sm sm:p-6';
const input = 'mt-1 w-full min-w-0 rounded-xl border border-mf-border bg-mf-surface px-3 py-2.5 text-sm text-mf-text focus-visible:outline-2 focus-visible:outline-mf-accent';
const button = 'inline-flex items-center justify-center gap-2 rounded-xl border border-mf-border px-4 py-2.5 text-sm font-semibold hover:bg-mf-soft disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-mf-accent';

function PasswordField({ label, value, visible, onChange, onToggle, autoComplete, disabled }) {
  return <label className="min-w-0 text-xs font-semibold text-mf-muted">{label}<span className="relative block min-w-0"><input
    className={input + ' pr-12'} type={visible ? 'text' : 'password'} value={value} onChange={onChange}
    autoComplete={autoComplete} required disabled={disabled} />
    <button type="button" onClick={onToggle} disabled={disabled} aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
      aria-pressed={visible} className="absolute right-1 top-2 grid size-9 place-items-center rounded-lg text-mf-muted hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent">
      {visible ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}</button></span></label>;
}

export default function PatientSettings({ token, registerUnsavedGuard, onLogout }) {
  const { updateUser } = useAuth();
  const { theme, setTheme } = useTheme();
  const [tab, setTab] = useState('profile');
  const [profile, setProfile] = useState(null);
  const [draft, setDraft] = useState(null);
  const [revision, setRevision] = useState(0);
  const [load, setLoad] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState(blankPatientPassword);
  const [visible, setVisible] = useState({});
  const [passwordError, setPasswordError] = useState('');
  const [uncertainPassword, setUncertainPassword] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordGate] = useState(passwordChangeGate);
  const passwordController = useRef(null);
  const lock = useRef(false);
  const saveController = useRef(null);
  const dirty = profileDirty(draft, profile);
  const dirtyPassword = Object.values(password).some(Boolean);
  const issue = draft ? profileValidation(draft, profile) : '';
  const passwordIssue = dirtyPassword ? patientPasswordValidation(password) : '';
  useEffect(() => registerUnsavedGuard(() => dirty || dirtyPassword || lock.current || passwordGate.busy),
    [registerUnsavedGuard, dirty, dirtyPassword, passwordGate]);
  useEffect(() => () => saveController.current?.abort(), []);
  useEffect(() => () => passwordController.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    patientProfileRead(token, controller.signal).then((data) => {
      if (controller.signal.aborted) return;
      setProfile(data); setDraft(profileForm(data)); setLoad({ revision, error: null });
      updateUser(patientIdentityUpdate(data));
    }).catch((cause) => {
      if (controller.signal.aborted) return;
      if (cause.status === 401) { onLogout(); return; }
      setLoad({ revision, error: cause.message });
    });
    return () => controller.abort();
  }, [token, revision, onLogout, updateUser]);
  const refresh = () => {
    if (lock.current || passwordGate.busy || (dirty || dirtyPassword) && !window.confirm('Discard unsaved settings changes and reload the profile?')) return;
    setProfile(null); setDraft(null); setError(''); setSuccess(''); setUncertain(false); setConflict(false);
    setPassword(blankPatientPassword()); setPasswordError('');
    setRevision((value) => value + 1);
  };
  const reset = () => { if (profile && !lock.current) { setDraft(profileForm(profile)); setError(''); setSuccess(''); } };
  const applySaved = (data, message) => {
    setProfile(data); setDraft(profileForm(data)); updateUser(patientIdentityUpdate(data));
    setUncertain(false); setConflict(false); setError(''); setSuccess(message);
  };
  const verifyOutcome = async (payload, controller) => {
    try {
      const current = await patientProfileRead(token, controller.signal);
      if (controller.signal.aborted) return;
      if (profileMatches(current, payload)) applySaved(current, 'Profile saved and verified. Your dashboard name is up to date.');
      else { setProfile(current); updateUser(patientIdentityUpdate(current)); setUncertain(false);
        setError('Your edits were not found on the server. Review them before trying Save again.'); }
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause.status === 401) { onLogout(); return; }
      setUncertain(true);
      setError('The update outcome could not be verified. Verify the saved profile before retrying.');
    }
  };
  const save = async (event) => {
    event.preventDefault();
    if (lock.current || passwordGate.busy || !dirty || issue || uncertain || conflict) return;
    const payload = profilePayload(draft, profile);
    lock.current = true; setBusy(true); setError(''); setSuccess('');
    const controller = new AbortController(); saveController.current = controller;
    try {
      const saved = await patientProfileSave(token, draft, controller.signal, profile);
      if (!controller.signal.aborted) applySaved(saved, 'Profile saved. Your dashboard name is up to date.');
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause.status === 401) { onLogout(); return; }
      if (cause.uncertain) await verifyOutcome(payload, controller);
      else if (cause.status === 409) { setConflict(true); setError(cause.message); }
      else setError(cause.message);
    } finally { if (saveController.current === controller) saveController.current = null;
      lock.current = false; setBusy(false); }
  };
  const verify = async () => {
    if (lock.current || !draft) return;
    let payload;
    try { payload = profilePayload(draft, profile); } catch { return; }
    lock.current = true; setBusy(true); setError('');
    const controller = new AbortController(); saveController.current = controller;
    try { await verifyOutcome(payload, controller); }
    finally { if (saveController.current === controller) saveController.current = null;
      lock.current = false; setBusy(false); }
  };
  const change = (field, value) => { setDraft((current) => ({ ...current, [field]: value })); setError(''); setSuccess(''); };
  const changePassword = async (event) => {
    event.preventDefault();
    if (passwordGate.busy || lock.current || uncertainPassword) return;
    if (dirty) { setPasswordError('Save or discard profile changes before changing your password.'); return; }
    const problem = patientPasswordValidation(password);
    if (problem) { setPasswordError(problem); return; }
    if (!window.confirm('Change your password and sign out all sessions? You will need to sign in again.')) return;
    setPasswordBusy(true); setPasswordError('');
    const controller = new AbortController(); passwordController.current = controller;
    try {
      await passwordGate.run(() => changePatientPasswordAndLogout(token, password, controller.signal,
        () => { setPassword(blankPatientPassword()); onLogout(); }));
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause.status === 401) { setPassword(blankPatientPassword()); onLogout(); return; }
      if (cause.uncertain || cause.status === 409) {
        setPassword(blankPatientPassword()); setVisible({}); setUncertainPassword(true);
        setPasswordError('The password change outcome cannot be safely retried. Sign out and verify which password works.');
      } else setPasswordError(cause.message);
    } finally { if (passwordController.current === controller) passwordController.current = null;
      setPasswordBusy(false); }
  };
  return <section aria-label="Patient settings" className="min-w-0 space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">Patient account</p>
      <h2 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">Settings</h2><p className="mt-2 text-sm text-mf-muted">Manage your profile and how MediFlow looks on this device.</p></div>
      <button type="button" onClick={refresh} disabled={busy || passwordBusy} className={button}><RefreshCw size={16} aria-hidden="true" />Refresh profile</button></header>
    <div role="tablist" aria-label="Settings sections" className="flex flex-wrap gap-2 border-b border-mf-border pb-2">{[
      ['profile', UserRound, 'Profile'], ['security', LockKeyhole, 'Security'], ['appearance', Sun, 'Appearance'],
    ].map(([value, Icon, label]) => <button key={value} type="button" role="tab" id={`patient-settings-${value}-tab`}
      aria-controls={`patient-settings-${value}-panel`} aria-selected={tab === value} onClick={() => setTab(value)}
      className={'inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-mf-accent ' + (tab === value ? 'bg-mf-accent-soft text-mf-accent' : 'text-mf-muted hover:bg-mf-soft')}><Icon size={17} aria-hidden="true" />{label}</button>)}</div>
    {tab === 'profile' && <div role="tabpanel" id="patient-settings-profile-panel" aria-labelledby="patient-settings-profile-tab">
      {load?.revision !== revision ? <div role="status" aria-label="Loading patient profile" className={panel + ' space-y-4'}>{[0, 1, 2, 3].map((item) => <div key={item} className="h-11 rounded-xl bg-mf-skeleton motion-safe:animate-pulse" />)}</div>
        : load.error ? <div role="alert" className={panel}><p className="font-bold">Profile unavailable</p><p className="mt-1 text-sm text-mf-muted">{load.error}</p><button type="button" onClick={refresh} className="mt-3 text-sm font-semibold text-mf-accent underline">Retry</button></div>
          : profile && draft && <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]"><form onSubmit={save} className={panel + ' space-y-4'}>
            <div className="flex items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mf-accent-soft text-mf-accent"><UserRound size={20} aria-hidden="true" /></span><div><h3 className="font-bold">Personal profile</h3><p className="mt-1 text-sm text-mf-muted">Update the details you can manage yourself.</p></div></div>
            <div className="grid gap-4 sm:grid-cols-2"><label className="min-w-0 text-xs font-semibold text-mf-muted">Full name<input value={draft.name} maxLength={120} autoComplete="name" required disabled={busy} onChange={(event) => change('name', event.target.value)} className={input} /></label>
              <label className="min-w-0 text-xs font-semibold text-mf-muted">Phone<input value={draft.phone} maxLength={13} type="tel" inputMode="tel" autoComplete="tel" required disabled={busy} onChange={(event) => change('phone', event.target.value)} className={input} /><span className="mt-1 block font-normal">10 digits, starting 6–9; +91 accepted.</span></label>
              <label className="min-w-0 text-xs font-semibold text-mf-muted">Age<input value={draft.age} type="number" min="0" max="150" step="1" required disabled={busy} onChange={(event) => change('age', event.target.value)} className={input} /></label>
              <label className="min-w-0 text-xs font-semibold text-mf-muted">Gender<select value={draft.gender} disabled={busy} onChange={(event) => change('gender', event.target.value)} className={input}><option>Male</option><option>Female</option><option>Other</option></select></label></div>
            {dirty && <p className="text-xs font-semibold text-mf-warn">Unsaved profile changes</p>}
            {dirty && issue && <p role="alert" className="text-sm text-mf-danger">{issue}</p>}
            {error && <p role="alert" className="rounded-xl bg-mf-danger-soft p-3 text-sm text-mf-danger">{error}</p>}
            {success && <p role="status" className="flex items-center gap-2 text-sm text-mf-success"><CheckCircle2 size={16} aria-hidden="true" />{success}</p>}
            <div className="flex flex-wrap gap-2"><button type="submit" disabled={busy || !dirty || Boolean(issue) || uncertain || conflict} className={button + ' border-mf-accent bg-mf-accent text-white hover:opacity-90'}><Save size={16} aria-hidden="true" />{busy ? 'Saving…' : 'Save profile'}</button>
              <button type="button" onClick={reset} disabled={busy || !dirty} className={button}><RotateCcw size={16} aria-hidden="true" />Reset edits</button>
              {uncertain && <button type="button" onClick={verify} disabled={busy} className={button}>Verify saved profile</button>}
              {conflict && <button type="button" onClick={refresh} disabled={busy} className={button}>Reload saved profile</button>}</div>
          </form><section aria-label="Read-only account details" className={panel}><h3 className="font-bold">Account details</h3><p className="mt-1 text-sm text-mf-muted">Your email is managed by the hospital.</p>
            <dl className="mt-4 rounded-xl border border-mf-border bg-mf-soft px-4 py-3"><dt className="text-xs font-semibold text-mf-muted">Email</dt><dd className="mt-1 break-all text-sm font-medium">{profile.email}</dd></dl></section></div>}
    </div>}
    {tab === 'security' && <div role="tabpanel" id="patient-settings-security-panel" aria-labelledby="patient-settings-security-tab" className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
      <form onSubmit={changePassword} className={panel + ' space-y-4'}><div className="flex items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mf-accent-soft text-mf-accent"><LockKeyhole size={20} aria-hidden="true" /></span><div><h3 className="font-bold">Account security</h3><p className="mt-1 text-sm text-mf-muted">Changing your password signs out every session.</p></div></div>
        {[['currentPassword', 'Current password', 'current-password'], ['newPassword', 'New password', 'new-password'], ['confirmPassword', 'Confirm new password', 'new-password']].map(([key, label, autoComplete]) =>
          <PasswordField key={key} label={label} autoComplete={autoComplete} value={password[key]} visible={Boolean(visible[key])} disabled={passwordBusy || uncertainPassword}
            onToggle={() => setVisible((current) => ({ ...current, [key]: !current[key] }))}
            onChange={(event) => { setPassword((current) => ({ ...current, [key]: event.target.value })); setPasswordError(''); }} />)}
        <p className="text-xs text-mf-muted">Choose a different password with at least 8 characters and at most 72 UTF-8 bytes.</p>
        {dirtyPassword && passwordIssue && <p role="alert" className="text-sm text-mf-danger">{passwordIssue}</p>}
        {passwordError && <p role="alert" className="rounded-xl bg-mf-danger-soft p-3 text-sm text-mf-danger">{passwordError}</p>}
        <div className="flex flex-wrap gap-2"><button type="submit" disabled={passwordBusy || uncertainPassword || dirty || !dirtyPassword || Boolean(passwordIssue)} className={button + ' border-mf-accent bg-mf-accent text-white hover:opacity-90'}>{passwordBusy ? 'Changing…' : 'Change password'}</button>
          <button type="button" onClick={() => { setPassword(blankPatientPassword()); setVisible({}); setPasswordError(''); }} disabled={passwordBusy || !dirtyPassword} className={button}>Clear fields</button>
          {uncertainPassword && <button type="button" onClick={onLogout} className={button}>Sign out to verify password</button>}</div>
      </form><aside className={panel}><h3 className="font-bold">After a password change</h3><p className="mt-2 text-sm text-mf-muted">You will be signed out here and on other devices. Sign in with the new password after a confirmed change. If the outcome is uncertain, sign in again to check which password is active before making another change.</p></aside>
    </div>}
    {tab === 'appearance' && <section role="tabpanel" id="patient-settings-appearance-panel" aria-labelledby="patient-settings-appearance-tab" className={panel + ' space-y-4'}><div className="flex items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mf-accent-soft text-mf-accent"><Sun size={20} aria-hidden="true" /></span><div><h3 className="font-bold">Appearance</h3><p className="mt-1 text-sm text-mf-muted">Choose how MediFlow looks on this device.</p></div></div>
      <div className="grid gap-3 sm:grid-cols-2">{[['light', Sun, 'Light theme'], ['dark', Moon, 'Dark theme']].map(([value, Icon, label]) => <button key={value} type="button" onClick={() => selectPatientTheme(value, setTheme)} aria-pressed={theme === value}
        className={'flex min-h-16 items-center gap-3 rounded-xl border p-3 text-left text-sm font-semibold motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-mf-accent ' + (theme === value ? 'border-mf-accent bg-mf-accent-soft text-mf-accent' : 'border-mf-border bg-mf-surface hover:bg-mf-soft')}><Icon size={20} aria-hidden="true" />{label}{theme === value && <CheckCircle2 size={16} aria-hidden="true" className="ml-auto" />}</button>)}</div>
      <p className="text-xs text-mf-muted">This preference is saved in your browser and also controls the dashboard theme toggle.</p></section>}
  </section>;
}
