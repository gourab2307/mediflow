
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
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

function AdminDashboard() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [activePage, setActivePage] = useState('Overview');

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

  return (
    <div className="min-h-screen bg-[#F0F7F7] text-[#102A43] dark:bg-[#0B1220] dark:text-slate-100">

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex flex-col border-r border-[#DCE8E8] bg-white transition-all duration-300 dark:border-slate-800 dark:bg-[#111C30] ${
          sidebarOpen ? 'w-64' : 'w-20'
        }`}
      >

        {/* Logo */}
        <div className="flex h-20 items-center justify-between border-b border-[#E5EEEE] px-5 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0F766E] text-white">
              <Activity size={23} />
            </div>

            {sidebarOpen && (
              <span className="text-xl font-bold tracking-tight">
                Medi<span className="text-[#0F766E] dark:text-[#20CDBB]">Flow</span>
              </span>
            )}
          </div>

          {sidebarOpen && (
            <button
              onClick={() => setSidebarOpen(false)}
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Collapse sidebar"
            >
              <X size={18} />
            </button>
          )}
        </div>

        {/* Expand button */}
        {!sidebarOpen && (
          <button
            onClick={() => setSidebarOpen(true)}
            className="mx-auto mt-4 rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Expand sidebar"
          >
            <Menu size={21} />
          </button>
        )}

        {/* Navigation */}
        <nav className="flex-1 space-y-7 overflow-y-auto px-3 py-7">
          {navigation.map((group) => (
            <div key={group.title}>
              {sidebarOpen && (
                <p className="mb-3 px-3 text-[10px] font-bold tracking-[0.15em] text-slate-400">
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
                      onClick={() => setActivePage(item.name)}
                      title={!sidebarOpen ? item.name : undefined}
                      className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium transition ${
                        active
                          ? 'bg-[#E7F5F2] text-[#0F766E] dark:bg-[#163B3B] dark:text-[#8FE3D5]'
                          : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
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
        <div className="border-t border-[#E5EEEE] p-4 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#D9F2ED] font-bold text-[#0F766E] dark:bg-[#164744] dark:text-[#8FE3D5]">
              {user?.name?.charAt(0)?.toUpperCase() || 'A'}
            </div>

            {sidebarOpen && (
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">
                  {user?.name || 'Administrator'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Administrator
                </p>
              </div>
            )}

            {sidebarOpen && (
              <button
                onClick={handleLogout}
                title="Logout"
                className="rounded-lg p-2 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950"
              >
                <LogOut size={18} />
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Main area */}
      <div
        className={`min-h-screen transition-all duration-300 ${
          sidebarOpen ? 'ml-64' : 'ml-20'
        }`}
      >

        {/* Topbar */}
        <header className="sticky top-0 z-30 flex h-20 items-center justify-between border-b border-[#DCE8E8] bg-white/90 px-5 backdrop-blur-xl dark:border-slate-800 dark:bg-[#111C30]/90 sm:px-8">

          <div className="flex items-center gap-4">
            {!sidebarOpen && (
              <button
                onClick={() => setSidebarOpen(true)}
                className="rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Open sidebar"
              >
                <Menu size={21} />
              </button>
            )}

            <div>
              <h1 className="text-lg font-bold sm:text-xl">
                {activePage}
              </h1>
              <p className="hidden text-xs text-slate-500 dark:text-slate-400 sm:block">
                MediFlow / {activePage}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button className="hidden items-center gap-2 rounded-xl border border-[#DCE8E8] px-4 py-2.5 text-sm text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800 sm:flex">
              <Search size={17} />
              Search
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs dark:bg-slate-800">
                ⌘ K
              </span>
            </button>

            <button
              className="relative rounded-xl border border-[#DCE8E8] p-3 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
              aria-label="Notifications"
            >
              <Bell size={19} />
              <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-red-500" />
            </button>

            <div className="hidden items-center gap-2 rounded-xl bg-[#E7F5F2] px-3 py-2 dark:bg-[#163B3B] sm:flex">
              <ShieldCheck size={18} className="text-[#0F766E] dark:text-[#8FE3D5]" />
              <span className="text-xs font-semibold text-[#0F766E] dark:text-[#8FE3D5]">
                Admin
              </span>
            </div>
          </div>
        </header>

        {/* Dashboard content */}
        <main className="mx-auto max-w-[1600px] space-y-8 p-5 sm:p-8">

          {activePage === 'Overview' ? (
            <>
              {/* Welcome section */}
              <section className="flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
                <div>
                  <p className="mb-2 text-sm font-semibold text-[#0F766E] dark:text-[#20CDBB]">
                    HOSPITAL OVERVIEW
                  </p>

                  <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
                    Welcome back, {user?.name?.split(' ')[0] || 'Admin'}!
                  </h2>

                  <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
                    Here's what's happening across your hospital today.
                  </p>
                </div>

                <button
                  onClick={() => setActivePage('Patients')}
                  className="flex items-center justify-center gap-2 rounded-xl bg-[#0F766E] px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-teal-900/10 transition hover:bg-[#115E59] dark:bg-[#0F9488] dark:hover:bg-[#0F766E]"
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
                    teal: 'bg-[#D9F2ED] text-[#0F766E] dark:bg-[#164744] dark:text-[#8FE3D5]',
                    blue: 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300',
                    purple: 'bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300',
                    orange: 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300',
                  };

                  return (
                    <div
                      key={stat.label}
                      className="rounded-2xl border border-[#DCE8E8] bg-white p-5 shadow-sm transition hover:-translate-y-1 hover:shadow-md dark:border-slate-800 dark:bg-[#111C30]"
                    >
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                          {stat.label}
                        </p>

                        <div className={`rounded-xl p-3 ${iconColors[stat.color]}`}>
                          <Icon size={21} />
                        </div>
                      </div>

                      <h3 className="mt-5 text-3xl font-bold tracking-tight">
                        {stat.value}
                      </h3>

                      <p className="mt-2 text-xs text-slate-400">
                        {stat.change}
                      </p>
                    </div>
                  );
                })}
              </section>

              {/* Activity and Quick Actions */}
              <section className="grid gap-6 xl:grid-cols-3">

                {/* Recent activity */}
                <div className="rounded-2xl border border-[#DCE8E8] bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#111C30] xl:col-span-2">
                  <div className="mb-6 flex items-center justify-between">
                    <div>
                      <h3 className="font-bold">Recent Activity</h3>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        Latest hospital operations
                      </p>
                    </div>

                    <Clock size={19} className="text-slate-400" />
                  </div>

                  <div className="flex min-h-48 flex-col items-center justify-center rounded-xl border border-dashed border-[#DCE8E8] p-6 text-center dark:border-slate-700">
                    <div className="mb-3 rounded-full bg-[#E7F5F2] p-4 dark:bg-[#163B3B]">
                      <Activity size={25} className="text-[#0F766E] dark:text-[#8FE3D5]" />
                    </div>

                    <p className="font-semibold">Activity feed coming soon</p>

                    <p className="mt-2 max-w-sm text-sm text-slate-500 dark:text-slate-400">
                      Patient registrations, appointments and hospital activities will appear here.
                    </p>
                  </div>
                </div>

                {/* Quick actions */}
                <div className="rounded-2xl border border-[#DCE8E8] bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#111C30]">
                  <h3 className="font-bold">Quick Actions</h3>

                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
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
                          onClick={() => setActivePage(action.target)}
                          className="flex w-full items-center justify-between rounded-xl border border-[#E5EEEE] p-3 text-left transition hover:border-[#0F766E] hover:bg-[#F0F7F7] dark:border-slate-700 dark:hover:border-[#20CDBB] dark:hover:bg-slate-800"
                        >
                          <span className="flex items-center gap-3 text-sm font-medium">
                            <Icon size={19} className="text-[#0F766E] dark:text-[#20CDBB]" />
                            {action.name}
                          </span>

                          <ChevronRight size={17} className="text-slate-400" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>

              {/* Bottom section */}
              <section className="rounded-2xl bg-[#102A43] p-6 text-white dark:bg-[#172D47] sm:p-8">
                <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-center">
                  <div>
                    <div className="mb-3 flex items-center gap-2 text-[#8FE3D5]">
                      <ShieldCheck size={19} />
                      <span className="text-xs font-semibold tracking-wider">
                        MEDIFLOW ADMINISTRATION
                      </span>
                    </div>

                    <h3 className="text-xl font-bold">
                      Your hospital, one connected platform.
                    </h3>

                    <p className="mt-2 text-sm text-slate-300">
                      Manage patients, doctors and operations from one place.
                    </p>
                  </div>

                  <button
                    onClick={() => setActivePage('Patients')}
                    className="flex items-center justify-center gap-2 rounded-xl bg-[#8FE3D5] px-5 py-3 text-sm font-semibold text-[#102A43] transition hover:bg-white"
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
) : (  

            <section className="flex min-h-[400px] flex-col items-center justify-center rounded-2xl border border-dashed border-[#DCE8E8] bg-white p-8 text-center dark:border-slate-700 dark:bg-[#111C30]">
              <div className="mb-4 rounded-2xl bg-[#E7F5F2] p-4 dark:bg-[#163B3B]">
                <ClipboardList size={30} className="text-[#0F766E] dark:text-[#8FE3D5]" />
              </div>

              <h2 className="text-xl font-bold">{activePage}</h2>

              <p className="mt-2 max-w-md text-sm text-slate-500 dark:text-slate-400">
                This module is part of the MediFlow roadmap. We'll build its functionality next.
              </p>

              <button
                onClick={() => setActivePage('Overview')}
                className="mt-6 flex items-center gap-2 text-sm font-semibold text-[#0F766E] dark:text-[#20CDBB]"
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
