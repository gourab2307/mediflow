import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Eye, EyeOff, LockKeyhole, Moon, RefreshCw, Stethoscope, Sun, UserRound } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useTheme } from '../../context/ThemeContext.jsx';
import { Button, Field, InlineError, Loading } from '../billing/BillingUi.jsx';
import { inputClass } from '../billing/billingApi.js';
import { blankPassword, doctorPasswordChange, doctorProfileRead, doctorProfileSave, passwordValidation,
  profileForm, profilePayload, profileValidation } from './doctorSettingsApi.js';

const panel = 'min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-4 shadow-sm sm:p-6';
const money = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(value);

function PasswordField({ label, value, visible, onChange, onToggle, autoComplete, disabled }) {
  return <Field label={label}><span className="relative block min-w-0"><input className={inputClass + ' pr-12'}
    type={visible ? 'text' : 'password'} value={value} onChange={onChange} autoComplete={autoComplete} required disabled={disabled} />
    <button type="button" onClick={onToggle} disabled={disabled} aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
      aria-pressed={visible} className="absolute right-1 top-1 grid size-8 place-items-center rounded-lg text-mf-muted hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent">
      {visible ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}</button></span></Field>;
}
function Readonly({ label, value }) {
  return <div className="min-w-0 min-h-16 rounded-xl border border-mf-border bg-mf-soft px-3 py-2.5"><dt className="text-xs font-semibold text-mf-muted">{label}</dt>
    <dd className="mt-1 text-sm font-medium [overflow-wrap:anywhere]">{value ?? 'Not assigned'}</dd></div>;
}

