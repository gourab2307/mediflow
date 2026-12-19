import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { DepartmentIcon } from './PublicDepartmentCard.jsx'
import PublicProfileDialog from './PublicProfileDialog.jsx'

export default function PublicDepartmentProfile({ detail, onClose, onRetry }) {
  return <PublicProfileDialog title="Department details" detail={detail} onClose={onClose} onRetry={onRetry}>{(department) => <><div className="flex size-14 items-center justify-center rounded-2xl bg-mf-accent-soft text-mf-accent"><DepartmentIcon name={department.name} size={26} /></div><h3 className="mt-5 text-2xl font-bold">{department.name}</h3>{department.description && <p className="mt-4 whitespace-pre-wrap text-sm leading-7 text-mf-muted">{department.description}</p>}<Link to={`/doctors?departmentId=${encodeURIComponent(department.id)}`} className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-xl bg-mf-accent px-5 py-2 font-semibold text-mf-on-accent">View Doctors <ArrowRight size={17} aria-hidden="true" /></Link></>}</PublicProfileDialog>
}
