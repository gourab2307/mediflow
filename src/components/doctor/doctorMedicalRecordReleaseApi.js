import { API_BASE_URL } from '../../api/config.js';
const ROOT = API_BASE_URL + '/api/doctor/consultations/';
const ID = /^[a-f\d]{24}$/i;
export class DoctorReleaseError extends Error {
  constructor(message, status = 0, uncertain = false) { super(message); this.status = status; this.uncertain = uncertain; }
}
export function releaseEligible(appointment, consultation) {
  return appointment?.status === 'Completed' && consultation?.status === 'Finalized';
}
export function releasePreview(data) {
  const preview = data?.preview;
  if (!preview || typeof preview.diagnosis !== 'string' ||
    typeof preview.treatmentRecommendations !== 'string' || !Array.isArray(preview.prescriptions) ||
    !preview.prescriptions.every((item) => typeof item.medicineName === 'string' &&
      typeof item.dosage === 'string' && typeof item.frequency === 'string' &&
      typeof item.duration === 'string')) {
    throw new DoctorReleaseError('Patient-facing preview is incomplete. Retry.');
  }
  return { diagnosis: preview.diagnosis, treatmentRecommendations: preview.treatmentRecommendations,
    prescriptions: preview.prescriptions.map((item) => ({ medicineName: item.medicineName,
      dosage: item.dosage, frequency: item.frequency, duration: item.duration,
      route: typeof item.route === 'string' ? item.route : '',
      instructions: typeof item.instructions === 'string' ? item.instructions : '' })),
    followUpDate: typeof preview.followUpDate === 'string' ? preview.followUpDate : null };
}
export function validRelease(data, appointmentId) {
  return data?.appointmentId === appointmentId && typeof data.consultationId === 'string'
    && typeof data.released === 'boolean'
    && (data.released ? typeof data.releaseId === 'string' && Number.isFinite(Date.parse(data.releasedAt))
      : data.releaseId === null && data.releasedAt === null);
}
export function releasePayload(confirmed) {
  if (confirmed !== true) throw new DoctorReleaseError('Confirm release before sharing the record.', 400);
  return { confirmRelease: true };
}
export function releaseGate() {
  let busy = false;
  return { get busy() { return busy; }, async run(operation) {
    if (busy) return null;
    busy = true;
    try { return await operation(); } finally { busy = false; }
  } };
}
async function request(appointmentId, token, signal, method) {
  if (!ID.test(appointmentId)) throw new DoctorReleaseError('Invalid appointment.', 400);
  signal?.throwIfAborted();
  let response;
  try {
    response = await fetch(ROOT + appointmentId + '/release', { method,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json',
        ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}) },
      cache: 'no-store', ...(method === 'POST' ? { body: JSON.stringify(releasePayload(true)) } : {}),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000) });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new DoctorReleaseError(method === 'POST'
      ? 'Release outcome is unknown. Verify the server status before trying again.'
      : 'Could not load release status. Retry.', 0, method === 'POST');
  }
  signal?.throwIfAborted();
  if (!response.ok) {
    const message = response.status === 401 ? 'Your session expired. Sign in again.'
      : response.status === 403 ? 'Doctor access is unavailable.'
        : response.status === 404 ? 'This appointment is not assigned to you.'
          : response.status === 409 ? 'Release eligibility or status changed. Verify the current record.'
            : method === 'POST' ? 'Release outcome is unknown. Verify the server status before trying again.'
              : 'Could not load release status. Retry.';
    throw new DoctorReleaseError(message, response.status, method === 'POST' && response.status >= 500);
  }
  let body;
  try { body = await response.json(); } catch {
    signal?.throwIfAborted();
    throw new DoctorReleaseError(method === 'POST'
      ? 'Release outcome is unknown. Verify the server status before trying again.'
      : 'Release status could not be read. Retry.', 0, method === 'POST');
  }
  signal?.throwIfAborted();
  if (body?.success !== true || !validRelease(body.data, appointmentId)) {
    throw new DoctorReleaseError(method === 'POST'
      ? 'Release outcome is unknown. Verify the server status before trying again.'
      : 'Release status is incomplete. Retry.', 0, method === 'POST');
  }
  return { appointmentId: body.data.appointmentId, consultationId: body.data.consultationId,
    released: body.data.released, releaseId: body.data.releaseId, releasedAt: body.data.releasedAt,
    preview: releasePreview(body.data) };
}
export const doctorReleaseRead = (appointmentId, token, signal) => request(appointmentId, token, signal, 'GET');
export const doctorReleaseSubmit = (appointmentId, token) => request(appointmentId, token, null, 'POST');
