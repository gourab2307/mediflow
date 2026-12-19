import { ArrowRight } from 'lucide-react'
import PublicDiscoveryCard from './PublicDiscoveryCard.jsx'
import PublicBookingLink from './PublicBookingLink.jsx'
import { doctorFee, doctorInitials } from './doctorPresentation.js'

export function DoctorIdentity({ doctor, large = false }) {
  return <div className="flex min-w-0 items-center gap-4"><span aria-hidden="true" className={`flex shrink-0 items-center justify-center rounded-2xl border border-mf-accent-line bg-mf-accent-soft font-bold text-mf-accent ${large ? 'size-16 text-xl' : 'size-14 text-lg'}`}>{doctorInitials(doctor.name)}</span><div className="min-w-0"><h3 className={`${large ? 'text-2xl' : 'text-lg'} truncate font-bold text-mf-text`}>{doctor.name}</h3><p className="truncate text-sm text-mf-muted">{doctor.specialization}</p></div></div>
}

export function DoctorStatus({ status }) {
  return <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${status === 'Available' ? 'bg-mf-success-soft text-mf-success' : 'bg-mf-soft text-mf-muted'}`}><span aria-hidden="true" className={`size-1.5 rounded-full ${status === 'Available' ? 'bg-mf-success' : 'bg-mf-muted'}`} />{status}</span>
}

export default function PublicDoctorCard({ doctor, onOpen }) {
  return <PublicDiscoveryCard><DoctorIdentity doctor={doctor} /><div className="mt-5 flex flex-wrap items-center gap-2"><DoctorStatus status={doctor.availabilityStatus} /><span className="rounded-full bg-mf-soft px-2.5 py-1 text-xs font-semibold text-mf-muted">{doctor.department.name}</span></div><dl className="mt-5 grid grid-cols-2 gap-3 text-sm"><div><dt className="text-mf-muted">Qualification</dt><dd className="mt-1 font-semibold text-mf-text">{doctor.qualification}</dd></div><div><dt className="text-mf-muted">Experience</dt><dd className="mt-1 font-semibold text-mf-text">{doctor.experience} {doctor.experience === 1 ? 'year' : 'years'}</dd></div><div className="col-span-2"><dt className="text-mf-muted">Consultation fee</dt><dd className="mt-1 font-semibold tabular-nums text-mf-text">{doctorFee(doctor.consultationFee)}</dd></div></dl><div className="mt-auto flex flex-wrap items-center gap-4 pt-6"><button type="button" onClick={() => onOpen(doctor.id)} className="inline-flex min-h-10 items-center gap-2 rounded-lg text-sm font-bold text-mf-accent focus-visible:outline-2 focus-visible:outline-mf-accent">View profile <ArrowRight size={16} aria-hidden="true" /></button>{doctor.availabilityStatus === 'Available' && <PublicBookingLink doctorId={doctor.id} className="inline-flex min-h-10 items-center rounded-lg text-sm font-bold text-mf-text hover:text-mf-accent focus-visible:outline-2 focus-visible:outline-mf-accent">Book Appointment</PublicBookingLink>}</div></PublicDiscoveryCard>
}
