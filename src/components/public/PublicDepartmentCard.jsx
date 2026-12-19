import { ArrowRight, Activity, Baby, Bone, Brain, Building2, HeartPulse, Stethoscope, Eye, Ear, Sparkles } from 'lucide-react'
import { Link } from 'react-router-dom'
import PublicDiscoveryCard from './PublicDiscoveryCard.jsx'

const specialtyIcons = [
  [/cardio|heart/i, HeartPulse], [/neuro|brain/i, Brain], [/pediatric|child/i, Baby],
  [/orthop|bone/i, Bone], [/ophthalm|eye/i, Eye], [/ent|otolaryng/i, Ear],
  [/dermat|skin/i, Sparkles], [/general|internal medicine/i, Stethoscope], [/emergen/i, Activity],
]

export function DepartmentIcon({ name, size = 25 }) {
  const Icon = specialtyIcons.find(([pattern]) => pattern.test(name))?.[1] ?? Building2
  return <Icon size={size} aria-hidden="true" />
}

export default function PublicDepartmentCard({ department, onOpen }) {
  return <PublicDiscoveryCard><span className="flex size-14 items-center justify-center rounded-2xl border border-mf-accent-line bg-mf-accent-soft text-mf-accent transition-colors group-hover:bg-mf-accent group-hover:text-mf-on-accent"><DepartmentIcon name={department.name} /></span><h3 className="mt-6 text-xl font-bold text-mf-text">{department.name}</h3>{department.description && <p className="mt-3 line-clamp-3 text-sm leading-6 text-mf-muted">{department.description}</p>}<div className="mt-auto flex flex-wrap items-center gap-x-5 gap-y-3 pt-6"><button type="button" onClick={() => onOpen(department.id)} className="inline-flex min-h-10 items-center gap-2 rounded-lg text-sm font-bold text-mf-accent focus-visible:outline-2 focus-visible:outline-mf-accent">View department <ArrowRight size={16} aria-hidden="true" /></button><Link to={`/doctors?departmentId=${encodeURIComponent(department.id)}`} className="inline-flex min-h-10 items-center gap-2 rounded-lg text-sm font-semibold text-mf-text hover:text-mf-accent focus-visible:outline-2 focus-visible:outline-mf-accent">View doctors</Link></div></PublicDiscoveryCard>
}
