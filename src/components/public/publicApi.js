import { API_BASE_URL } from '../../api/config.js';
const API_BASE = API_BASE_URL + '/api/public'
const MAX_RESPONSE_BYTES = 1_000_000
const RECOVERY_MS = 90_000
const ATTEMPT_MS = 30_000
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000]

export class PublicApiError extends Error {
  constructor(message, status = 0) { super(message); this.name = 'PublicApiError'; this.status = status }
}

function queryString(filters, allowed) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters ?? {})) {
    if (!allowed.includes(key)) throw new PublicApiError('Unsupported directory filter.')
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  return params.size ? `?${params}` : ''
}

async function readResponse(path, signal) {
  let response
  response = await fetch(`${API_BASE}${path}`, { method: 'GET', headers: { Accept: 'application/json' }, signal })
  if (!response.ok) throw new PublicApiError(response.status >= 500 ? 'Directory is temporarily unavailable. Please retry.' : 'Directory request could not be completed.', response.status)
  const length = Number(response.headers.get('content-length'))
  if (Number.isFinite(length) && length > MAX_RESPONSE_BYTES) throw new PublicApiError('Directory response is too large.')
  const text = await response.text()
  if (text.length > MAX_RESPONSE_BYTES) throw new PublicApiError('Directory response is too large.')
  let body
  try { body = JSON.parse(text) } catch { throw new PublicApiError('Invalid directory response.') }
  if (body?.success !== true) throw new PublicApiError('Invalid directory response.')
  return body
}

function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return }
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve() }, ms)
    function onAbort() { clearTimeout(timer); reject(signal.reason) }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

async function request(path, signal) {
  const deadline = AbortSignal.timeout(RECOVERY_MS)
  const overall = signal ? AbortSignal.any([signal, deadline]) : deadline
  for (let attempt = 0; ; attempt += 1) {
    overall.throwIfAborted()
    const timeout = AbortSignal.timeout(ATTEMPT_MS)
    const combined = AbortSignal.any([overall, timeout])
    try { return await readResponse(path, combined) }
    catch (error) {
      if (signal?.aborted) throw signal.reason ?? error
      if (deadline.aborted) throw new PublicApiError('Directory is taking too long. Please retry.')
      const retryable = timeout.aborted || !(error instanceof PublicApiError) || [502, 503, 504].includes(error.status)
      if (!retryable) throw error
      const delay = RETRY_DELAYS_MS[attempt]
      if (delay === undefined) throw new PublicApiError('Directory is temporarily unavailable. Please retry.')
      try { await pause(delay, overall) }
      catch (reason) {
        if (signal?.aborted) throw signal.reason ?? reason
        throw new PublicApiError('Directory is taking too long. Please retry.')
      }
    }
  }
}

function list(body) {
  if (!Array.isArray(body.data) || !Number.isSafeInteger(body.total) || body.total < 0 ||
    !Number.isSafeInteger(body.page) || !Number.isSafeInteger(body.limit) || !Number.isSafeInteger(body.totalPages)) {
    throw new PublicApiError('Invalid directory response.')
  }
  return body
}
const object = (value) => value && typeof value === 'object' && !Array.isArray(value)
const text = (value) => typeof value === 'string'
const id = (value) => text(value) && /^[a-f\d]{24}$/i.test(value)
const department = (value) => object(value) && id(value.id) && text(value.name) && text(value.description)
const doctor = (value) => object(value) && id(value.id) && text(value.name) && text(value.specialization) &&
  text(value.qualification) && Number.isFinite(value.experience) && Number.isFinite(value.consultationFee) &&
  object(value.department) && id(value.department.id) && text(value.department.name) &&
  ['Available', 'Unavailable'].includes(value.availabilityStatus) && text(value.bio)

export async function getPublicOverview(signal) {
  const body = await request('/overview', signal)
  const value = body.data
  if (!object(value) || !object(value.hospital) || !['name', 'address', 'phone', 'email'].every((key) => text(value.hospital[key])) ||
    !object(value.counts) || !['activeDepartments', 'activeDoctors', 'availableDoctors'].every((key) => Number.isSafeInteger(value.counts[key]) && value.counts[key] >= 0)) {
    throw new PublicApiError('Invalid overview response.')
  }
  return value
}
export async function getPublicDoctors(filters = {}, signal) {
  const body = list(await request('/doctors' + queryString(filters, ['page', 'limit', 'search', 'departmentId', 'availabilityStatus']), signal))
  if (!body.data.every(doctor)) throw new PublicApiError('Invalid doctor response.')
  return body
}
export async function getPublicDoctor(idValue, signal) {
  if (!id(idValue)) throw new PublicApiError('Invalid doctor ID.')
  const body = await request(`/doctors/${encodeURIComponent(idValue)}`, signal)
  if (!doctor(body.data)) throw new PublicApiError('Invalid doctor response.')
  return body.data
}
export async function getPublicDepartments(filters = {}, signal) {
  const body = list(await request('/departments' + queryString(filters, ['page', 'limit', 'search']), signal))
  if (!body.data.every(department)) throw new PublicApiError('Invalid department response.')
  return body
}
export async function getPublicDepartment(idValue, signal) {
  if (!id(idValue)) throw new PublicApiError('Invalid department ID.')
  const body = await request(`/departments/${encodeURIComponent(idValue)}`, signal)
  if (!department(body.data)) throw new PublicApiError('Invalid department response.')
  return body.data
}
