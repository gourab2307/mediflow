import { API_BASE_URL } from '../../api/config.js';
const API_BASE = API_BASE_URL + '/api/public'
const MAX_RESPONSE_BYTES = 1_000_000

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

async function request(path, signal) {
  const timeout = AbortSignal.timeout(10000)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  let response
  try { response = await fetch(`${API_BASE}${path}`, { method: 'GET', headers: { Accept: 'application/json' }, signal: combined }) }
  catch (error) {
    if (signal?.aborted) throw error
    throw new PublicApiError('Unable to reach the directory. Please retry.')
  }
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
