import { API_BASE_URL } from '../api/config.js';
import { useCallback, useEffect, useState } from 'react';
import {
  Search,
  Plus,
  Building2,
  Pencil,
  RefreshCw,
  X,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { doctorSelectorChoices } from './doctor/doctorDirectoryQuery.js';

const API_URL = API_BASE_URL + '/api/departments';

const emptyForm = {
  name: '',
  description: '',
  headOfDepartment: '',
};

export default function DepartmentManagement() {
  const { token } = useAuth();

  const [departments, setDepartments] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [doctorSearch, setDoctorSearch] = useState('');
  const [doctorChoiceTotal, setDoctorChoiceTotal] = useState(0);
  const [selectedDoctor, setSelectedDoctor] = useState(null);
  const [selectorRevision, setSelectorRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingDepartment, setEditingDepartment] = useState(null);
  const [formData, setFormData] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

const fetchDepartments = useCallback(async () => {
  try {
    setLoading(true);
    setError('');
    const response = await fetch(API_URL, { headers: { Authorization: `Bearer ${token}` } });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || 'Failed to fetch departments');
    setDepartments(data.data || []);
  } catch (err) {
    setError(err.message);
  } finally {
    setLoading(false);
  }
}, [token]);

useEffect(() => {
  if (!token) return;
  let active = true;
  queueMicrotask(() => { if (active) void fetchDepartments(); });
  return () => { active = false; };
}, [token, fetchDepartments]);

useEffect(() => {
  if (!showForm || !token) return;
  const controller = new AbortController();
  const timer = window.setTimeout(async () => {
    try {
      const query = new URLSearchParams({ page: '1', limit: '20' });
      if (doctorSearch.trim()) query.set('search', doctorSearch.trim());
      const response = await fetch(API_BASE_URL + '/api/doctors/selector?' + query, {
        headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
      });
      const result = await response.json();
      if (!response.ok || !Array.isArray(result.data)) throw new Error(result.message || 'Failed to load doctor choices.');
      if (!controller.signal.aborted) { setDoctors(result.data); setDoctorChoiceTotal(result.pagination.total); }
    } catch (err) {
      if (!controller.signal.aborted) setError(err.message);
    }
  }, 250);
  return () => { window.clearTimeout(timer); controller.abort(); };
}, [showForm, token, doctorSearch, selectorRevision]);

const openAddForm = () => {
  setDoctorSearch('');
  setSelectedDoctor(null);
  setEditingDepartment(null);
  setFormData(emptyForm);
  setError('');
  setMessage('');
  setShowForm(true);
};

const openEditForm = (department) => {
  setDoctorSearch('');
  setSelectedDoctor(department.headOfDepartment ?? null);
  setEditingDepartment(department);

  setFormData({
    name: department.name || '',
    description: department.description || '',
    headOfDepartment: department.headOfDepartment?._id || '',
  });

  setError('');
  setMessage('');
  setShowForm(true);
};

const closeForm = () => {
  setShowForm(false);
  setEditingDepartment(null);
  setFormData(emptyForm);
};
const handleSubmit = async (e) => {
  e.preventDefault();

  try {
    setSaving(true);
    setError('');
    setMessage('');

    const payload = {
      name: formData.name.trim(),
      description: formData.description.trim(),
      headOfDepartment: formData.headOfDepartment || null,
    };

    const isEditing = Boolean(editingDepartment);

    const response = await fetch(
      isEditing
        ? `${API_URL}/${editingDepartment._id}`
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

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || 'Failed to save department');
    }

    setMessage(
      isEditing
        ? 'Department updated successfully.'
        : 'Department created successfully.'
    );

    closeForm();
    await fetchDepartments();
  } catch (err) {
    setError(err.message);
  } finally {
    setSaving(false);
  }
};
const handleDeactivate = async (department) => {
  if (!window.confirm(`Deactivate ${department.name}?`)) return;

  try {
    setError('');
    setMessage('');

    const response = await fetch(`${API_URL}/${department._id}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || 'Failed to deactivate department');
    }

    setMessage('Department deactivated successfully.');
    await fetchDepartments();
  } catch (err) {
    setError(err.message);
  }
};

const handleReactivate = async (department) => {
  try {
    setError('');
    setMessage('');

    const response = await fetch(
      `${API_URL}/${department._id}/reactivate`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      }
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || 'Failed to reactivate department');
    }

    setMessage('Department reactivated successfully.');
    await fetchDepartments();
  } catch (err) {
    setError(err.message);
  }
};
const filteredDepartments = departments.filter((department) => {
  const searchTerm = search.toLowerCase();

  return (
    department.name?.toLowerCase().includes(searchTerm) ||
    department.description?.toLowerCase().includes(searchTerm) ||
    department.headOfDepartment?.name?.toLowerCase().includes(searchTerm)
  );
});

const activeDepartments = departments.filter(
  (department) => department.isActive !== false
).length;

const inactiveDepartments = departments.filter(
  (department) => department.isActive === false
).length;

const inputClass =
  'w-full rounded-xl border border-mf-border bg-mf-surface px-4 py-3 text-sm text-mf-text outline-none transition focus:border-mf-accent focus:ring-2 focus:ring-mf-accent-soft';
  return (
    <div className="space-y-6">
  {/* Header */}
  <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
    <div>
      <h2 className="text-2xl font-bold text-mf-text">
        Department Management
      </h2>
      <p className="mt-1 text-sm text-mf-muted">
        Manage hospital departments and their leadership.
      </p>
    </div>

    <button
      onClick={openAddForm}
      className="flex items-center justify-center gap-2 rounded-xl bg-mf-accent px-5 py-3 text-sm font-semibold text-mf-on-accent transition hover:bg-mf-accent-hover"
    >
      <Plus size={18} />
      Add Department
    </button>
  </div>

  {/* Messages */}
  {error && (
    <div className="rounded-xl border border-mf-border bg-mf-danger-soft p-4 text-sm text-mf-danger">
      {error}
    </div>
  )}

  {message && (
    <div className="rounded-xl border border-mf-border bg-mf-success-soft p-4 text-sm text-mf-success">
      {message}
    </div>
  )}

  {/* Statistics */}
  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
    <div className="rounded-2xl border border-mf-border bg-mf-surface p-5">
      <p className="text-sm text-mf-muted">Total Departments</p>
      <p className="mt-2 text-3xl font-bold text-mf-text">
        {departments.length}
      </p>
    </div>

    <div className="rounded-2xl border border-mf-border bg-mf-surface p-5">
      <p className="text-sm text-mf-muted">Active Departments</p>
      <p className="mt-2 text-3xl font-bold text-mf-success">
        {activeDepartments}
      </p>
    </div>

    <div className="rounded-2xl border border-mf-border bg-mf-surface p-5">
      <p className="text-sm text-mf-muted">Inactive Departments</p>
      <p className="mt-2 text-3xl font-bold text-mf-muted">
        {inactiveDepartments}
      </p>
    </div>
  </div>

  {/* Search and Refresh */}
  <div className="flex flex-col gap-3 sm:flex-row">
    <div className="relative flex-1">
      <Search
        size={18}
        className="absolute left-4 top-1/2 -translate-y-1/2 text-mf-muted"
      />
      <input
        type="text"
        placeholder="Search departments..."
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className={`${inputClass} pl-11`}
      />
    </div>

    <button
      onClick={() => {
        fetchDepartments();
        setSelectorRevision((value) => value + 1);
      }}
      className="flex items-center justify-center gap-2 rounded-xl border border-mf-border px-4 py-3 text-sm font-medium text-mf-text transition hover:bg-mf-soft"
    >
      <RefreshCw size={17} />
      Refresh
    </button>
  </div>
  {/* Add / Edit Department Form */}
{showForm && (
  <form
    onSubmit={handleSubmit}
    className="rounded-2xl border border-mf-border bg-mf-surface p-6 shadow-sm"
  >
    <div className="mb-6 flex items-center justify-between">
      <h3 className="text-lg font-bold text-mf-text">
        {editingDepartment ? 'Edit Department' : 'Add New Department'}
      </h3>

      <button type="button" onClick={closeForm}>
        <X size={20} className="text-mf-muted" />
      </button>
    </div>

    <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
      <div>
        <label className="mb-2 block text-sm font-medium text-mf-text">
          Department Name *
        </label>
        <input
          type="text"
          required
          value={formData.name}
          onChange={(e) =>
            setFormData({ ...formData, name: e.target.value })
          }
          placeholder="e.g. Neurology"
          className={inputClass}
        />
      </div>

      <div>
        <label className="mb-2 block text-sm font-medium text-mf-text" htmlFor="department-doctor-search">Find a doctor</label>
        <input id="department-doctor-search" type="search" maxLength={80} value={doctorSearch}
          onChange={(event) => setDoctorSearch(event.target.value)} placeholder="Search name or specialization" className={inputClass + ' mb-3'} />
        <label className="mb-2 block text-sm font-medium text-mf-text">
          Head of Department
        </label>
        <select
          value={formData.headOfDepartment}
          onChange={(e) => {
            setSelectedDoctor(doctors.find((doctor) => doctor._id === e.target.value) ?? selectedDoctor);
            setFormData({ ...formData, headOfDepartment: e.target.value });
          }}
          className={inputClass}
        >
          <option value="">Not assigned</option>

          {doctorSelectorChoices(doctors, selectedDoctor, formData.headOfDepartment)
            .map((doctor) => (
              <option key={doctor._id} value={doctor._id}>
                {doctor.name} — {doctor.specialization}
              </option>
            ))}
        </select>
        {doctorChoiceTotal > doctors.length && <p className="mt-1 text-xs text-mf-muted">Search to find doctors beyond the first {doctors.length} choices.</p>}
      </div>

      <div className="md:col-span-2">
        <label className="mb-2 block text-sm font-medium text-mf-text">
          Description
        </label>
        <textarea
          rows={3}
          value={formData.description}
          onChange={(e) =>
            setFormData({ ...formData, description: e.target.value })
          }
          placeholder="Describe the department and its services..."
          className={inputClass}
        />
      </div>
    </div>

    <div className="mt-6 flex justify-end gap-3">
      <button
        type="button"
        onClick={closeForm}
        className="rounded-xl border border-mf-border px-5 py-3 text-sm font-medium text-mf-text hover:bg-mf-soft"
      >
        Cancel
      </button>

      <button
        type="submit"
        disabled={saving}
        className="rounded-xl bg-mf-accent px-5 py-3 text-sm font-semibold text-mf-on-accent transition hover:bg-mf-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
      >
        {saving
          ? 'Saving...'
          : editingDepartment
            ? 'Update Department'
            : 'Create Department'}
      </button>
    </div>
  </form>
)}
{/* Department Table */}
<div className="overflow-hidden rounded-2xl border border-mf-border bg-mf-surface">
  <div className="border-b border-mf-border p-5">
    <h3 className="font-bold text-mf-text">
      All Departments
    </h3>
    <p className="mt-1 text-sm text-mf-muted">
      Manage your hospital's departments.
    </p>
  </div>

  {loading ? (
    <div className="p-10 text-center text-mf-muted">
      Loading departments...
    </div>
  ) : filteredDepartments.length === 0 ? (
    <div className="p-10 text-center">
      <Building2 size={32} className="mx-auto mb-3 text-mf-muted" />
      <p className="font-medium text-mf-text">
        No departments found
      </p>
      <p className="mt-1 text-sm text-mf-muted">
        Add a department or try another search.
      </p>
    </div>
  ) : (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[750px] text-left">
        <thead className="bg-mf-soft text-xs uppercase text-mf-muted">
          <tr>
            <th className="px-5 py-4">Department</th>
            <th className="px-5 py-4">Head of Department</th>
            <th className="px-5 py-4">Description</th>
            <th className="px-5 py-4">Status</th>
            <th className="px-5 py-4 text-right">Actions</th>
          </tr>
        </thead>

        <tbody className="divide-y divide-mf-border">
          {filteredDepartments.map((department) => {
            const isActive = department.isActive !== false;

            return (
              <tr
                key={department._id}
                className="transition hover:bg-mf-soft"
              >
                <td className="px-5 py-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-mf-accent-soft text-mf-accent">
                      <Building2 size={19} />
                    </div>
                    <span className="font-semibold text-mf-text">
                      {department.name}
                    </span>
                  </div>
                </td>

                <td className="px-5 py-4 text-sm text-mf-muted">
                  {department.headOfDepartment?.name || 'Not assigned'}
                </td>

                <td className="max-w-xs px-5 py-4 text-sm text-mf-muted">
                  <span className="line-clamp-2">
                    {department.description || 'No description'}
                  </span>
                </td>

                <td className="px-5 py-4">
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-semibold ${
                      isActive
                        ? 'bg-mf-success-soft text-mf-success'
                        : 'bg-mf-soft text-mf-muted'
                    }`}
                  >
                    {isActive ? 'Active' : 'Inactive'}
                  </span>
                </td>

                <td className="px-5 py-4">
                  <div className="flex items-center justify-end gap-2">
                    <button
                      onClick={() => openEditForm(department)}
                      disabled={!isActive}
                      title="Edit department"
                      className="rounded-lg p-2 text-mf-muted transition hover:bg-mf-accent-soft hover:text-mf-accent disabled:cursor-not-allowed disabled:opacity-30"
                    >
                      <Pencil size={17} />
                    </button>

                    {isActive ? (
                      <button
                        onClick={() => handleDeactivate(department)}
                        title="Deactivate department"
                        className="rounded-lg p-2 text-mf-muted transition hover:bg-mf-danger-soft hover:text-mf-danger"
                      >
                        <Trash2 size={17} />
                      </button>
                    ) : (
                      <button
                        onClick={() => handleReactivate(department)}
                        title="Reactivate department"
                        className="rounded-lg p-2 text-mf-success transition hover:bg-mf-success-soft"
                      >
                        <RefreshCw size={17} />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  )}
</div>
</div>
  );
}
