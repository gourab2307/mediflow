import { useAuth } from '../../context/AuthContext.jsx'
import { authBookingPath, patientBookingPath, validBookingDoctorId } from './bookingIntent.js'

export default function usePublicBookingPath(doctorId) {
  const { user, isAuthenticated } = useAuth()
  const selected = validBookingDoctorId(doctorId) ? doctorId : null
  return isAuthenticated && user?.role === 'patient'
    ? patientBookingPath({ doctorId: selected }) : authBookingPath(selected)
}
