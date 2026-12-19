import { Link } from 'react-router-dom'
import usePublicBookingPath from './usePublicBookingPath.js'

export default function PublicBookingLink({ doctorId, children, className = '', onClick }) {
  const to = usePublicBookingPath(doctorId)
  return <Link to={to} onClick={onClick} className={className}>{children}</Link>
}
