import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Building2, CheckCircle2, Eye, EyeOff, LockKeyhole, Moon, RefreshCw, Settings2, Sun, UserRound } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useTheme } from '../context/ThemeContext.jsx';
import { Button, Field, InlineError, Loading } from './billing/BillingUi.jsx';
import { inputClass, panelClass } from './billing/billingApi.js';
import { hospitalError, passwordError, profileError, settingsRequest } from './settings/settingsApi.js';

const emptyPassword = { currentPassword: '', newPassword: '', confirmPassword: '' };
const profileFields = ['name', 'email'];
const hospitalFields = ['name', 'address', 'phone', 'email'];
const trimFields = (value, keys) => Object.fromEntries(keys.map((key) => [key, value[key].trim()]));
const changed = (draft, saved, keys) => saved && keys.some((key) => draft[key] !== saved[key]);

function PasswordInput({ label, value, onChange, visible, onToggle, autoComplete }) {
  return <Field label={label}><span className="relative block min-w-0">
    <input className={inputClass + ' pr-12'} type={visible ? 'text' : 'password'} value={value} onChange={onChange}
      autoComplete={autoComplete} required minLength={label === 'Current password' ? undefined : 8} />
    <button type="button" onClick={onToggle} aria-label={(visible ? 'Hide ' : 'Show ') + label.toLowerCase()}
      aria-pressed={visible} className="absolute right-1 top-1 grid size-8 place-items-center rounded-lg text-mf-muted hover:bg-mf-soft hover:text-mf-text">
      {visible ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
    </button>
  </span></Field>;
}

function SettingsWorkspace({ token, registerGuard }) {
  const { logout, updateUser } = useAuth();
  const { theme, setTheme } = useTheme();
  const navigate = useNavigate();
  const [profile, setProfile] = useState(null);
  const [hospital, setHospital] = useState(null);
  const [profileForm, setProfileForm] = useState(null);
  const [hospitalForm, setHospitalForm] = useState(null);
  const [passwordForm, setPasswordForm] = useState(emptyPassword);
  const [visible, setVisible] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState({});
  const [success, setSuccess] = useState({});
  const [busy, setBusy] = useState({});
  const busyRef = useRef(new Set());
  const [revision, setRevision] = useState(0);
  const dirty = Boolean(changed(profileForm, profile, profileFields) || changed(hospitalForm, hospital, hospitalFields) ||
    Object.values(passwordForm).some(Boolean));

  useEffect(() => registerGuard(() => dirty), [registerGuard, dirty]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    Promise.all(['profile', 'hospital'].map((resource) => settingsRequest(token, resource, { signal: controller.signal })))
      .then(([nextProfile, nextHospital]) => {
        if (controller.signal.aborted) return;
        setProfile(nextProfile.data);
        setHospital(nextHospital.data);
        setProfileForm(trimFields(nextProfile.data, profileFields));
        setHospitalForm(trimFields(nextHospital.data, hospitalFields));
        setLoading(false);
      }, (failure) => {
        if (controller.signal.aborted) return;
        if (failure.status === 401) logout();
        setError(failure.message);
        setLoading(false);
      });
    return () => controller.abort();
  }, [token, revision, logout]);

  function refresh() {
    if (dirty && !window.confirm('Discard unsaved settings changes and reload?')) return;
    setPasswordForm(emptyPassword);
    setFormError({});
    setSuccess({});
    setRevision((value) => value + 1);
  }
  function update(kind, key, value) {
    (kind === 'profile' ? setProfileForm : setHospitalForm)((current) => ({ ...current, [key]: value }));
    setFormError((current) => ({ ...current, [kind]: '' }));
    setSuccess((current) => ({ ...current, [kind]: '' }));
  }
  async function save(kind, event) {
    event.preventDefault();
    if (busyRef.current.has(kind)) return;
    const draft = kind === 'profile' ? profileForm : hospitalForm;
    const keys = kind === 'profile' ? profileFields : hospitalFields;
    const body = trimFields(draft, keys);
    const problem = kind === 'profile' ? profileError(body) : hospitalError(body);
    if (problem) { setFormError((current) => ({ ...current, [kind]: problem })); return; }
    if (!changed(body, kind === 'profile' ? profile : hospital, keys)) return;
    busyRef.current.add(kind); setBusy((current) => ({ ...current, [kind]: true }));
    try {
      const result = await settingsRequest(token, kind, { method: 'PUT', body });
      if (kind === 'profile') {
        setProfile(result.data); setProfileForm(trimFields(result.data, keys)); updateUser(result.data);
      } else { setHospital(result.data); setHospitalForm(trimFields(result.data, keys)); }
      setSuccess((current) => ({ ...current, [kind]: kind === 'profile' ? 'Profile saved.' : 'Hospital information saved.' }));
      setFormError((current) => ({ ...current, [kind]: '' }));
    } catch (failure) {
      if (failure.status === 401) logout();
      setFormError((current) => ({ ...current, [kind]: failure.message }));
    } finally { busyRef.current.delete(kind); setBusy((current) => ({ ...current, [kind]: false })); }
  }
  async function changePassword(event) {
    event.preventDefault();
    if (busyRef.current.has('password')) return;
    const problem = passwordError(passwordForm);
    if (problem) { setFormError((current) => ({ ...current, password: problem })); return; }
    busyRef.current.add('password'); setBusy((current) => ({ ...current, password: true }));
    try {
      await settingsRequest(token, 'password', { method: 'POST', body: {
        currentPassword: passwordForm.currentPassword, newPassword: passwordForm.newPassword } });
      setPasswordForm(emptyPassword);
      logout();
      navigate('/auth', { replace: true, state: { notice: 'Password changed. Sign in again.' } });
    } catch (failure) {
      if (failure.status === 401) logout();
      setFormError((current) => ({ ...current, password: failure.message }));
    } finally { busyRef.current.delete('password'); setBusy((current) => ({ ...current, password: false })); }
  }

  return <section aria-label="Settings" className="@container min-w-0 space-y-5">
    <header className="flex min-w-0 flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 items-start gap-3"><span className="mt-0.5 grid size-10 shrink-0 place-items-center rounded-xl bg-mf-accent-soft text-mf-accent"><Settings2 size={21} aria-hidden="true" /></span>
        <div className="min-w-0"><h1 className="text-xl font-bold tracking-tight @lg:text-2xl">Settings</h1>
          <p className="mt-1 text-sm leading-6 text-mf-muted">Manage your administrator account, hospital details and display preference.</p></div></div>
      <Button onClick={refresh} disabled={loading || Object.values(busy).some(Boolean)}><RefreshCw size={16} aria-hidden="true" />Refresh</Button>
    </header>
    {error && <InlineError onRetry={refresh}>{error}</InlineError>}
    {loading ? <div className={panelClass + ' p-5'}><Loading label="Loading settings" lines={7} /></div> : profile && hospital ?
      <div className="grid min-w-0 items-start gap-5 @3xl:grid-cols-2">
        <form onSubmit={(event) => save('profile', event)} className={panelClass + ' min-w-0 space-y-4 p-4 @lg:p-6'}>
          <div className="flex items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mf-accent-soft text-mf-accent"><UserRound size={19} aria-hidden="true" /></span>
            <div><h2 className="font-semibold">Profile</h2><p className="mt-1 text-sm text-mf-muted">The name and email used for your administrator account.</p></div></div>
          <Field label="Full name"><input className={inputClass} value={profileForm.name} maxLength={120} required autoComplete="name" onChange={(event) => update('profile', 'name', event.target.value)} /></Field>
          <Field label="Email address"><input className={inputClass} type="email" value={profileForm.email} maxLength={254} required autoComplete="email" onChange={(event) => update('profile', 'email', event.target.value)} /></Field>
          <p className="text-xs text-mf-muted">Role: Administrator</p>
          {formError.profile && <p role="alert" className="text-sm text-mf-danger">{formError.profile}</p>}
          {success.profile && <p role="status" className="flex items-center gap-2 text-sm text-mf-success"><CheckCircle2 size={16} aria-hidden="true" />{success.profile}</p>}
          <Button type="submit" variant="primary" disabled={busy.profile || !changed(profileForm, profile, profileFields)}>{busy.profile ? 'Saving…' : 'Save profile'}</Button>
        </form>

        <form onSubmit={changePassword} className={panelClass + ' min-w-0 space-y-4 p-4 @lg:p-6'}>
          <div className="flex items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mf-violet-soft text-mf-violet"><LockKeyhole size={19} aria-hidden="true" /></span>
            <div><h2 className="font-semibold">Security</h2><p className="mt-1 text-sm text-mf-muted">Changing your password signs out every active session.</p></div></div>
          {[['currentPassword', 'Current password', 'current-password'], ['newPassword', 'New password', 'new-password'], ['confirmPassword', 'Confirm new password', 'new-password']].map(([key, label, autoComplete]) =>
            <PasswordInput key={key} label={label} autoComplete={autoComplete} value={passwordForm[key]}
              onChange={(event) => { setPasswordForm((current) => ({ ...current, [key]: event.target.value })); setFormError((current) => ({ ...current, password: '' })); }}
              visible={Boolean(visible[key])} onToggle={() => setVisible((current) => ({ ...current, [key]: !current[key] }))} />)}
          <p className="text-xs text-mf-muted">Use 8 to 72 UTF-8 bytes. Your current password is required.</p>
          {formError.password && <p role="alert" className="text-sm text-mf-danger">{formError.password}</p>}
          <Button type="submit" variant="primary" disabled={busy.password || !Object.values(passwordForm).some(Boolean)}>{busy.password ? 'Changing…' : 'Change password'}</Button>
        </form>

        <form onSubmit={(event) => save('hospital', event)} className={panelClass + ' min-w-0 space-y-4 p-4 @lg:p-6'}>
          <div className="flex items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mf-info-soft text-mf-info"><Building2 size={19} aria-hidden="true" /></span>
            <div><h2 className="font-semibold">Hospital Information</h2><p className="mt-1 text-sm text-mf-muted">The saved contact details for your hospital.</p></div></div>
          <Field label="Hospital name"><input className={inputClass} value={hospitalForm.name} maxLength={160} required onChange={(event) => update('hospital', 'name', event.target.value)} /></Field>
          <Field label="Address"><textarea className={inputClass + ' min-h-24 resize-y'} value={hospitalForm.address} maxLength={500} onChange={(event) => update('hospital', 'address', event.target.value)} /></Field>
          <div className="grid min-w-0 gap-4 @lg:grid-cols-2">
            <Field label="Phone"><input className={inputClass} type="tel" value={hospitalForm.phone} maxLength={40} autoComplete="tel" onChange={(event) => update('hospital', 'phone', event.target.value)} /></Field>
            <Field label="Hospital email"><input className={inputClass} type="email" value={hospitalForm.email} maxLength={254} autoComplete="email" onChange={(event) => update('hospital', 'email', event.target.value)} /></Field>
          </div>
          {formError.hospital && <p role="alert" className="text-sm text-mf-danger">{formError.hospital}</p>}
          {success.hospital && <p role="status" className="flex items-center gap-2 text-sm text-mf-success"><CheckCircle2 size={16} aria-hidden="true" />{success.hospital}</p>}
          <Button type="submit" variant="primary" disabled={busy.hospital || !changed(hospitalForm, hospital, hospitalFields)}>{busy.hospital ? 'Saving…' : 'Save hospital information'}</Button>
        </form>

        <section aria-labelledby="appearance-title" className={panelClass + ' min-w-0 space-y-4 p-4 @lg:p-6'}>
          <div className="flex items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mf-warn-soft text-mf-warn"><Sun size={19} aria-hidden="true" /></span>
            <div><h2 id="appearance-title" className="font-semibold">Appearance</h2><p className="mt-1 text-sm text-mf-muted">Choose how MediFlow looks on this device.</p></div></div>
          <div className="grid gap-3 @lg:grid-cols-2">
            {[['light', Sun, 'Light theme'], ['dark', Moon, 'Dark theme']].map(([value, Icon, label]) =>
              <button key={value} type="button" onClick={() => setTheme(value)} aria-pressed={theme === value}
                className={'flex min-h-16 items-center gap-3 rounded-xl border p-3 text-left text-sm font-semibold focus-visible:outline-2 focus-visible:outline-mf-accent ' +
                  (theme === value ? 'border-mf-accent bg-mf-accent-soft text-mf-accent' : 'border-mf-border bg-mf-surface hover:bg-mf-soft')}>
                <Icon size={20} aria-hidden="true" />{label}{theme === value && <CheckCircle2 size={16} aria-hidden="true" className="ml-auto" />}
              </button>)}
          </div>
          <p className="text-xs leading-5 text-mf-muted">This preference is saved in your browser.</p>
        </section>
      </div> : null}
  </section>;
}

export default function SettingsManagement({ registerGuard }) {
  const { token, user } = useAuth();
  return <SettingsWorkspace key={token + ':' + (user?.id ?? user?._id ?? '')} token={token} registerGuard={registerGuard} />;
}
