import { useEffect, useState } from 'react';
import {
  Search,
  Plus,
  Stethoscope,
  Pencil,
  UserRound,
  RefreshCw,
  X,
  Trash2,
} from 'lucide-react';

import { useAuth } from '../context/AuthContext.jsx';

const API_URL = 'http://localhost:5001/api/doctors';
const DEPARTMENT_URL = 'http://localhost:5001/api/departments';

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

  const [doctors, setDoctors] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingDoctor, setEditingDoctor] = useState(null);
  const [formData, setFormData] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
    async function fetchDoctors() {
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
        throw new Error(result.message || 'Failed to fetch doctors.');
      }

      setDoctors(result.data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function fetchDepartments() {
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
      setError(err.message);
    }
  }

  useEffect(() => {
    if (token) {
      fetchDoctors();
      fetchDepartments();
    }
  }, [token]);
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

    const payload = {
      ...formData,
      experience: Number(formData.experience),
      consultationFee: Number(formData.consultationFee),
    };

    // Password is required only when creating a doctor
    if (isEditing) {
      delete payload.email;
      delete payload.password;
    }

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
      await fetchDoctors();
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
      await fetchDoctors();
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
      await fetchDoctors();
    } catch (err) {
      setMessage(err.message);
    }
  }
    const filteredDoctors = doctors.filter((doctor) => {
    const query = search.toLowerCase();

    return (
      doctor.name?.toLowerCase().includes(query) ||
      doctor.specialization?.toLowerCase().includes(query) ||
      doctor.qualification?.toLowerCase().includes(query) ||
      doctor.phone?.toLowerCase().includes(query) ||
      doctor.userId?.email?.toLowerCase().includes(query) ||
      doctor.department?.name?.toLowerCase().includes(query)
    );
  });

  const activeDoctors = doctors.filter(
    (doctor) => doctor.isActive !== false
  );

  const inputClass =
    'w-full rounded-xl border border-[#DCE8E8] bg-white px-4 py-3 text-sm text-[#102A43] outline-none transition placeholder:text-slate-400 focus:border-[#0F766E] dark:border-slate-700 dark:bg-[#0B1220] dark:text-slate-100';

  return (
  <div className="space-y-6">
    {/* Heading */}
    <section className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
      <div>
        <p className="text-sm font-semibold text-[#0F766E] dark:text-[#20CDBB]">
          HOSPITAL MANAGEMENT
        </p>

        <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
          Doctor Management
        </h2>

        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          Register, view and manage hospital doctors and their professional profiles.
        </p>
      </div>

      <button
        onClick={openAddForm}
        className="flex items-center justify-center gap-2 rounded-xl bg-[#0F766E] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#115E59] dark:bg-[#0F9488] dark:hover:bg-[#0F766E]"
      >
        <Plus size={19} />
        Add Doctor
      </button>
    </section>

    {/* Feedback */}
    {message && (
      <div
        role="status"
        className="flex items-center justify-between rounded-xl border border-[#B8E4D9] bg-[#E7F5F2] px-4 py-3 text-sm font-medium text-[#0F766E] dark:border-[#245B54] dark:bg-[#163B3B] dark:text-[#8FE3D5]"
      >
        {message}

        <button onClick={() => setMessage('')} aria-label="Dismiss message">
          <X size={17} />
        </button>
      </div>
    )}

    {/* Statistics */}
    <section className="grid gap-4 sm:grid-cols-3">
      <div className="rounded-2xl border border-[#DCE8E8] bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111C30]">
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Total Doctors
        </p>
        <h3 className="mt-2 text-3xl font-bold">{doctors.length}</h3>
      </div>

      <div className="rounded-2xl border border-[#DCE8E8] bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111C30]">
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Active Doctors
        </p>
        <h3 className="mt-2 text-3xl font-bold text-[#0F766E] dark:text-[#20CDBB]">
          {activeDoctors.length}
        </h3>
      </div>

      <div className="rounded-2xl border border-[#DCE8E8] bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111C30]">
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Inactive Doctors
        </p>
        <h3 className="mt-2 text-3xl font-bold text-red-500">
          {doctors.length - activeDoctors.length}
        </h3>
      </div>
    </section>
        {/* Search and refresh */}
    <section className="flex flex-col gap-3 rounded-2xl border border-[#DCE8E8] bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#111C30] sm:flex-row">
      <div className="relative flex-1">
        <Search
          size={19}
          className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
        />

        <input
          type="text"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search by doctor name, specialization, email or department..."
          className={`${inputClass} pl-11`}
        />
      </div>

      <button
        onClick={() => {
          fetchDoctors();
          fetchDepartments();
        }}
        disabled={loading}
        className="flex items-center justify-center gap-2 rounded-xl border border-[#DCE8E8] px-5 py-3 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
      >
        <RefreshCw size={17} className={loading ? 'animate-spin' : ''} />
        Refresh
      </button>
    </section>
            {/* Add / Edit Doctor Form */}
    {showForm && (
      <section className="rounded-2xl border border-[#DCE8E8] bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111C30] sm:p-6">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h3 className="text-lg font-bold">
              {editingDoctor ? 'Edit Doctor' : 'Register New Doctor'}
            </h3>

            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Enter the doctor's professional and account details.
            </p>
          </div>

          <button
            onClick={closeForm}
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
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
                  placeholder="Temporary password (minimum 8 characters)"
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
              className="rounded-xl bg-[#0F766E] px-6 py-3 text-sm font-semibold text-white transition hover:bg-[#115E59] disabled:opacity-50 dark:bg-[#0F9488] dark:hover:bg-[#0F766E]"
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
              className="rounded-xl border border-[#DCE8E8] px-6 py-3 text-sm font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
          </div>
        </form>
      </section>
    )}
        
        {/* Doctors table */}
    <section className="overflow-hidden rounded-2xl border border-[#DCE8E8] bg-white shadow-sm dark:border-slate-800 dark:bg-[#111C30]">
      <div className="border-b border-[#E5EEEE] px-5 py-5 dark:border-slate-800">
        <h3 className="font-bold">All Doctors</h3>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Doctor profiles retrieved from the MediFlow database.
        </p>
      </div>

      {loading ? (
        <div className="p-12 text-center text-sm text-slate-500">
          Loading doctor records...
        </div>
      ) : error ? (
        <div className="p-8 text-center">
          <p className="text-sm font-medium text-red-500">{error}</p>
          <button
            onClick={fetchDoctors}
            className="mt-4 text-sm font-semibold text-[#0F766E] dark:text-[#20CDBB]"
          >
            Try again
          </button>
        </div>
      ) : filteredDoctors.length === 0 ? (
        <div className="p-12 text-center">
          <Stethoscope size={30} className="mx-auto text-slate-400" />

          <p className="mt-3 font-semibold">
            {search
              ? 'No matching doctors found'
              : 'No doctors registered yet'}
          </p>

          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            {search
              ? 'Try another search term.'
              : 'Add your first doctor to get started.'}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[950px] text-left text-sm">
            <thead className="bg-[#F0F7F7] text-xs uppercase tracking-wider text-slate-500 dark:bg-[#17263B] dark:text-slate-400">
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

            <tbody className="divide-y divide-[#E5EEEE] dark:divide-slate-800">
              {filteredDoctors.map((doctor) => (
                <tr
                  key={doctor._id}
                  className="transition hover:bg-[#F8FBFB] dark:hover:bg-[#17263B]"
                >
                  <td className="px-5 py-4">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#D9F2ED] font-bold text-[#0F766E] dark:bg-[#164744] dark:text-[#8FE3D5]">
                        {doctor.name?.charAt(0)?.toUpperCase() || 'D'}
                      </div>

                      <div>
                        <p className="font-semibold">{doctor.name}</p>
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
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
                          ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300'
                          : 'bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-300'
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
    className="rounded-lg p-2 text-[#0F766E] transition hover:bg-[#D9F2ED] disabled:cursor-not-allowed disabled:opacity-30 dark:text-[#8FE3D5] dark:hover:bg-[#164744]"
  >
    <Pencil size={17} />
  </button>

  {doctor.isActive === false ? (
    <button
      onClick={() => handleReactivate(doctor)}
      title="Reactivate doctor"
      className="rounded-lg p-2 text-green-600 transition hover:bg-green-50 dark:text-green-400 dark:hover:bg-green-950"
    >
      <RefreshCw size={17} />
    </button>
  ) : (
    <button
      onClick={() => handleDeactivate(doctor)}
      title="Deactivate doctor"
      className="rounded-lg p-2 text-red-500 transition hover:bg-red-50 dark:hover:bg-red-950"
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
      )}
    </section>
  </div>
);
}

export default DoctorManagement;