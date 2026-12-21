import { API_BASE_URL } from '../api/config.js';

import { useEffect, useState } from 'react';
import {
  Search,
  CalendarDays,
  RefreshCw,
  Clock,
  UserRound,
  Stethoscope,
} from 'lucide-react';

import { useAuth } from '../context/AuthContext.jsx';

const API_URL = API_BASE_URL + '/api/appointments';

function AppointmentManagement() {
  const { token } = useAuth();

  const [appointments, setAppointments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [doctorFilter, setDoctorFilter] = useState('All');
  const [departmentFilter, setDepartmentFilter] = useState('All');
  const [dateFilter, setDateFilter] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const appointmentsPerPage = 10;
  const [selectedAppointment, setSelectedAppointment] = useState(null);

  async function fetchAppointments() {
    setLoading(true);
    setError('');

    try {
      const response = await fetch(API_URL, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.message || 'Failed to fetch appointments'
        );
      }

      setAppointments(result.data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }
  function clearFilters() {
  setSearch('');
  setStatusFilter('All');
  setDoctorFilter('All');
  setDepartmentFilter('All');
  setDateFilter('');
}

  useEffect(() => {
    if (token) {
      fetchAppointments();
    }
  }, [token]);
  
  useEffect(() => {
  setCurrentPage(1);
}, [search, statusFilter, doctorFilter, departmentFilter, dateFilter]);

  async function handleStatusUpdate(appointment, status) {
  let cancellationReason = '';

  if (status === 'Cancelled') {
    cancellationReason = window.prompt(
      'Please enter the cancellation reason:'
    );

    if (!cancellationReason?.trim()) {
      return;
    }
  }

  const confirmed = window.confirm(
    `Are you sure you want to ${status.toLowerCase()} this appointment?`
  );

  if (!confirmed) return;

  try {
    const response = await fetch(
      `${API_URL}/${appointment._id}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          status,
          ...(status === 'Cancelled' && { cancellationReason }),
        }),
      }
    );

    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.message || 'Failed to update appointment');
    }

    await fetchAppointments();
  } catch (err) {
    setError(err.message);
  }
}
  const filteredAppointments = appointments.filter((appointment) => {
  const query = search.toLowerCase();

  const matchesSearch =
    appointment.patient?.name?.toLowerCase().includes(query) ||
    appointment.doctor?.name?.toLowerCase().includes(query) ||
    appointment.department?.name?.toLowerCase().includes(query);

  const matchesStatus =
    statusFilter === 'All' || appointment.status === statusFilter;

  const matchesDoctor =
    doctorFilter === 'All' ||
    appointment.doctor?._id === doctorFilter;

  const matchesDepartment =
    departmentFilter === 'All' ||
    appointment.department?._id === departmentFilter;

  const appointmentDate = new Date(appointment.appointmentDate)
    .toISOString()
    .slice(0, 10);

  const matchesDate =
    !dateFilter || appointmentDate === dateFilter;

  return (
    matchesSearch &&
    matchesStatus &&
    matchesDoctor &&
    matchesDepartment &&
    matchesDate
  );
});
const totalPages = Math.ceil(
  filteredAppointments.length / appointmentsPerPage
);

const startIndex = (currentPage - 1) * appointmentsPerPage;

const paginatedAppointments = filteredAppointments.slice(
  startIndex,
  startIndex + appointmentsPerPage
);

  const statusClass = {
    Pending:
      'bg-mf-warn-soft text-mf-warn',
    Confirmed:
      'bg-mf-info-soft text-mf-info',
    Completed:
      'bg-mf-success-soft text-mf-success',
    Cancelled:
      'bg-mf-danger-soft text-mf-danger',
    Rejected:
      'bg-mf-soft text-mf-text',
  };

  const inputClass =
    'w-full rounded-xl border border-mf-border bg-mf-surface px-4 py-3 text-sm text-mf-text outline-none transition focus:border-mf-accent';

  const countByStatus = (status) =>
    appointments.filter((appointment) => appointment.status === status).length;

  return (
    <div className="space-y-6">
      {/* Heading */}
      <section>
        <p className="text-sm font-semibold text-mf-accent">
          HOSPITAL MANAGEMENT
        </p>

        <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
          Appointment Management
        </h2>

        <p className="mt-2 text-sm text-mf-muted">
          Monitor and manage hospital appointments.
        </p>
      </section>

      {/* Statistics */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Total Appointments', value: appointments.length },
          { label: 'Pending', value: countByStatus('Pending') },
          { label: 'Confirmed', value: countByStatus('Confirmed') },
          { label: 'Completed', value: countByStatus('Completed') },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-2xl border border-mf-border bg-mf-surface p-5 shadow-sm"
          >
            <p className="text-sm text-mf-muted">
              {item.label}
            </p>
            <h3 className="mt-2 text-3xl font-bold">{item.value}</h3>
          </div>
        ))}
      </section>

      
{/* Search and filters */}
<section className="grid grid-cols-1 gap-3 rounded-2xl border border-mf-border bg-mf-surface p-4 shadow-sm sm:grid-cols-2 xl:grid-cols-4">

  {/* Search */}
  <div className="relative min-w-0 xl:col-span-2">
    <Search
      size={19}
      className="absolute left-4 top-1/2 -translate-y-1/2 text-mf-muted"
    />

    <input
      type="text"
      value={search}
      onChange={(event) => setSearch(event.target.value)}
      placeholder="Search patient, doctor or department..."
      className={`${inputClass} pl-11`}
    />
  </div>

  {/* Status filter */}
  <select
    value={statusFilter}
    onChange={(event) => setStatusFilter(event.target.value)}
    className={`${inputClass} min-w-0`}
  >
    <option value="All">All Statuses</option>
    <option value="Pending">Pending</option>
    <option value="Confirmed">Confirmed</option>
    <option value="Completed">Completed</option>
    <option value="Cancelled">Cancelled</option>
    <option value="Rejected">Rejected</option>
  </select>

  {/* Doctor filter */}
  <select
    value={doctorFilter}
    onChange={(event) => setDoctorFilter(event.target.value)}
    className={`${inputClass} min-w-0 xl:col-start-1`}
  >
    <option value="All">All Doctors</option>

    {[...new Map(
      appointments
        .filter((appointment) => appointment.doctor?._id)
        .map((appointment) => [
          appointment.doctor._id,
          appointment.doctor.name,
        ])
    )].map(([id, name]) => (
      <option key={id} value={id}>
        {name}
      </option>
    ))}
  </select>

  {/* Department filter */}
  <select
    value={departmentFilter}
    onChange={(event) => setDepartmentFilter(event.target.value)}
    className={`${inputClass} min-w-0`}
  >
    <option value="All">All Departments</option>

    {[...new Map(
      appointments
        .filter((appointment) => appointment.department?._id)
        .map((appointment) => [
          appointment.department._id,
          appointment.department.name,
        ])
    )].map(([id, name]) => (
      <option key={id} value={id}>
        {name}
      </option>
    ))}
  </select>

  {/* Date filter */}
  <input
    type="date"
    value={dateFilter}
    onChange={(event) => setDateFilter(event.target.value)}
    className={`${inputClass} min-w-0`}
  />

  {/* Refresh */}
  <button
    onClick={fetchAppointments}
    disabled={loading}
    className="flex min-w-0 items-center justify-center gap-2 rounded-xl border border-mf-border px-4 py-3 text-sm font-semibold text-mf-muted transition hover:bg-mf-soft disabled:opacity-50 xl:col-start-4 xl:row-start-1"
  >
    <RefreshCw
      size={17}
      className={loading ? 'animate-spin' : ''}
    />
    Refresh
  </button>
  <button
  onClick={clearFilters}
  className="rounded-xl border border-mf-border px-4 py-3 text-sm font-semibold text-mf-accent transition hover:bg-mf-accent-soft"
>
  Clear Filters
</button>

</section>


      {/* Appointment table */}
      <section className="overflow-hidden rounded-2xl border border-mf-border bg-mf-surface shadow-sm">
        <div className="border-b border-mf-border px-5 py-5">
          <h3 className="font-bold">All Appointments</h3>
          <p className="mt-1 text-xs text-mf-muted">
            Appointment records retrieved from the MediFlow database.
          </p>
        </div>

        {loading ? (
          <div className="p-12 text-center text-sm text-mf-muted">
            Loading appointments...
          </div>
        ) : error ? (
          <div className="p-8 text-center">
            <p className="text-sm font-medium text-mf-danger">{error}</p>
            <button
              onClick={fetchAppointments}
              className="mt-4 text-sm font-semibold text-mf-accent"
            >
              Try again
            </button>
          </div>
        ) : filteredAppointments.length === 0 ? (
          <div className="p-12 text-center">
            <CalendarDays size={30} className="mx-auto text-mf-muted" />
            <p className="mt-3 font-semibold">
              No appointments found
            </p>
            <p className="mt-2 text-sm text-mf-muted">
              Try changing your search or status filter.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="bg-mf-soft text-xs uppercase tracking-wider text-mf-muted">
                <tr>
                  <th className="px-5 py-4 font-semibold">Patient</th>
                  <th className="px-5 py-4 font-semibold">Doctor</th>
                  <th className="px-5 py-4 font-semibold">Department</th>
                  <th className="px-5 py-4 font-semibold">Date & Time</th>
                  <th className="px-5 py-4 font-semibold">Type</th>
                  <th className="px-5 py-4 font-semibold">Status</th>
                  <th className="px-5 py-4 text-right font-semibold">Actions</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-mf-border">
                {paginatedAppointments.map((appointment) => (
                  <tr
                    key={appointment._id}
                    className="transition hover:bg-mf-soft"
                  >
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-3">
                        <UserRound
                          size={18}
                          className="text-mf-accent"
                        />
                        <span className="font-semibold">
                          {appointment.patient?.name || 'Unknown patient'}
                        </span>
                      </div>
                    </td>

                    <td className="px-5 py-4">
                      <div className="flex items-center gap-2">
                        <Stethoscope
                          size={17}
                          className="text-mf-muted"
                        />
                        {appointment.doctor?.name || 'Unknown doctor'}
                      </div>
                    </td>

                    <td className="px-5 py-4">
                      {appointment.department?.name || '—'}
                    </td>

                    <td className="px-5 py-4">
                      <div className="font-medium">
                        {new Date(appointment.appointmentDate).toLocaleDateString()}
                      </div>
                      <div className="mt-1 flex items-center gap-1 text-xs text-mf-muted">
                        <Clock size={13} />
                        {appointment.startTime} – {appointment.endTime}
                      </div>
                    </td>

                    <td className="px-5 py-4">
                      {appointment.type}
                    </td>

                    <td className="px-5 py-4">
                      <span
                        className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${
                          statusClass[appointment.status] ||
                          'bg-mf-soft text-mf-text'
                        }`}
                      >
                        {appointment.status}
                      </span>
                    </td>
                    <td className="px-5 py-4">
  <div className="flex justify-end gap-2">
    {appointment.status === 'Pending' && (
      <>
        <button
          onClick={() => handleStatusUpdate(appointment, 'Confirmed')}
          className="rounded-lg bg-mf-success-soft px-3 py-2 text-xs font-semibold text-mf-success hover:bg-mf-success-soft-hover"
        >
          Confirm
        </button>

        <button
          onClick={() => handleStatusUpdate(appointment, 'Rejected')}
          className="rounded-lg bg-mf-danger-soft px-3 py-2 text-xs font-semibold text-mf-danger hover:bg-mf-danger-soft-hover"
        >
          Reject
        </button>

        <button
          onClick={() => handleStatusUpdate(appointment, 'Cancelled')}
          className="rounded-lg bg-mf-soft px-3 py-2 text-xs font-semibold text-mf-text hover:bg-mf-border"
        >
          Cancel
        </button>
      </>
    )}

    {appointment.status === 'Confirmed' && (
      <button
        onClick={() => handleStatusUpdate(appointment, 'Cancelled')}
        className="rounded-lg bg-mf-danger-soft px-3 py-2 text-xs font-semibold text-mf-danger hover:bg-mf-danger-soft-hover"
      >
        Cancel
      </button>
    )}

    <button
  onClick={() => setSelectedAppointment(appointment)}
  className="rounded-lg border border-mf-border px-3 py-2 text-xs font-semibold text-mf-accent transition hover:bg-mf-accent-soft"
>
  View Details
</button>
  </div>
</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {/* Pagination */}
{!loading && !error && filteredAppointments.length > 0 && (
  <div className="flex flex-col gap-3 rounded-2xl border border-mf-border bg-mf-surface p-4 sm:flex-row sm:items-center sm:justify-between">
    <p className="text-sm text-mf-muted">
      Showing {startIndex + 1}–{Math.min(
        startIndex + appointmentsPerPage,
        filteredAppointments.length
      )} of {filteredAppointments.length} appointments
    </p>

    <div className="flex items-center gap-3">
      <button
        onClick={() => setCurrentPage((page) => Math.max(page - 1, 1))}
        disabled={currentPage === 1}
        className="rounded-xl border border-mf-border px-4 py-2 text-sm font-semibold text-mf-muted transition hover:bg-mf-soft disabled:cursor-not-allowed disabled:opacity-40"
      >
        Previous
      </button>

      <span className="text-sm font-semibold">
        Page {currentPage} of {Math.max(totalPages, 1)}
      </span>

      <button
        onClick={() =>
          setCurrentPage((page) => Math.min(page + 1, totalPages))
        }
        disabled={currentPage >= totalPages}
        className="rounded-xl border border-mf-border px-4 py-2 text-sm font-semibold text-mf-muted transition hover:bg-mf-soft disabled:cursor-not-allowed disabled:opacity-40"
      >
        Next
      </button>
    </div>
  </div>
)}
      {/* Appointment Details Modal */}
{selectedAppointment && (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
    <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl border border-mf-border bg-mf-surface p-6 shadow-xl">

      <div className="mb-6 flex items-center justify-between">
        <div>
          <p className="text-sm font-semibold text-mf-accent">
            APPOINTMENT DETAILS
          </p>
          <h3 className="mt-1 text-xl font-bold">
            Appointment Information
          </h3>
        </div>

        <button
          onClick={() => setSelectedAppointment(null)}
          className="rounded-lg p-2 text-mf-muted hover:bg-mf-soft"
          aria-label="Close details"
        >
          ×
        </button>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
  <p className="text-xs text-mf-muted">Patient</p>
  <p className="mt-1 font-semibold">
    {selectedAppointment.patient?.name || '—'}
  </p>
  <p className="mt-1 text-sm text-mf-muted">
    Age: {selectedAppointment.patient?.age ?? '—'} years
  </p>
  <p className="text-sm text-mf-muted">
    Gender: {selectedAppointment.patient?.gender || '—'}
  </p>
  <p className="text-sm text-mf-muted">
    Phone: {selectedAppointment.patient?.phone || '—'}
  </p>
</div>

        <div>
  <p className="text-xs text-mf-muted">Doctor</p>
  <p className="mt-1 font-semibold">
    {selectedAppointment.doctor?.name || '—'}
  </p>
  <p className="mt-1 text-sm text-mf-muted">
    {selectedAppointment.doctor?.specialization || 'Specialization not available'}
  </p>
</div>

        <div>
          <p className="text-xs text-mf-muted">Department</p>
          <p className="mt-1 font-semibold">
            {selectedAppointment.department?.name || '—'}
          </p>
        </div>

        <div>
          <p className="text-xs text-mf-muted">Appointment Type</p>
          <p className="mt-1 font-semibold">
            {selectedAppointment.type}
          </p>
        </div>

        <div>
          <p className="text-xs text-mf-muted">Date</p>
          <p className="mt-1 font-semibold">
            {new Date(selectedAppointment.appointmentDate).toLocaleDateString()}
          </p>
        </div>

        <div>
          <p className="text-xs text-mf-muted">Time</p>
          <p className="mt-1 font-semibold">
            {selectedAppointment.startTime} – {selectedAppointment.endTime}
          </p>
        </div>

        <div>
          <p className="text-xs text-mf-muted">Status</p>
          <span className={`mt-2 inline-flex rounded-full px-3 py-1 text-xs font-semibold ${
            statusClass[selectedAppointment.status] || 'bg-mf-soft text-mf-text'
          }`}>
            {selectedAppointment.status}
          </span>
        </div>
      </div>

      <div className="mt-6 border-t border-mf-border pt-5">
        <p className="text-xs text-mf-muted">Appointment Reason</p>
        <p className="mt-2 text-sm leading-6">
          {selectedAppointment.reason || 'No reason provided.'}
        </p>
      </div>

      {selectedAppointment.cancellationReason && (
        <div className="mt-5 rounded-xl bg-mf-danger-soft p-4">
          <p className="text-sm font-semibold text-mf-danger">
            Cancellation Reason
          </p>
          <p className="mt-2 text-sm text-mf-danger">
            {selectedAppointment.cancellationReason}
          </p>
        </div>
      )}

      {selectedAppointment.consultationNotes && (
        <div className="mt-5 rounded-xl bg-mf-accent-soft p-4">
          <p className="text-sm font-semibold text-mf-accent">
            Consultation Notes
          </p>
          <p className="mt-2 text-sm leading-6 text-mf-text">
            {selectedAppointment.consultationNotes}
          </p>
        </div>
      )}

      <div className="mt-6 flex justify-end">
        <button
          onClick={() => setSelectedAppointment(null)}
          className="rounded-xl bg-mf-accent px-6 py-3 text-sm font-semibold text-mf-on-accent transition hover:bg-mf-accent-hover"
        >
          Close
        </button>
      </div>

    </div>
  </div>
)}
    </div>
  );
}

export default AppointmentManagement;
