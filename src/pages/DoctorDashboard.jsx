import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import { Menu, PanelLeftOpen, Stethoscope } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import ThemeToggle from '../components/ThemeToggle.jsx';
import DoctorSidebar from '../components/doctor/DoctorSidebar.jsx';
import ErrorBoundary from '../components/ErrorBoundary.jsx';

const DoctorModulePlaceholder = lazy(() => import('../components/doctor/DoctorModulePlaceholder.jsx'));
const DoctorOverview = lazy(() => import('../components/doctor/DoctorOverview.jsx'));
const DoctorAppointments = lazy(() => import('../components/doctor/DoctorAppointments.jsx'));
const DoctorPatients = lazy(() => import('../components/doctor/DoctorPatients.jsx'));
const DoctorConsultations = lazy(() => import('../components/doctor/DoctorConsultations.jsx'));
const DoctorAvailability = lazy(() => import('../components/doctor/DoctorAvailability.jsx'));
const DoctorSettings = lazy(() => import('../components/doctor/DoctorSettings.jsx'));
const desktopQuery = '(min-width: 768px)';
function subscribeDesktop(callback) {
  const media = window.matchMedia(desktopQuery);
  media.addEventListener('change', callback);
  return () => media.removeEventListener('change', callback);
}
const isDesktop = () => window.matchMedia(desktopQuery).matches;

