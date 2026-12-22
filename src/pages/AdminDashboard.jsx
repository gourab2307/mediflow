import MediFlowBrand from '../components/MediFlowBrand.jsx';

import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import ThemeToggle from '../components/ThemeToggle.jsx';
import {
  LayoutDashboard,
  Users,
  UserRound,
  CalendarDays,
  Building2,
  CreditCard,
  Package,
  BarChart3,
  Settings,
  Menu,
  X,
  LogOut,
  ClipboardList,
  ShieldCheck,
} from 'lucide-react';

import { useAuth } from '../context/AuthContext.jsx';
import DashboardOverview from '../components/dashboard/DashboardOverview.jsx';
import AdminTopbarTools from '../components/dashboard/AdminTopbarTools.jsx';
import { useDashboardData } from '../components/dashboard/useDashboardData.js';
import ErrorBoundary from '../components/ErrorBoundary.jsx';

const PatientManagement = lazy(() => import('../components/PatientManagement.jsx'));
const DoctorManagement = lazy(() => import('../components/DoctorManagement.jsx'));
const DepartmentManagement = lazy(() => import('../components/DepartmentManagement.jsx'));
const AppointmentManagement = lazy(() => import('../components/AppointmentManagement.jsx'));
const BillingManagement = lazy(() => import('../components/BillingManagement.jsx'));
const AnalyticsManagement = lazy(() => import('../components/AnalyticsManagement.jsx'));
const InventoryManagement = lazy(() => import('../components/InventoryManagement.jsx'));
const ActivityLogsManagement = lazy(() => import('../components/ActivityLogsManagement.jsx'));
const SettingsManagement = lazy(() => import('../components/SettingsManagement.jsx'));

const desktopQuery = '(min-width: 768px)';
const isDesktop = () => window.matchMedia(desktopQuery).matches;
function subscribeToLayout(callback) {
  const query = window.matchMedia(desktopQuery);
  query.addEventListener('change', callback);
  return () => query.removeEventListener('change', callback);
}