export default function DoctorSettings({ token, registerUnsavedGuard, onLogout }) {
  const { updateUser } = useAuth();
  const { theme, setTheme } = useTheme();
  const [profile, setProfile] = useState(null);
  const [draft, setDraft] = useState(null);
  const [password, setPassword] = useState(blankPassword);
  const [visible, setVisible] = useState({});
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [profileError, setProfileError] = useState('');
  const [profileSuccess, setProfileSuccess] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [uncertainPassword, setUncertainPassword] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const profileLock = useRef(false);
  const passwordLock = useRef(false);
  const activeRequests = useRef(new Set());
  const dirtyProfile = Boolean(draft && profile && JSON.stringify(profilePayloadSafe(draft)) !== JSON.stringify(profileForm(profile)));
  const dirtyPassword = Object.values(password).some(Boolean);
  const profileIssue = draft ? profileValidation(draft, profile ? profileForm(profile) : undefined) : '';
  const passwordIssue = dirtyPassword ? passwordValidation(password) : '';

  useEffect(() => registerUnsavedGuard(() => dirtyProfile || dirtyPassword || profileLock.current || passwordLock.current),
    [registerUnsavedGuard, dirtyProfile, dirtyPassword]);
  useEffect(() => {
    const requests = activeRequests.current;
    return () => { for (const controller of requests) controller.abort(); };
  }, []);
  useEffect(() => {
    const requests = activeRequests.current;
    const controller = new AbortController(); requests.add(controller);
    doctorProfileRead(token, controller.signal).then((data) => {
      if (controller.signal.aborted) return;
      setProfile(data); setDraft(profileForm(data)); setLoadError(''); setLoading(false);
      requests.delete(controller);
    }).catch((cause) => {
      requests.delete(controller);
      if (controller.signal.aborted) return;
      if (cause.status === 401) { onLogout(); return; }
      setLoadError(cause.message); setLoading(false);
    });
    return () => { controller.abort(); requests.delete(controller); };
  }, [token, revision, onLogout]);

  const refresh = () => {
    if (profileLock.current || passwordLock.current || dirtyProfile && !window.confirm('Discard unsaved profile edits and reload?')) return;
    setLoading(true); setLoadError(''); setProfileError(''); setProfileSuccess('');
    setRevision((value) => value + 1);
  };
  const saveProfile = async (event) => {
    event.preventDefault();
    if (profileLock.current || !dirtyProfile || profileIssue) return;
    profileLock.current = true; setProfileBusy(true); setProfileError(''); setProfileSuccess('');
    const controller = new AbortController(); activeRequests.current.add(controller);
    try {
      const data = await doctorProfileSave(token, draft, controller.signal, profileForm(profile));
      if (controller.signal.aborted) return;
      setProfile(data); setDraft(profileForm(data));
      updateUser({ name: data.account.name, email: data.account.email });
      setProfileSuccess('Profile saved. Your doctor name is updated throughout the dashboard.');
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause.status === 401) { onLogout(); return; }
      setProfileError(cause.message);
    } finally {
      activeRequests.current.delete(controller); profileLock.current = false; setProfileBusy(false);
    }
  };
  const changePassword = async (event) => {
    event.preventDefault();
    if (passwordLock.current || uncertainPassword) return;
    if (dirtyProfile) { setPasswordError('Save or discard profile changes before changing your password.'); return; }
    const problem = passwordValidation(password);
    if (problem) { setPasswordError(problem); return; }
    if (!window.confirm('Change your password and sign out all sessions? You will need to sign in again.')) return;
    passwordLock.current = true; setPasswordBusy(true); setPasswordError('');
    const controller = new AbortController(); activeRequests.current.add(controller);
    try {
      await doctorPasswordChange(token, password, controller.signal);
      if (controller.signal.aborted) return;
      setPassword(blankPassword());
      onLogout();
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause.status === 401) { setPassword(blankPassword()); onLogout(); return; }
      if (cause.uncertain || cause.status >= 500) {
        setPassword(blankPassword()); setUncertainPassword(true);
        setPasswordError('The outcome could not be confirmed. For safety, sign out and check which password works before making another change.');
      } else setPasswordError(cause.message);
    } finally {
      activeRequests.current.delete(controller); passwordLock.current = false; setPasswordBusy(false);
    }
  };

  return <section aria-label="Doctor settings" className="min-w-0 space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">Doctor account</p>
      <h2 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">Settings</h2>
      <p className="mt-2 text-sm text-mf-muted">Manage your profile, account security and display preference.</p></div>
      <Button onClick={refresh} disabled={loading || profileBusy || passwordBusy}><RefreshCw size={16} aria-hidden="true" />Refresh profile</Button></header>
    {loading && <div className={panel}><Loading label="Loading doctor settings" lines={6} /></div>}
    {!loading && loadError && <InlineError onRetry={refresh}>{loadError}</InlineError>}
    {!loading && profile && draft && <div className="grid min-w-0 items-start gap-5 xl:grid-cols-2">
      <form onSubmit={saveProfile} className={panel + ' space-y-4'}>
        <div className="flex items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mf-accent-soft text-mf-accent"><UserRound size={20} aria-hidden="true" /></span>
          <div><h3 className="font-bold">Professional profile</h3><p className="mt-1 text-sm text-mf-muted">Your name, phone and bio can be updated here.</p></div></div>
        <Field label="Doctor name"><input className={inputClass} value={draft.name} maxLength={120} required autoComplete="name" disabled={profileBusy}
          onChange={(event) => { setDraft((current) => ({ ...current, name: event.target.value })); setProfileError(''); setProfileSuccess(''); }} /></Field>
        <Field label="Phone"><input className={inputClass} type="tel" value={draft.phone} maxLength={13} required autoComplete="tel" disabled={profileBusy}
          onChange={(event) => { setDraft((current) => ({ ...current, phone: event.target.value })); setProfileError(''); setProfileSuccess(''); }} /></Field>
        <Field label="Bio"><textarea className={inputClass + ' min-h-28 resize-y'} value={draft.bio} maxLength={2000} disabled={profileBusy}
          onChange={(event) => { setDraft((current) => ({ ...current, bio: event.target.value })); setProfileError(''); setProfileSuccess(''); }} /></Field>
        {dirtyProfile && <p className="text-xs font-semibold text-mf-warn">Unsaved profile changes</p>}
        {profileIssue && dirtyProfile && <p className="text-sm text-mf-danger" role="alert">{profileIssue}</p>}
        {profileError && <InlineError>{profileError}</InlineError>}
        {profileSuccess && <p className="flex items-center gap-2 text-sm text-mf-success" role="status"><CheckCircle2 size={16} aria-hidden="true" />{profileSuccess}</p>}
        <Button type="submit" variant="primary" disabled={profileBusy || !dirtyProfile || Boolean(profileIssue)}>{profileBusy ? 'Saving…' : 'Save profile'}</Button>
      </form>
      <section className={panel + ' space-y-4'} aria-labelledby="doctor-professional-details"><div className="flex items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mf-info-soft text-mf-info"><Stethoscope size={20} aria-hidden="true" /></span>
        <div><h3 id="doctor-professional-details" className="font-bold">Account and practice details</h3><p className="mt-1 text-sm text-mf-muted">Managed by hospital administration.</p></div></div>
        <dl className="grid gap-3 sm:grid-cols-2"><Readonly label="Email" value={profile.account.email} /><Readonly label="Role" value="Doctor" />
          <Readonly label="Department" value={profile.doctor.department?.name} /><Readonly label="Specialization" value={profile.doctor.specialization} />
          <Readonly label="Qualification" value={profile.doctor.qualification} /><Readonly label="Experience" value={`${profile.doctor.experience} years`} />
          <Readonly label="Consultation fee" value={money(profile.doctor.consultationFee)} /><Readonly label="Account access" value="Active" /></dl>
        <p className="text-xs text-mf-muted">Account access is active for this authenticated profile. Availability for new bookings is managed in Availability.</p>
      </section>
      <form onSubmit={changePassword} className={panel + ' space-y-4'}>
        <div className="flex items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mf-violet-soft text-mf-violet"><LockKeyhole size={20} aria-hidden="true" /></span>
          <div><h3 className="font-bold">Account security</h3><p className="mt-1 text-sm text-mf-muted">Changing your password signs out every session.</p></div></div>
        {[['currentPassword', 'Current password', 'current-password'], ['newPassword', 'New password', 'new-password'], ['confirmPassword', 'Confirm new password', 'new-password']].map(([key, label, autoComplete]) =>
          <PasswordField key={key} label={label} autoComplete={autoComplete} value={password[key]} visible={Boolean(visible[key])} disabled={passwordBusy || uncertainPassword}
            onToggle={() => setVisible((current) => ({ ...current, [key]: !current[key] }))}
            onChange={(event) => { setPassword((current) => ({ ...current, [key]: event.target.value })); setPasswordError(''); }} />)}
        <p className="text-xs text-mf-muted">Use at least 8 characters and at most 72 UTF-8 bytes. Choose a password different from your current one.</p>
        {passwordIssue && dirtyPassword && <p className="text-sm text-mf-danger" role="alert">{passwordIssue}</p>}
        {passwordError && <InlineError>{passwordError}</InlineError>}
        {uncertainPassword && <Button onClick={() => { if (!dirtyProfile || window.confirm('Discard unsaved profile changes and sign out?')) onLogout(); }}>Sign out to verify password</Button>}
        <Button type="submit" variant="primary" disabled={passwordBusy || uncertainPassword || dirtyProfile || !dirtyPassword || Boolean(passwordIssue)}>{passwordBusy ? 'Changing…' : 'Change password'}</Button>
      </form>
      <section className={panel + ' space-y-4'} aria-labelledby="doctor-appearance"><div className="flex items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mf-warn-soft text-mf-warn"><Sun size={20} aria-hidden="true" /></span>
        <div><h3 id="doctor-appearance" className="font-bold">Appearance</h3><p className="mt-1 text-sm text-mf-muted">Choose how MediFlow looks on this device.</p></div></div>
        <div className="grid gap-3 sm:grid-cols-2">{[['light', Sun, 'Light theme'], ['dark', Moon, 'Dark theme']].map(([value, Icon, label]) =>
          <button key={value} type="button" onClick={() => setTheme(value)} aria-pressed={theme === value}
            className={'flex min-h-16 items-center gap-3 rounded-xl border p-3 text-left text-sm font-semibold motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-mf-accent ' +
              (theme === value ? 'border-mf-accent bg-mf-accent-soft text-mf-accent' : 'border-mf-border bg-mf-surface hover:bg-mf-soft')}>
            <Icon size={20} aria-hidden="true" />{label}{theme === value && <CheckCircle2 size={16} aria-hidden="true" className="ml-auto" />}</button>)}</div>
        <p className="text-xs text-mf-muted">This preference is saved in your browser.</p>
      </section>
    </div>}
  </section>;
}

function profilePayloadSafe(form) {
  try { return profilePayload(form); } catch { return form; }
}
