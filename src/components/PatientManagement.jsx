
import { useEffect, useState } from 'react';
import {
  Search,
  Plus,
  Users,
  Pencil,
  Trash2,
  X,
  UserRound,
  RefreshCw,
} from 'lucide-react';

import { useAuth } from '../context/AuthContext.jsx';

const API_URL = 'http://localhost:5001/api/patients';

const emptyForm = {
  name: '',
  age: '',
  gender: 'Male',
  phone: '',
};

function PatientManagement() {
  const { token } = useAuth();

  const [patients, setPatients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingPatient, setEditingPatient] = useState(null);
  const [formData, setFormData] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  async function fetchPatients() {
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
        throw new Error(result.message || 'Failed to fetch patients');
      }

      setPatients(result.data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (token) {
      fetchPatients();
    }
  }, [token]);

  function openAddForm() {
    setEditingPatient(null);
    setFormData(emptyForm);
    setMessage('');
    setShowForm(true);
  }

  function openEditForm(patient) {
    setEditingPatient(patient);
    setFormData({
      name: patient.name,
      age: String(patient.age),
      gender: patient.gender,
      phone: patient.phone,
    });
    setMessage('');
    setShowForm(true);
  }

  function closeForm() {
    setShowForm(false);
    setEditingPatient(null);
    setFormData(emptyForm);
  }

  async function handleSubmit(event) {
    event.preventDefault();

    setSaving(true);
    setMessage('');

    const isEditing = Boolean(editingPatient);

    try {
      const response = await fetch(
        isEditing ? `${API_URL}/${editingPatient._id}` : API_URL,
        {
          method: isEditing ? 'PUT' : 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            ...formData,
            age: Number(formData.age),
          }),
        }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.message || `Failed to ${isEditing ? 'update' : 'register'} patient`
        );
      }

      setMessage(
        isEditing
          ? 'Patient updated successfully!'
          : 'Patient registered successfully!'
      );

      closeForm();
      await fetchPatients();
    } catch (err) {
      setMessage(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(patient) {
    const confirmed = window.confirm(
      `Are you sure you want to delete ${patient.name}?`
    );

    if (!confirmed) return;

    setMessage('');

    try {
      const response = await fetch(`${API_URL}/${patient._id}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.message || 'Failed to delete patient');
      }

      setPatients((current) =>
        current.filter((item) => item._id !== patient._id)
      );

      setMessage('Patient deleted successfully!');
    } catch (err) {
      setMessage(err.message);
    }
  }

  const filteredPatients = patients.filter((patient) => {
    const query = search.toLowerCase();

    return (
      patient.name?.toLowerCase().includes(query) ||
      patient.phone?.toLowerCase().includes(query) ||
      patient.gender?.toLowerCase().includes(query)
    );
  });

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
            Patient Management
          </h2>

          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            Register, view and manage hospital patient records.
          </p>
        </div>

        <button
          onClick={openAddForm}
          className="flex items-center justify-center gap-2 rounded-xl bg-[#0F766E] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#115E59] dark:bg-[#0F9488] dark:hover:bg-[#0F766E]"
        >
          <Plus size={19} />
          Add Patient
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
      <section className="grid gap-4 sm:grid-cols-2">
        <div className="flex items-center justify-between rounded-2xl border border-[#DCE8E8] bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111C30]">
          <div>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Total registered patients
            </p>
            <h3 className="mt-2 text-3xl font-bold">{patients.length}</h3>
          </div>

          <div className="rounded-xl bg-[#D9F2ED] p-3 text-[#0F766E] dark:bg-[#164744] dark:text-[#8FE3D5]">
            <Users size={23} />
          </div>
        </div>

        <div className="flex items-center justify-between rounded-2xl border border-[#DCE8E8] bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111C30]">
          <div>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Currently displayed
            </p>
            <h3 className="mt-2 text-3xl font-bold">
              {filteredPatients.length}
            </h3>
          </div>

          <div className="rounded-xl bg-blue-100 p-3 text-blue-700 dark:bg-blue-950 dark:text-blue-300">
            <UserRound size={23} />
          </div>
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
            placeholder="Search by patient name, phone or gender..."
            className={`${inputClass} pl-11`}
          />
        </div>

        <button
          onClick={fetchPatients}
          disabled={loading}
          className="flex items-center justify-center gap-2 rounded-xl border border-[#DCE8E8] px-5 py-3 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <RefreshCw size={17} className={loading ? 'animate-spin' : ''} />
          Refresh
        </button>
      </section>

      {/* Add / Edit form */}
      {showForm && (
        <section className="rounded-2xl border border-[#DCE8E8] bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111C30] sm:p-6">
          <div className="mb-6 flex items-center justify-between">
            <div>
              <h3 className="text-lg font-bold">
                {editingPatient ? 'Edit Patient' : 'Register New Patient'}
              </h3>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Enter the patient's details below.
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
                placeholder="Patient name"
                value={formData.name}
                onChange={(event) =>
                  setFormData({ ...formData, name: event.target.value })
                }
                required
                className={inputClass}
              />

              <input
                type="number"
                placeholder="Age"
                min="0"
                value={formData.age}
                onChange={(event) =>
                  setFormData({ ...formData, age: event.target.value })
                }
                required
                className={inputClass}
              />

              <select
                value={formData.gender}
                onChange={(event) =>
                  setFormData({ ...formData, gender: event.target.value })
                }
                className={inputClass}
              >
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Other</option>
              </select>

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
            </div>

            <div className="mt-6 flex flex-col gap-3 sm:flex-row">
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-[#0F766E] px-6 py-3 text-sm font-semibold text-white transition hover:bg-[#115E59] disabled:opacity-50 dark:bg-[#0F9488] dark:hover:bg-[#0F766E]"
              >
                {saving
                  ? 'Saving...'
                  : editingPatient
                    ? 'Save Changes'
                    : 'Register Patient'}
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

      {/* Patient table */}
      <section className="overflow-hidden rounded-2xl border border-[#DCE8E8] bg-white shadow-sm dark:border-slate-800 dark:bg-[#111C30]">
        <div className="border-b border-[#E5EEEE] px-5 py-5 dark:border-slate-800">
          <h3 className="font-bold">All Patients</h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Patient records retrieved from the MediFlow database.
          </p>
        </div>

        {loading ? (
          <div className="p-12 text-center text-sm text-slate-500">
            Loading patient records...
          </div>
        ) : error ? (
          <div className="p-8 text-center">
            <p className="text-sm font-medium text-red-500">{error}</p>
            <button
              onClick={fetchPatients}
              className="mt-4 text-sm font-semibold text-[#0F766E] dark:text-[#20CDBB]"
            >
              Try again
            </button>
          </div>
        ) : filteredPatients.length === 0 ? (
          <div className="p-12 text-center">
            <Users size={30} className="mx-auto text-slate-400" />
            <p className="mt-3 font-semibold">
              {search ? 'No matching patients found' : 'No patients registered yet'}
            </p>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              {search
                ? 'Try another search term.'
                : 'Register your first patient to get started.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[650px] text-left text-sm">
              <thead className="bg-[#F0F7F7] text-xs uppercase tracking-wider text-slate-500 dark:bg-[#17263B] dark:text-slate-400">
                <tr>
                  <th className="px-5 py-4 font-semibold">Patient</th>
                  <th className="px-5 py-4 font-semibold">Age</th>
                  <th className="px-5 py-4 font-semibold">Gender</th>
                  <th className="px-5 py-4 font-semibold">Phone</th>
                  <th className="px-5 py-4 text-right font-semibold">Actions</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-[#E5EEEE] dark:divide-slate-800">
                {filteredPatients.map((patient) => (
                  <tr
                    key={patient._id}
                    className="transition hover:bg-[#F8FBFB] dark:hover:bg-[#17263B]"
                  >
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#D9F2ED] font-bold text-[#0F766E] dark:bg-[#164744] dark:text-[#8FE3D5]">
                          {patient.name?.charAt(0)?.toUpperCase() || 'P'}
                        </div>

                        <span className="font-semibold">
                          {patient.name}
                        </span>
                      </div>
                    </td>

                    <td className="px-5 py-4">{patient.age}</td>
                    <td className="px-5 py-4">{patient.gender}</td>
                    <td className="px-5 py-4">{patient.phone}</td>

                    <td className="px-5 py-4">
                      <div className="flex justify-end gap-2">
                        <button
                          onClick={() => openEditForm(patient)}
                          title="Edit patient"
                          className="rounded-lg p-2 text-[#0F766E] transition hover:bg-[#D9F2ED] dark:text-[#8FE3D5] dark:hover:bg-[#164744]"
                        >
                          <Pencil size={17} />
                        </button>

                        <button
                          onClick={() => handleDelete(patient)}
                          title="Delete patient"
                          className="rounded-lg p-2 text-red-500 transition hover:bg-red-50 dark:hover:bg-red-950"
                        >
                          <Trash2 size={17} />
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
    </div>
  );
}

export default PatientManagement;
