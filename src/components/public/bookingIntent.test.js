import test from 'node:test'
import assert from 'node:assert/strict'
import { authBookingPath, bookingIntent, patientBookingPath, validBookingDoctorId } from './bookingIntent.js'

const id = '507f1f77bcf86cd799439011'

test('doctor booking intent survives registration and login route changes', () => {
  const registration = authBookingPath(id)
  assert.equal(registration, `/auth?mode=register&book=1&doctorId=${id}`)
  const intent = bookingIntent(registration.split('?')[1])
  assert.deepEqual(intent, { requested: true, doctorId: id, invalidDoctor: false })
  assert.equal(patientBookingPath(intent), `/patient/dashboard?book=1&doctorId=${id}`)
})

test('generic booking intent selects the normal patient workflow', () => {
  assert.equal(authBookingPath(), '/auth?mode=register&book=1')
  assert.equal(patientBookingPath(bookingIntent('book=1')), '/patient/dashboard?book=1')
})

test('invalid IDs and arbitrary redirect parameters cannot become booking destinations', () => {
  assert.equal(validBookingDoctorId('../admin/dashboard'), false)
  assert.deepEqual(bookingIntent('book=1&doctorId=../admin/dashboard&next=https://evil.example'),
    { requested: true, doctorId: null, invalidDoctor: true })
  assert.equal(patientBookingPath(bookingIntent('book=1&doctorId=bad&next=/admin/dashboard')), '/patient/dashboard?book=1')
  assert.equal(bookingIntent(`doctorId=${id}`).requested, false)
})
