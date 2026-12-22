import { API_BASE_URL } from '../api/config.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Search,
  Plus,
  Stethoscope,
  Pencil,
  RefreshCw,
  X,
  Trash2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';

import { useAuth } from '../context/AuthContext.jsx';
import { INDIAN_MOBILE_HELP, normalizeIndianMobile } from '../utils/indianMobile.js';
import { doctorPagePath, isCurrentDoctorPage, validDoctorPage } from './doctor/doctorDirectoryQuery.js';

const API_URL = API_BASE_URL + '/api/doctors';
const DEPARTMENT_URL = API_BASE_URL + '/api/departments';
const PAGE_SIZE = 10;

const emptyForm = {
  name: '',
  email: '',
  password: '',
  specialization: '',
  qualification: '',
  experience: '',
  phone: '',
  department: '',
  consultationFee: '',
  bio: '',
  profileImage: '',
  availabilityStatus: 'Available',
};

function DoctorManagement() {
  const { token } = useAuth();

  const [doctorPage, setDoctorPage] = useState({ data: null, pagination: null, summary: null, error: '', key: '' });
  const [departments, setDepartments] = useState([]);
  const [message, setMessage] = useState('');

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [departmentId, setDepartmentId] = useState('');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [editingDoctor, setEditingDoctor] = useState(null);
  const [formData, setFormData] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const key = JSON.stringify([page, debouncedSearch, status, departmentId, revision]);
  const currentKey = useRef(key);
  useEffect(() => { currentKey.current = key; }, [key]);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    const load = async () => {
      try {
        const response = await fetch(API_URL + doctorPagePath({ page, limit: PAGE_SIZE, search: debouncedSearch,
          status, departmentId }), { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal });
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || 'Failed to fetch doctors.');
        if (!validDoctorPage(result)) throw new Error('The doctor directory response was incomplete.');
        if (!isCurrentDoctorPage(controller.signal, key, currentKey.current)) return;
        if (page > Math.max(1, result.pagination.totalPages)) {
          setPage(Math.max(1, result.pagination.totalPages));
          return;
        }
        setDoctorPage({ data: result.data, pagination: result.pagination, summary: result.summary, error: '', key });
      } catch (err) {
        if (!isCurrentDoctorPage(controller.signal, key, currentKey.current)) return;
        setDoctorPage((previous) => previous.key === key ? { ...previous, error: err.message }
          : { data: null, pagination: null, summary: previous.summary, error: err.message, key });
      }
    };
    void load();
    return () => controller.abort();
  }, [token, key, page, debouncedSearch, status, departmentId]);
  const searchPending = search.trim() !== debouncedSearch;
  const loading = searchPending || doctorPage.key !== key;
  const doctors = !loading ? doctorPage.data ?? [] : [];
  const error = !loading ? doctorPage.error : '';
  const summary = doctorPage.summary;
  const pagination = !loading ? doctorPage.pagination : null;
  const refreshDoctors = () => setRevision((value) => value + 1);

  const fetchDepartments = useCallback(async () => {
    try {
      const response = await fetch(DEPARTMENT_URL, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.message || 'Failed to fetch departments.');
      }

      setDepartments(result.data || []);
    } catch (err) {
      setMessage(err.message);
    }
  }, [token]);

  useEffect(() => {
    if (!token) return;
    let active = true;
    queueMicrotask(() => {
      if (active) {
        void fetchDepartments();
      }
    });
    return () => { active = false; };
  }, [token, fetchDepartments]);
    function openAddForm() {
    setEditingDoctor(null);
    setFormData(emptyForm);
    setMessage('');
    setShowForm(true);
  }

  function openEditForm(doctor) {
    setEditingDoctor(doctor);

    setFormData({
      name: doctor.name || '',
      email: doctor.userId?.email || '',
      password: '',
      specialization: doctor.specialization || '',
      qualification: doctor.qualification || '',
      experience: String(doctor.experience ?? ''),
      phone: doctor.phone || '',
      department: doctor.department?._id || '',
      consultationFee: String(doctor.consultationFee ?? ''),
      bio: doctor.bio || '',
      profileImage: doctor.profileImage || '',
      availabilityStatus: doctor.availabilityStatus || 'Available',
    });

    setMessage('');
    setShowForm(true);
  }

  function closeForm() {
    setShowForm(false);
    setEditingDoctor(null);
    setFormData(emptyForm);
  }
    async function handleSubmit(event) {
    event.preventDefault();

    setSaving(true);
    setMessage('');

    const isEditing = Boolean(editingDoctor);
    if (!isEditing && (Array.from(formData.password).length < 8 || new TextEncoder().encode(formData.password).length > 72)) {
      setMessage('Use a password of at least 8 characters and at most 72 UTF-8 bytes.');
      setSaving(false);
      return;
    }
    const phoneChanged = !isEditing || formData.phone.trim() !== editingDoctor.phone;
    if (phoneChanged && !normalizeIndianMobile(formData.phone)) {
      setMessage(INDIAN_MOBILE_HELP);
      setSaving(false);
      return;
    }

    const payload = {
      ...formData,
      experience: Number(formData.experience),
      consultationFee: Number(formData.consultationFee),
    };

    // Password is required only when creating a doctor
    if (isEditing) {
      delete payload.email;
      delete payload.password;
      if (!phoneChanged) delete payload.phone;
    }
    if (phoneChanged) payload.phone = normalizeIndianMobile(formData.phone);

    try {
      const response = await fetch(
        isEditing
          ? `${API_URL}/${editingDoctor._id}`
          : API_URL,
        {
          method: isEditing ? 'PUT' : 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(payload),
        }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.message ||
            `Failed to ${isEditing ? 'update' : 'register'} doctor.`
        );
      }

      setMessage(
        isEditing
          ? 'Doctor updated successfully!'
          : 'Doctor registered successfully!'
      );

      closeForm();
      refreshDoctors();
    } catch (err) {
      setMessage(err.message);
    } finally {
      setSaving(false);
    }
  }
    async function handleDeactivate(doctor) {
    const confirmed = window.confirm(
      `Are you sure you want to deactivate ${doctor.name}? They will no longer be able to access their account.`
    );

    if (!confirmed) return;

    setMessage('');

    try {
      const response = await fetch(`${API_URL}/${doctor._id}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.message || 'Failed to deactivate doctor.'
        );
      }

      setMessage('Doctor deactivated successfully!');
      refreshDoctors();
    } catch (err) {
      setMessage(err.message);
    }
  }
    async function handleReactivate(doctor) {
    const confirmed = window.confirm(
      `Are you sure you want to reactivate ${doctor.name}?`
    );

    if (!confirmed) return;

    setMessage('');

    try {
      const response = await fetch(
        `${API_URL}/${doctor._id}/reactivate`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.message || 'Failed to reactivate doctor.'
        );
      }

      setMessage('Doctor reactivated successfully!');
      refreshDoctors();
    } catch (err) {
      setMessage(err.message);
    }
  }
  const inputClass =
    'w-full rounded-xl border border-mf-border bg-mf-surface px-4 py-3 text-sm text-mf-text outline-none transition placeholder:text-mf-muted focus:border-mf-accent';

  return (
  <div className="space-y-6">
    {/* Heading */}
    <section className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
      <div>
        <p className="text-sm font-semibold text-mf-accent">
          HOSPITAL MANAGEMENT
        </p>

        <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
          Doctor Management
        </h2>

        <p className="mt-2 text-sm text-mf-muted">
          Register, view and manage hospital doctors and their professional profiles.
        </p>
      </div>

      <button
        onClick={openAddForm}
        className="flex items-center justify-center gap-2 rounded-xl bg-mf-accent px-5 py-3 text-sm font-semibold text-mf-on-accent transition hover:bg-mf-accent-hover"
      >
        <Plus size={19} />
        Add Doctor
      </button>
    </section>

    {/* Feedback */}
    {message && (
      <div
        role="status"
        className="flex items-center justify-between rounded-xl border border-mf-accent-line bg-mf-accent-soft px-4 py-3 text-sm font-medium text-mf-accent"
      >
        {message}

        <button onClick={() => setMessage('')} aria-label="Dismiss message">
          <X size={17} />
        </button>
      </div>
    )}

    {/* Statistics */}
    <section className="grid gap-4 sm:grid-cols-3">
      <div className="rounded-2xl border border-mf-border bg-mf-surface p-5 shadow-sm">
        <p className="text-sm text-mf-muted">
          Total Doctors
        </p>
        <h3 className="mt-2 text-3xl font-bold">{summary?.total ?? '—'}</h3>
      </div>

      <div className="rounded-2xl border border-mf-border bg-mf-surface p-5 shadow-sm">
        <p className="text-sm text-mf-muted">
          Active Doctors
        </p>
        <h3 className="mt-2 text-3xl font-bold text-mf-accent">
          {summary?.active ?? '—'}
        </h3>
      </div>

      <div className="rounded-2xl border border-mf-border bg-mf-surface p-5 shadow-sm">
        <p className="text-sm text-mf-muted">
          Inactive Doctors
        </p>
        <h3 className="mt-2 text-3xl font-bold text-mf-danger">
          {summary?.inactive ?? '—'}
        </h3>
      </div>
    </section>
        {/* Search and refresh */}
    <section className="flex flex-col gap-3 rounded-2xl border border-mf-border bg-mf-surface p-4 shadow-sm sm:flex-row">
      <div className="relative flex-1">
        <Search
          size={19}
          className="absolute left-4 top-1/2 -translate-y-1/2 text-mf-muted"
        />

        <input
          type="text"
          value={search}
          maxLength={80}
          onChange={(event) => { setSearch(event.target.value); setPage(1); }}
          placeholder="Search by doctor name, specialization, email or department..."
          className={`${inputClass} pl-11`}
        />
      </div>
      <select aria-label="Doctor status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} className={inputClass + ' sm:w-36'}>
        <option value="all">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option>
      </select>
      <select aria-label="Doctor department" value={departmentId} onChange={(event) => { setDepartmentId(event.target.value); setPage(1); }} className={inputClass + ' sm:w-44'}>
        <option value="">All departments</option>
        {departments.map((department) => <option key={department._id} value={department._id}>{department.name}</option>)}
      </select>

      <button
        onClick={() => {
          refreshDoctors();
          fetchDepartments();
        }}
        disabled={loading}
        className="flex items-center justify-center gap-2 rounded-xl border border-mf-border px-5 py-3 text-sm font-semibold text-mf-muted transition hover:bg-mf-soft disabled:opacity-50"
      >
        <RefreshCw size={17} className={loading ? 'animate-spin' : ''} />
        Refresh
      </button>
    </section>
            {/* Add / Edit Doctor Form */}
    {showForm && (
      <section className="rounded-2xl border border-mf-border bg-mf-surface p-5 shadow-sm sm:p-6">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h3 className="text-lg font-bold">
              {editingDoctor ? 'Edit Doctor' : 'Register New Doctor'}
            </h3>

            <p className="mt-1 text-sm text-mf-muted">
              Enter the doctor's professional and account details.
            </p>
          </div>

          <button
            onClick={closeForm}
            className="rounded-lg p-2 text-mf-muted hover:bg-mf-soft"
            aria-label="Close form"
          >
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="grid gap-4 sm:grid-cols-2">
            <input
              type="text"
              placeholder="Doctor's full name"
              value={formData.name}
              onChange={(event) =>
                setFormData({ ...formData, name: event.target.value })
              }
              required
              className={inputClass}
            />

            {!editingDoctor && (
              <>
                <input
                  type="email"
                  placeholder="Email address"
                  value={formData.email}
                  onChange={(event) =>
                    setFormData({ ...formData, email: event.target.value })
                  }
                  required
                  className={inputClass}
                />

                <input
                  type="password"
                  placeholder="Temporary password (8 characters, at most 72 UTF-8 bytes)"
                  value={formData.password}
                  onChange={(event) =>
                    setFormData({ ...formData, password: event.target.value })
                  }
                  minLength={8}
                  required
                  className={inputClass}
                />
              </>
            )}

            <input
              type="text"
              placeholder="Specialization (e.g. Cardiology)"
              value={formData.specialization}
              onChange={(event) =>
                setFormData({ ...formData, specialization: event.target.value })
              }
              required
              className={inputClass}
            />

            <input
              type="text"
              placeholder="Qualification (e.g. MBBS, MD)"
              value={formData.qualification}
              onChange={(event) =>
                setFormData({ ...formData, qualification: event.target.value })
              }
              required
              className={inputClass}
            />

            <input
              type="number"
              placeholder="Years of experience"
              min="0"
              value={formData.experience}
              onChange={(event) =>
                setFormData({ ...formData, experience: event.target.value })
              }
              required
              className={inputClass}
            />

            <input
              type="tel"
              placeholder="Phone number"
              value={formData.phone}
              onChange={(event) =>
                setFormData({ ...formData, phone: event.target.value })
              }
              required
              className={inputClass}
            />
            {formData.phone && (!editingDoctor || formData.phone.trim() !== editingDoctor.phone) && !normalizeIndianMobile(formData.phone) &&
              <p role="alert" className="text-xs text-mf-danger sm:col-span-2">{INDIAN_MOBILE_HELP}</p>}

            <select
              value={formData.department}
              onChange={(event) =>
                setFormData({ ...formData, department: event.target.value })
              }
              className={inputClass}
            >
              <option value="">Select Department (Optional)</option>
              {departments.filter((department) => department.isActive !== false).map((department) => (
                <option key={department._id} value={department._id}>
                  {department.name}
                </option>
              ))}
            </select>
            <select
  value={formData.availabilityStatus}
  onChange={(event) =>
    setFormData({
      ...formData,
      availabilityStatus: event.target.value,
    })
  }
  className={inputClass}
>
  <option value="Available">Available</option>
  <option value="Unavailable">Unavailable</option>
</select>

            <input
              type="number"
              placeholder="Consultation fee (₹)"
              min="0"
              value={formData.consultationFee}
              onChange={(event) =>
                setFormData({ ...formData, consultationFee: event.target.value })
              }
              required
              className={inputClass}
            />

            <input
              type="url"
              placeholder="Profile image URL (optional)"
              value={formData.profileImage}
              onChange={(event) =>
                setFormData({ ...formData, profileImage: event.target.value })
              }
              className={inputClass}
            />
          </div>

          <textarea
            placeholder="Doctor biography and professional background (optional)"
            rows={4}
            value={formData.bio}
            onChange={(event) =>
              setFormData({ ...formData, bio: event.target.value })
            }
            className={`${inputClass} mt-4 resize-y`}
          />

          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-mf-accent px-6 py-3 text-sm font-semibold text-mf-on-accent transition hover:bg-mf-accent-hover disabled:opacity-50"
            >
              {saving
                ? 'Saving...'
                : editingDoctor
                  ? 'Save Changes'
                  : 'Register Doctor'}
            </button>

            <button
              type="button"
              onClick={closeForm}
              className="rounded-xl border border-mf-border px-6 py-3 text-sm font-semibold text-mf-muted hover:bg-mf-soft"
            >
              Cancel
            </button>
          </div>
        </form>
      </section>
    )}
        
        {/* Doctors table */}
    <section className="overflow-hidden rounded-2xl border border-mf-border bg-mf-surface shadow-sm">
      <div className="border-b border-mf-border px-5 py-5">
        <h3 className="font-bold">All Doctors</h3>
        <p className="mt-1 text-xs text-mf-muted">
          Doctor profiles retrieved from the MediFlow database.
        </p>
      </div>

      {loading ? (
        <div className="p-12 text-center text-sm text-mf-muted">
          Loading doctor records...
        </div>
      ) : error ? (
        <div className="p-8 text-center">
          <p className="text-sm font-medium text-mf-danger">{error}</p>
          <button
            onClick={refreshDoctors}
            className="mt-4 text-sm font-semibold text-mf-accent"
          >
            Try again
          </button>
        </div>
      ) : doctors.length === 0 ? (
        <div className="p-12 text-center">
          <Stethoscope size={30} className="mx-auto text-mf-muted" />

          <p className="mt-3 font-semibold">
            {search || status !== 'all' || departmentId
              ? 'No matching doctors found'
              : 'No doctors registered yet'}
          </p>

          <p className="mt-2 text-sm text-mf-muted">
            {search || status !== 'all' || departmentId
              ? 'Try another search term.'
              : 'Add your first doctor to get started.'}
          </p>
        </div>
      ) : (
        <>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[950px] text-left text-sm">
            <thead className="bg-mf-soft text-xs uppercase tracking-wider text-mf-muted">
              <tr>
                <th className="px-5 py-4 font-semibold">Doctor</th>
                <th className="px-5 py-4 font-semibold">Specialization</th>
                <th className="px-5 py-4 font-semibold">Department</th>
                <th className="px-5 py-4 font-semibold">Experience</th>
                <th className="px-5 py-4 font-semibold">Consultation Fee</th>
                <th className="px-5 py-4 font-semibold">Status</th>
                <th className="px-5 py-4 text-right font-semibold">Actions</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-mf-border">
              {doctors.map((doctor) => (
                <tr
                  key={doctor._id}
                  className="transition hover:bg-mf-soft"
                >
                  <td className="px-5 py-4">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-mf-accent-soft font-bold text-mf-accent">
                        {doctor.name?.charAt(0)?.toUpperCase() || 'D'}
                      </div>

                      <div>
                        <p className="font-semibold">{doctor.name}</p>
                        <p className="mt-1 text-xs text-mf-muted">
                          {doctor.userId?.email}
                        </p>
                      </div>
                    </div>
                  </td>

                  <td className="px-5 py-4">
                    {doctor.specialization}
                  </td>

                  <td className="px-5 py-4">
                    {doctor.department?.name || 'Not assigned'}
                  </td>

                  <td className="px-5 py-4">
                    {doctor.experience} years
                  </td>

                  <td className="px-5 py-4">
                    ₹{Number(doctor.consultationFee).toLocaleString('en-IN')}
                  </td>

                  <td className="px-5 py-4">
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${
                        doctor.isActive === false
                          ? 'bg-mf-danger-soft text-mf-danger'
                          : 'bg-mf-success-soft text-mf-success'
                      }`}
                    >
                      {doctor.isActive === false ? 'Inactive' : 'Active'}
                    </span>
                  </td>

                  <td className="px-5 py-4">
                    <div className="flex justify-end gap-2">
  <button
    onClick={() => openEditForm(doctor)}
    disabled={doctor.isActive === false}
    title="Edit doctor"
    className="rounded-lg p-2 text-mf-accent transition hover:bg-mf-accent-soft disabled:cursor-not-allowed disabled:opacity-30"
  >
    <Pencil size={17} />
  </button>

  {doctor.isActive === false ? (
    <button
      onClick={() => handleReactivate(doctor)}
      title="Reactivate doctor"
      className="rounded-lg p-2 text-mf-success transition hover:bg-mf-success-soft"
    >
      <RefreshCw size={17} />
    </button>
  ) : (
    <button
      onClick={() => handleDeactivate(doctor)}
      title="Deactivate doctor"
      className="rounded-lg p-2 text-mf-danger transition hover:bg-mf-danger-soft"
    >
      <Trash2 size={17} />
    </button>
  )}
</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pagination && <nav aria-label="Doctor pagination" className="flex flex-wrap items-center justify-between gap-3 border-t border-mf-border px-5 py-3 text-sm">
          <span className="text-mf-muted">Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, pagination.total)} of {pagination.total}</span>
          <div className="flex items-center gap-2">
            <button type="button" aria-label="Previous doctor page" disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded-lg border border-mf-border p-2 disabled:opacity-50"><ChevronLeft size={17} /></button>
            <span className="text-mf-muted">Page {page} of {pagination.totalPages}</span>
            <button type="button" aria-label="Next doctor page" disabled={page >= pagination.totalPages} onClick={() => setPage(page + 1)} className="rounded-lg border border-mf-border p-2 disabled:opacity-50"><ChevronRight size={17} /></button>
          </div>
        </nav>}
        </>
      )}
    </section>
  </div>
);
}

export default DoctorManagement;
