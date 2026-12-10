
import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import ThemeToggle from '../components/ThemeToggle.jsx';
import PatientManagement from '../components/PatientManagement.jsx';
import DoctorManagement from '../components/DoctorManagement.jsx';
import DepartmentManagement from '../components/DepartmentManagement.jsx';
import AppointmentManagement from '../components/AppointmentManagement.jsx';
import {
  Activity,
  LayoutDashboard,
  Users,
  UserRound,
  CalendarDays,
  Building2,
  CreditCard,
  Package,
  BarChart3,
  Settings,
  Bell,
  Search,
  Menu,
  X,
  LogOut,
  ArrowUpRight,
  Plus,
  Clock,
  ChevronRight,
  ClipboardList,
  ShieldCheck,
} from 'lucide-react';

import { useAuth } from '../context/AuthContext.jsx';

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
  const { user, logout } = useAuth();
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
    if (page === activePage) return;
    if (settingsGuard.current?.() && !window.confirm('Discard unsaved settings changes?')) return;
    setActivePage(page);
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

  const stats = [
    {
      label: 'Total Patients',
      value: '—',
      change: 'Live data coming soon',
      icon: Users,
      color: 'teal',
    },
    {
      label: "Today's Appointments",
      value: '—',
      change: 'Appointment module coming soon',
      icon: CalendarDays,
      color: 'blue',
    },
    {
      label: 'Total Doctors',
      value: '—',
      change: 'Doctor management coming soon',
      icon: UserRound,
      color: 'purple',
    },
    {
      label: 'Hospital Revenue',
      value: '—',
      change: 'Billing module coming soon',
      icon: CreditCard,
      color: 'orange',
    },
  ];

  function handleLogout() {
    logout();
    navigate('/auth');
  }

  const sidebar = (
    <>

        {/* Logo */}
        <div className="flex h-20 items-center justify-between border-b border-mf-border px-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-mf-accent text-mf-on-accent">
              <Activity size={23} />
            </div>

            {sidebarOpen && (
              <span className="text-xl font-bold tracking-tight">
                Medi<span className="text-mf-accent">Flow</span>
              </span>
            )}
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
        <nav aria-label="Admin navigation" className="flex-1 space-y-7 overflow-y-auto px-3 py-7">
          {navigation.map((group) => (
            <div key={group.title}>
              {sidebarOpen && (
                <p className="mb-3 px-3 text-[10px] font-bold tracking-[0.15em] text-mf-muted">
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
                        navigatePage(item.name);
                        setMobileOpen(false);
                      }}
                      title={!sidebarOpen ? item.name : undefined}
                      aria-label={item.name}
                      aria-current={active ? 'page' : undefined}
                      className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium transition ${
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
    <div className="theme-colors min-h-screen bg-mf-page text-mf-text">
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
            <button className="hidden items-center gap-2 rounded-xl border border-mf-border px-4 py-2.5 text-sm text-mf-muted hover:bg-mf-soft @xl:flex">
              <Search size={17} />
              Search
              <span className="rounded bg-mf-soft px-1.5 py-0.5 text-xs">
                ⌘ K
              </span>
            </button>

            <ThemeToggle />

            <button
              className="relative grid size-11 shrink-0 place-items-center rounded-xl border border-mf-border text-mf-muted hover:bg-mf-soft hover:text-mf-text"
              aria-label="Notifications"
            >
              <Bell size={19} />
              <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-mf-danger" />
            </button>

            <div className="hidden items-center gap-2 rounded-xl bg-mf-accent-soft px-3 py-2 @3xl:flex">
              <ShieldCheck size={18} className="text-mf-accent" />
              <span className="text-xs font-semibold text-mf-accent">
                  <span className="block max-w-32 truncate">{user?.name || 'Admin'}</span>
              </span>
            </div>
          </div>
        </header>

        {/* Dashboard content */}
        <main className="mx-auto max-w-[1600px] min-w-0 space-y-6 px-4 py-5 @lg:space-y-8 @lg:p-6 @3xl:p-8">

          {activePage === 'Overview' ? (
            <>
              {/* Welcome section */}
              <section className="flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
                <div>
                  <p className="mb-2 text-sm font-semibold text-mf-accent">
                    HOSPITAL OVERVIEW
                  </p>

                  <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
                    Welcome back, {user?.name?.split(' ')[0] || 'Admin'}!
                  </h2>

                  <p className="mt-2 text-sm text-mf-muted">
                    Here's what's happening across your hospital today.
                  </p>
                </div>

                <button
                  onClick={() => navigatePage('Patients')}
                  className="flex items-center justify-center gap-2 rounded-xl bg-mf-accent px-5 py-3 text-sm font-semibold text-mf-on-accent shadow-lg shadow-teal-900/10 transition hover:bg-mf-accent-hover"
                >
                  <Plus size={19} />
                  Register patient
                </button>
              </section>

              {/* KPI Cards */}
              <section className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
                {stats.map((stat) => {
                  const Icon = stat.icon;

                  const iconColors = {
                    teal: 'bg-mf-accent-soft text-mf-accent',
                    blue: 'bg-mf-info-soft text-mf-info',
                    purple: 'bg-mf-violet-soft text-mf-violet',
                    orange: 'bg-mf-warn-soft text-mf-warn',
                  };

                  return (
                    <div
                      key={stat.label}
                      className="rounded-2xl border border-mf-border bg-mf-surface p-5 shadow-sm transition hover:-translate-y-1 hover:shadow-md"
                    >
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-medium text-mf-secondary">
                          {stat.label}
                        </p>

                        <div className={`rounded-xl p-3 ${iconColors[stat.color]}`}>
                          <Icon size={21} />
                        </div>
                      </div>

                      <h3 className="mt-5 text-3xl font-bold tracking-tight">
                        {stat.value}
                      </h3>

                      <p className="mt-2 text-xs text-mf-muted">
                        {stat.change}
                      </p>
                    </div>
                  );
                })}
              </section>

              {/* Activity and Quick Actions */}
              <section className="grid gap-6 xl:grid-cols-3">

                {/* Recent activity */}
                <div className="rounded-2xl border border-mf-border bg-mf-surface p-6 shadow-sm xl:col-span-2">
                  <div className="mb-6 flex items-center justify-between">
                    <div>
                      <h3 className="font-bold">Recent Activity</h3>
                      <p className="mt-1 text-xs text-mf-muted">
                        Latest hospital operations
                      </p>
                    </div>

                    <Clock size={19} className="text-mf-muted" />
                  </div>

                  <div className="flex min-h-48 flex-col items-center justify-center rounded-xl border border-dashed border-mf-border p-6 text-center">
                    <div className="mb-3 rounded-full bg-mf-accent-soft p-4">
                      <Activity size={25} className="text-mf-accent" />
                    </div>

                    <p className="font-semibold">Activity feed coming soon</p>

                    <p className="mt-2 max-w-sm text-sm text-mf-muted">
                      Patient registrations, appointments and hospital activities will appear here.
                    </p>
                  </div>
                </div>

                {/* Quick actions */}
                <div className="rounded-2xl border border-mf-border bg-mf-surface p-6 shadow-sm">
                  <h3 className="font-bold">Quick Actions</h3>

                  <p className="mt-1 text-xs text-mf-muted">
                    Frequently used operations
                  </p>

                  <div className="mt-6 space-y-3">
                    {[
                      { name: 'Register Patient', icon: Users, target: 'Patients' },
                      { name: 'Manage Doctors', icon: UserRound, target: 'Doctors' },
                      { name: 'View Appointments', icon: CalendarDays, target: 'Appointments' },
                      { name: 'Hospital Reports', icon: BarChart3, target: 'Analytics' },
                    ].map((action) => {
                      const Icon = action.icon;

                      return (
                        <button
                          key={action.name}
                          onClick={() => navigatePage(action.target)}
                          className="flex w-full items-center justify-between rounded-xl border border-mf-border p-3 text-left transition hover:border-mf-accent hover:bg-mf-soft"
                        >
                          <span className="flex items-center gap-3 text-sm font-medium">
                            <Icon size={19} className="text-mf-accent" />
                            {action.name}
                          </span>

                          <ChevronRight size={17} className="text-mf-muted" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>

              {/* Bottom section */}
              <section className="rounded-2xl border border-mf-border bg-mf-soft p-6 text-mf-text sm:p-8">
                <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-center">
                  <div>
                    <div className="mb-3 flex items-center gap-2 text-mf-accent">
                      <ShieldCheck size={19} />
                      <span className="text-xs font-semibold tracking-wider">
                        MEDIFLOW ADMINISTRATION
                      </span>
                    </div>

                    <h3 className="text-xl font-bold">
                      Your hospital, one connected platform.
                    </h3>

                    <p className="mt-2 text-sm text-mf-muted">
                      Manage patients, doctors and operations from one place.
                    </p>
                  </div>

                  <button
                    onClick={() => navigatePage('Patients')}
                    className="flex items-center justify-center gap-2 rounded-xl bg-mf-accent px-5 py-3 text-sm font-semibold text-mf-on-accent transition hover:bg-mf-accent-hover"
                  >
                    Manage patients
                    <ArrowUpRight size={18} />
                  </button>
                </div>
              </section>
                        </>
          ) : activePage === 'Patients' ? (
  <PatientManagement />
) : activePage === 'Doctors' ? (
  <DoctorManagement />
) : activePage === 'Departments' ? (
  <DepartmentManagement />
) : activePage === 'Appointments' ? (
  <AppointmentManagement />  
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
) : (  

            <section className="flex min-h-[400px] flex-col items-center justify-center rounded-2xl border border-dashed border-mf-border bg-mf-surface p-8 text-center">
              <div className="mb-4 rounded-2xl bg-mf-accent-soft p-4">
                <ClipboardList size={30} className="text-mf-accent" />
              </div>

              <h2 className="text-xl font-bold">{activePage}</h2>

              <p className="mt-2 max-w-md text-sm text-mf-muted">
                This module is part of the MediFlow roadmap. We'll build its functionality next.
              </p>

              <button
                onClick={() => navigatePage('Overview')}
                className="mt-6 flex items-center gap-2 text-sm font-semibold text-mf-accent"
              >
                Back to Overview
                <ArrowUpRight size={17} />
              </button>
            </section>
          )}

        </main>
      </div>
    </div>
  );
}

export default AdminDashboard;