export default function DoctorDashboard() {
  const { user, token, logout } = useAuth();
  const navigate = useNavigate();
  const desktop = useSyncExternalStore(subscribeDesktop, isDesktop, () => false);
  const [expanded, setExpanded] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [previousDesktop, setPreviousDesktop] = useState(desktop);
  if (previousDesktop !== desktop) {
    setPreviousDesktop(desktop);
    setMobileOpen(false);
  }
  const [activePage, setActivePage] = useState('Overview');
  const [consultationAppointmentId, setConsultationAppointmentId] = useState(null);
  const drawer = useRef(null);
  const menuButton = useRef(null);
  const unsavedGuard = useRef(null);
  // Future clinical forms register a predicate that returns true while edits are unsaved.
  const registerUnsavedGuard = useCallback((guard) => {
    unsavedGuard.current = guard;
    return () => { if (unsavedGuard.current === guard) unsavedGuard.current = null; };
  }, []);
  const allowLeave = useCallback(() => !unsavedGuard.current?.() || window.confirm('Discard unsaved changes?'), []);
  const selectPage = useCallback((page, appointmentId = null) => {
    if ((page !== activePage || page === 'Consultations' && appointmentId && appointmentId !== consultationAppointmentId) && !allowLeave()) return false;
    if (page === 'Consultations' && appointmentId) setConsultationAppointmentId(appointmentId);
    setActivePage(page);
    setMobileOpen(false);
    return true;
  }, [activePage, consultationAppointmentId, allowLeave]);
  const handleLogout = useCallback(async () => {
    if (!allowLeave()) return;
    const result = await logout({ revoke: true });
    if (result.cleared) navigate('/auth', { replace: true, state: { notice: result.confirmed
      ? 'Signed out on all devices.'
      : 'Signed out on this browser. Sign-out on other devices could not be confirmed; those sessions may remain active.' } });
  }, [allowLeave, logout, navigate]);
  const handleSessionExpired = useCallback(async () => {
    const result = await logout();
    if (result.cleared) navigate('/auth', { replace: true,
      state: { notice: 'Your session expired or was revoked. Please sign in again.' } });
  }, [logout, navigate]);

  useEffect(() => {
    const node = drawer.current;
    if (!node || !mobileOpen || desktop) return;
    const trigger = menuButton.current;
    node.showModal();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      node.close();
      document.body.style.overflow = previousOverflow;
      if (trigger?.isConnected) trigger.focus();
    };
  }, [desktop, mobileOpen]);
  useEffect(() => {
    const beforeUnload = (event) => { if (unsavedGuard.current?.()) event.preventDefault(); };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, []);

  const sidebar = <DoctorSidebar user={user} activePage={activePage} expanded={!desktop || expanded} desktop={desktop}
    onSelect={selectPage} onExpand={() => setExpanded(true)}
    onCollapse={() => desktop ? setExpanded(false) : setMobileOpen(false)} onLogout={handleLogout} />;
  return <div className="dashboard-ui theme-colors min-h-screen bg-mf-page text-mf-text">
    {desktop ? <aside className={'fixed inset-y-0 left-0 z-40 flex flex-col border-r border-mf-border bg-mf-surface motion-safe:transition-[width] motion-safe:duration-200 ' + (expanded ? 'w-64' : 'w-20')}>{sidebar}</aside>
      : <dialog ref={drawer} id="doctor-mobile-navigation" aria-label="Doctor navigation"
        onCancel={(event) => { event.preventDefault(); setMobileOpen(false); }}
        onClick={(event) => { if (event.target === event.currentTarget) setMobileOpen(false); }}
        className="fixed inset-0 m-0 size-full max-h-none max-w-none border-0 bg-transparent p-0 text-mf-text backdrop:bg-mf-overlay">
        <div className="flex h-full w-64 max-w-[85vw] flex-col border-r border-mf-border bg-mf-surface">{sidebar}</div>
      </dialog>}
    <div className={'@container min-h-screen min-w-0 motion-safe:transition-[margin] motion-safe:duration-200 ' + (expanded ? 'md:ml-64' : 'md:ml-20')}>
      <header className="sticky top-0 z-30 flex h-20 items-center justify-between gap-3 border-b border-mf-border bg-mf-surface px-4 sm:px-6 lg:px-8">
        <div className="flex min-w-0 items-center gap-3">
          {!desktop && <button ref={menuButton} type="button" onClick={() => setMobileOpen(true)} aria-label="Open navigation"
            aria-haspopup="dialog" aria-expanded={mobileOpen} aria-controls="doctor-mobile-navigation"
            className="rounded-xl p-2 hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><Menu size={21} aria-hidden="true" /></button>}
          {desktop && !expanded && <button type="button" onClick={() => setExpanded(true)} aria-label="Expand sidebar"
            className="rounded-xl p-2 hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><PanelLeftOpen size={21} aria-hidden="true" /></button>}
          <div className="min-w-0"><h1 className="truncate text-base font-bold sm:text-xl">{activePage}</h1><p className="hidden text-xs text-mf-muted sm:block">Doctor workspace / {activePage}</p></div>
        </div>
        <div className="flex shrink-0 items-center gap-2"><ThemeToggle /><span className="hidden items-center gap-2 rounded-xl bg-mf-accent-soft px-3 py-2 text-xs font-semibold text-mf-accent sm:flex"><Stethoscope size={17} aria-hidden="true" /><span className="max-w-36 truncate">{user?.name || 'Doctor'}</span></span></div>
      </header>
      <main className="mx-auto max-w-[1500px] min-w-0 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        {activePage !== 'Overview' && activePage !== 'Appointments' && activePage !== 'My Patients' && activePage !== 'Consultations' && activePage !== 'Availability' && activePage !== 'Settings' && <div className="mb-6"><p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">MediFlow clinical workspace</p>
          <h2 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">{activePage}</h2>
          <p className="mt-2 text-sm text-mf-muted">This module is being prepared.</p></div>}
        <ErrorBoundary key={activePage + ':' + (consultationAppointmentId ?? '')} onNavigate={() => selectPage('Overview')}>
        <Suspense fallback={<p role="status" className="rounded-2xl border border-mf-border bg-mf-surface p-6 text-sm text-mf-muted">Loading {activePage.toLowerCase()}…</p>}>
          {activePage === 'Overview' ? <DoctorOverview token={token} user={user} onNavigate={selectPage} onLogout={handleSessionExpired} />
            : activePage === 'Appointments' ? <DoctorAppointments token={token} onNavigate={selectPage} onLogout={handleSessionExpired} />
            : activePage === 'My Patients' ? <DoctorPatients token={token} onLogout={handleSessionExpired} />
            : activePage === 'Consultations' ? <DoctorConsultations key={consultationAppointmentId ?? 'directory'} token={token} initialAppointmentId={consultationAppointmentId} registerUnsavedGuard={registerUnsavedGuard} onLogout={handleSessionExpired} />
            : activePage === 'Availability' ? <DoctorAvailability token={token} registerUnsavedGuard={registerUnsavedGuard} onLogout={handleSessionExpired} />
            : activePage === 'Settings' ? <DoctorSettings token={token} registerUnsavedGuard={registerUnsavedGuard} onLogout={handleSessionExpired} />
            : <DoctorModulePlaceholder page={activePage} registerUnsavedGuard={registerUnsavedGuard} />}
        </Suspense>
        </ErrorBoundary>
      </main>
    </div>
  </div>;
}
