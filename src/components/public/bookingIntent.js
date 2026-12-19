export const validBookingDoctorId = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value)

export function bookingIntent(search) {
  const params = new URLSearchParams(search)
  const doctorId = params.get('doctorId')
  return { requested: params.get('book') === '1', doctorId: validBookingDoctorId(doctorId) ? doctorId : null,
    invalidDoctor: params.has('doctorId') && !validBookingDoctorId(doctorId) }
}

export function patientBookingPath(intent) {
  const params = new URLSearchParams({ book: '1' })
  if (intent.doctorId) params.set('doctorId', intent.doctorId)
  return `/patient/dashboard?${params}`
}

export function authBookingPath(doctorId, register = true) {
  const params = new URLSearchParams()
  if (register) params.set('mode', 'register')
  params.set('book', '1')
  if (validBookingDoctorId(doctorId)) params.set('doctorId', doctorId)
  return `/auth?${params}`
}