function AdminDashboard() {
  const { user, token, logout } = useAuth();
  const navigate = useNavigate();

  const desktop = useSyncExternalStore(subscribeToLayout, isDesktop, () => false);
  const [desktopExpanded, setDesktopExpanded] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [previousLayout, setPreviousLayout] = useState(desktop);
  if (previousLayout !== desktop) {
    setPreviousLayout(desktop);
    setMobileOpen(false);
  }
  const drawer = useRef(null);
  const menuButton = useRef(null);
  const sidebarOpen = !desktop || desktopExpanded;

  useEffect(() => {
    const node = drawer.current;
    if (!node || !mobileOpen) return;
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
  const [activePage, setActivePage] = useState('Overview');
  const settingsGuard = useRef(null);
  const registerSettingsGuard = useCallback((guard) => {
    settingsGuard.current = guard;
    return () => { if (settingsGuard.current === guard) settingsGuard.current = null; };
  }, []);
  function navigatePage(page) {
    if (page === activePage) return true;
    if (settingsGuard.current?.() && !window.confirm('Discard unsaved settings changes?')) return false;
    setActivePage(page);
    return true;
  }

  const navigation = [
    {
      title: 'OVERVIEW',
      items: [
        { name: 'Overview', icon: LayoutDashboard },
      ],
    },
    {
      title: 'HOSPITAL MANAGEMENT',
      items: [
        { name: 'Patients', icon: Users },
        { name: 'Doctors', icon: UserRound },
        { name: 'Appointments', icon: CalendarDays },
        { name: 'Departments', icon: Building2 },
      ],
    },
    {
      title: 'OPERATIONS',
      items: [
        { name: 'Billing', icon: CreditCard },
        { name: 'Inventory', icon: Package },
        { name: 'Analytics', icon: BarChart3 },
        { name: 'Activity Logs', icon: ClipboardList },
      ],
    },
    {
      title: 'SYSTEM',
      items: [
        { name: 'Settings', icon: Settings },
      ],
    },
  ];

  const handleLogout = useCallback(async () => {
    const result = await logout({ revoke: true });
    if (result.cleared) navigate('/auth', { replace: true, state: { notice: result.confirmed
      ? 'Signed out on all devices.'
      : 'Signed out on this browser. Sign-out on other devices could not be confirmed; those sessions may remain active.' } });
  }, [logout, navigate]);
  const handleSessionExpired = useCallback(async () => {
    const result = await logout();
    if (result.cleared) navigate('/auth', { replace: true,
      state: { notice: 'Your session expired or was revoked. Please sign in again.' } });
  }, [logout, navigate]);
  const dashboard = useDashboardData(token, handleSessionExpired);

  const sidebar = (
    <>

        {/* Logo */}
        <div className="flex h-20 items-center justify-between border-b border-mf-border px-5">
          <div className="flex items-center gap-3"><MediFlowBrand compact={!sidebarOpen} className="text-xl" />
          </div>

          {sidebarOpen && (
            <button
              onClick={() => desktop ? setDesktopExpanded(false) : setMobileOpen(false)}
              className="rounded-lg p-2 text-mf-muted hover:bg-mf-soft"
              aria-label={desktop ? "Collapse sidebar" : "Close navigation"}
            >
              <X size={18} />
            </button>
          )}
        </div>

        {/* Expand button */}
        {!sidebarOpen && (
          <button
            onClick={() => setDesktopExpanded(true)}
            className="mx-auto mt-4 rounded-lg p-2 text-mf-muted hover:bg-mf-soft"
            aria-label="Expand sidebar"
          >
            <Menu size={21} />
          </button>
        )}

        {/* Navigation */}
        <nav aria-label="Admin navigation" className="flex-1 space-y-5 overflow-y-auto px-3 py-5">
          {navigation.map((group) => (
            <div key={group.title}>
              {sidebarOpen && (
                <p className="mb-3 px-3 text-[10px] font-bold tracking-[0.06em] text-mf-muted">
                  {group.title}
                </p>
              )}

              <div className="space-y-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activePage === item.name;

                  return (
                    <button
                      key={item.name}
                      onClick={() => {
                        if (navigatePage(item.name)) setMobileOpen(false);
                      }}
                      title={!sidebarOpen ? item.name : undefined}
                      aria-label={item.name}
                      aria-current={active ? 'page' : undefined}
                      className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                        active
                          ? 'bg-mf-accent-soft text-mf-accent'
                          : 'text-mf-muted hover:bg-mf-soft'
                      }`}
                    >
                      <Icon size={20} className="shrink-0" />
                      {sidebarOpen && <span>{item.name}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Admin profile */}
        <footer className="border-t border-mf-border p-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-mf-accent-soft font-bold text-mf-accent">
              {user?.name?.charAt(0)?.toUpperCase() || 'A'}
            </div>

            {sidebarOpen && (
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">
                  {user?.name || 'Administrator'}
                </p>
                <p className="text-xs text-mf-secondary">
                  Administrator
                </p>
              </div>
            )}

            {sidebarOpen && (
              <button
                onClick={handleLogout}
                title="Logout"
                className="rounded-lg p-2 text-mf-muted hover:bg-mf-danger-soft hover:text-mf-danger"
              >
                <LogOut size={18} />
              </button>
            )}
          </div>
        </footer>
    </>
  );

  return (
    <div className="dashboard-ui theme-colors min-h-screen bg-mf-page text-mf-text">
      {desktop ? (
        <aside className={'fixed inset-y-0 left-0 z-40 flex flex-col border-r border-mf-border bg-mf-surface motion-safe:transition-[width] duration-200 ' + (desktopExpanded ? 'w-64' : 'w-20')}>
          {sidebar}
        </aside>
      ) : (
        <dialog ref={drawer} id="admin-mobile-navigation" aria-label="Admin navigation"
          onCancel={(event) => { event.preventDefault(); setMobileOpen(false); }}
          onClick={(event) => { if (event.target === event.currentTarget) setMobileOpen(false); }}
          className="fixed inset-0 m-0 size-full max-h-none max-w-none border-0 bg-transparent p-0 text-mf-text backdrop:bg-mf-overlay">
          <div className="flex h-full w-64 max-w-[85vw] flex-col border-r border-mf-border bg-mf-surface">
            {sidebar}
          </div>
        </dialog>
      )}

      {/* Main area */}
      <div
        className={`@container min-h-screen min-w-0 motion-safe:transition-[margin] duration-200 ${
          desktopExpanded ? 'md:ml-64' : 'md:ml-20'
        }`}
      >

        {/* Topbar */}
        <header className="sticky top-0 z-30 flex h-20 items-center justify-between gap-2 border-b border-mf-border bg-mf-surface px-3 sm:px-6 lg:px-8">

          <div className="flex min-w-0 items-center gap-2 @lg:gap-4">
            {desktop && !desktopExpanded && (
              <button onClick={() => setDesktopExpanded(true)} className="rounded-lg p-2 hover:bg-mf-soft" aria-label="Open sidebar">
                <Menu size={21} />
              </button>
            )}
            {!desktop && (
              <button ref={menuButton} onClick={() => setMobileOpen(true)} className="rounded-lg p-2 hover:bg-mf-soft"
                aria-label="Open navigation" aria-haspopup="dialog" aria-expanded={mobileOpen} aria-controls="admin-mobile-navigation">
                <Menu size={21} />
              </button>
            )}

            <div className="min-w-0">
              <h1 className="text-base font-bold [overflow-wrap:anywhere] @lg:text-xl">
                {activePage}
              </h1>
              <p className="hidden text-xs text-mf-muted sm:block">
                MediFlow / {activePage}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 @lg:gap-3">
            <AdminTopbarTools dashboard={dashboard} onNavigate={navigatePage} />
            <ThemeToggle />

            <div className="hidden items-center gap-2 rounded-lg border border-mf-border px-2.5 py-1.5 @3xl:flex">
              <ShieldCheck size={18} className="text-mf-accent" />
              <span className="text-xs font-semibold text-mf-text">
                  <span className="block max-w-32 truncate">{user?.name || 'Admin'}</span>
              </span>
            </div>
          </div>
        </header>

        {/* Dashboard content */}
        <main className="mx-auto max-w-[1600px] min-w-0 space-y-6 px-4 py-5 @lg:space-y-8 @lg:p-6 @3xl:p-8">
          <ErrorBoundary key={activePage} onNavigate={() => navigatePage('Overview')}>
          {activePage === 'Overview' ? (
            <DashboardOverview user={user} onNavigate={navigatePage} dashboard={dashboard} />
          ) : activePage === 'Patients' ? (
  <Suspense fallback={<p role="status" className="rounded-2xl border border-mf-border bg-mf-surface p-5 text-sm text-mf-muted">Loading patients…</p>}>
    <PatientManagement />
  </Suspense>
) : activePage === 'Doctors' ? (
  <Suspense fallback={<p role="status" className="rounded-2xl border border-mf-border bg-mf-surface p-5 text-sm text-mf-muted">Loading doctors…</p>}>
    <DoctorManagement />
  </Suspense>
) : activePage === 'Departments' ? (
  <Suspense fallback={<p role="status" className="rounded-2xl border border-mf-border bg-mf-surface p-5 text-sm text-mf-muted">Loading departments…</p>}>
    <DepartmentManagement />
  </Suspense>
) : activePage === 'Appointments' ? (
  <Suspense fallback={<p role="status" className="rounded-2xl border border-mf-border bg-mf-surface p-5 text-sm text-mf-muted">Loading appointments…</p>}>
    <AppointmentManagement />
  </Suspense>
) : activePage === 'Billing' ? (
  <Suspense fallback={<p role="status" className="rounded-2xl border border-mf-border bg-mf-surface p-5 text-sm text-mf-muted">Loading billing…</p>}>
    <BillingManagement />
  </Suspense>
) : activePage === 'Inventory' ? (
  <Suspense fallback={<p role="status" className="rounded-2xl border border-mf-border bg-mf-surface p-5 text-sm text-mf-muted">Loading inventory…</p>}>
    <InventoryManagement />
  </Suspense>
) : activePage === 'Analytics' ? (
  <Suspense fallback={<p role="status" className="rounded-2xl border border-mf-border bg-mf-surface p-5 text-sm text-mf-muted">Loading analytics…</p>}>
    <AnalyticsManagement />
  </Suspense>
) : activePage === 'Activity Logs' ? (
  <Suspense fallback={<p role="status" className="rounded-2xl border border-mf-border bg-mf-surface p-5 text-sm text-mf-muted">Loading activity logs…</p>}>
    <ActivityLogsManagement />
  </Suspense>
) : activePage === 'Settings' ? (
  <Suspense fallback={<p role="status" className="rounded-2xl border border-mf-border bg-mf-surface p-5 text-sm text-mf-muted">Loading settings…</p>}>
    <SettingsManagement registerGuard={registerSettingsGuard} />
  </Suspense>
) : null}

          </ErrorBoundary>

        </main>
      </div>
    </div>
  );
}

export default AdminDashboard;
