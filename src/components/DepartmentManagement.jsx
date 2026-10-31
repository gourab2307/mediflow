import { useEffect, useState } from 'react';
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

const API_URL = 'http://localhost:5001/api/departments';

const emptyForm = {
  name: '',
  description: '',
  headOfDepartment: '',
};

export default function DepartmentManagement() {
  const { token } = useAuth();

  const [departments, setDepartments] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingDepartment, setEditingDepartment] = useState(null);
  const [formData, setFormData] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
  fetchDepartments();
  fetchDoctors();
}, []);

const fetchDepartments = async () => {
  try {
    setLoading(true);
    setError('');

    const response = await fetch(API_URL, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || 'Failed to fetch departments');
    }

    setDepartments(data.data || []);
  } catch (err) {
    setError(err.message);
  } finally {
    setLoading(false);
  }
};

const fetchDoctors = async () => {
  try {
    const response = await fetch('http://localhost:5001/api/doctors', {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || 'Failed to fetch doctors');
    }

    setDoctors(data.data || []);
  } catch (err) {
    setError(err.message);
  }
};
const openAddForm = () => {
  setEditingDepartment(null);
  setFormData(emptyForm);
  setError('');
  setMessage('');
  setShowForm(true);
};

const openEditForm = (department) => {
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
  'w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-800 outline-none transition focus:border-teal-600 focus:ring-2 focus:ring-teal-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-teal-400 dark:focus:ring-teal-900';
  return (
    <div className="space-y-6">
  {/* Header */}
  <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
    <div>
      <h2 className="text-2xl font-bold text-slate-900 dark:text-white">
        Department Management
      </h2>
      <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
        Manage hospital departments and their leadership.
      </p>
    </div>

    <button
      onClick={openAddForm}
      className="flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-3 text-sm font-semibold text-white transition hover:bg-teal-800"
    >
      <Plus size={18} />
      Add Department
    </button>
  </div>

  {/* Messages */}
  {error && (
    <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
      {error}
    </div>
  )}

  {message && (
    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
      {message}
    </div>
  )}

  {/* Statistics */}
  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
    <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <p className="text-sm text-slate-500 dark:text-slate-400">Total Departments</p>
      <p className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">
        {departments.length}
      </p>
    </div>

    <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <p className="text-sm text-slate-500 dark:text-slate-400">Active Departments</p>
      <p className="mt-2 text-3xl font-bold text-emerald-600">
        {activeDepartments}
      </p>
    </div>

    <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <p className="text-sm text-slate-500 dark:text-slate-400">Inactive Departments</p>
      <p className="mt-2 text-3xl font-bold text-slate-500">
        {inactiveDepartments}
      </p>
    </div>
  </div>

  {/* Search and Refresh */}
  <div className="flex flex-col gap-3 sm:flex-row">
    <div className="relative flex-1">
      <Search
        size={18}
        className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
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
        fetchDoctors();
      }}
      className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 py-3 text-sm font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
    >
      <RefreshCw size={17} />
      Refresh
    </button>
  </div>
  {/* Add / Edit Department Form */}
{showForm && (
  <form
    onSubmit={handleSubmit}
    className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900"
  >
    <div className="mb-6 flex items-center justify-between">
      <h3 className="text-lg font-bold text-slate-900 dark:text-white">
        {editingDepartment ? 'Edit Department' : 'Add New Department'}
      </h3>

      <button type="button" onClick={closeForm}>
        <X size={20} className="text-slate-500" />
      </button>
    </div>

    <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
      <div>
        <label className="mb-2 block text-sm font-medium text-slate-700 dark:text-slate-300">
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
        <label className="mb-2 block text-sm font-medium text-slate-700 dark:text-slate-300">
          Head of Department
        </label>
        <select
          value={formData.headOfDepartment}
          onChange={(e) =>
            setFormData({
              ...formData,
              headOfDepartment: e.target.value,
            })
          }
          className={inputClass}
        >
          <option value="">Not assigned</option>

          {doctors
            .filter((doctor) => doctor.isActive !== false)
            .map((doctor) => (
              <option key={doctor._id} value={doctor._id}>
                {doctor.name} — {doctor.specialization}
              </option>
            ))}
        </select>
      </div>

      <div className="md:col-span-2">
        <label className="mb-2 block text-sm font-medium text-slate-700 dark:text-slate-300">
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
        className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
      >
        Cancel
      </button>

      <button
        type="submit"
        disabled={saving}
        className="rounded-xl bg-teal-700 px-5 py-3 text-sm font-semibold text-white transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50"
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
<div className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
  <div className="border-b border-slate-200 p-5 dark:border-slate-800">
    <h3 className="font-bold text-slate-900 dark:text-white">
      All Departments
    </h3>
    <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
      Manage your hospital's departments.
    </p>
  </div>

  {loading ? (
    <div className="p-10 text-center text-slate-500">
      Loading departments...
    </div>
  ) : filteredDepartments.length === 0 ? (
    <div className="p-10 text-center">
      <Building2 size={32} className="mx-auto mb-3 text-slate-400" />
      <p className="font-medium text-slate-700 dark:text-slate-200">
        No departments found
      </p>
      <p className="mt-1 text-sm text-slate-500">
        Add a department or try another search.
      </p>
    </div>
  ) : (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[750px] text-left">
        <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
          <tr>
            <th className="px-5 py-4">Department</th>
            <th className="px-5 py-4">Head of Department</th>
            <th className="px-5 py-4">Description</th>
            <th className="px-5 py-4">Status</th>
            <th className="px-5 py-4 text-right">Actions</th>
          </tr>
        </thead>

        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {filteredDepartments.map((department) => {
            const isActive = department.isActive !== false;

            return (
              <tr
                key={department._id}
                className="transition hover:bg-slate-50 dark:hover:bg-slate-800/40"
              >
                <td className="px-5 py-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-teal-700 dark:bg-teal-900/30 dark:text-teal-300">
                      <Building2 size={19} />
                    </div>
                    <span className="font-semibold text-slate-800 dark:text-white">
                      {department.name}
                    </span>
                  </div>
                </td>

                <td className="px-5 py-4 text-sm text-slate-600 dark:text-slate-300">
                  {department.headOfDepartment?.name || 'Not assigned'}
                </td>

                <td className="max-w-xs px-5 py-4 text-sm text-slate-500 dark:text-slate-400">
                  <span className="line-clamp-2">
                    {department.description || 'No description'}
                  </span>
                </td>

                <td className="px-5 py-4">
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-semibold ${
                      isActive
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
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
                      className="rounded-lg p-2 text-slate-500 transition hover:bg-teal-50 hover:text-teal-700 disabled:cursor-not-allowed disabled:opacity-30 dark:hover:bg-teal-900/30 dark:hover:text-teal-300"
                    >
                      <Pencil size={17} />
                    </button>

                    {isActive ? (
                      <button
                        onClick={() => handleDeactivate(department)}
                        title="Deactivate department"
                        className="rounded-lg p-2 text-slate-500 transition hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/30 dark:hover:text-red-400"
                      >
                        <Trash2 size={17} />
                      </button>
                    ) : (
                      <button
                        onClick={() => handleReactivate(department)}
                        title="Reactivate department"
                        className="rounded-lg p-2 text-emerald-600 transition hover:bg-emerald-50 dark:hover:bg-emerald-900/30"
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