import { Link } from 'react-router-dom'
import { getPublicDepartment, getPublicDepartments } from './publicApi.js'
import { usePublicPreview } from './usePublicPreview.js'
import PublicDepartmentCard from './PublicDepartmentCard.jsx'
import PublicDepartmentProfile from './PublicDepartmentProfile.jsx'
import PublicDirectoryState from './PublicDirectoryState.jsx'
import ScrollReveal from './ScrollReveal.jsx'

export default function PublicDepartments() {
  const preview = usePublicPreview(getPublicDepartments, getPublicDepartment)
  return <section id="departments" aria-labelledby="public-departments-heading" className="relative isolate overflow-hidden bg-[#f7fbfa] px-5 py-20 text-mf-text dark:bg-[linear-gradient(to_bottom,#060d15,#08121d)] sm:px-8 sm:py-24">
    <div aria-hidden="true" className="pointer-events-none absolute -right-40 top-0 size-[32rem] rounded-full bg-mf-accent/5 blur-3xl" />
    <div className="relative mx-auto max-w-7xl">
      <ScrollReveal><p className="text-xs font-bold uppercase tracking-[0.2em] text-mf-accent">Departments</p><h2 id="public-departments-heading" className="mt-3 max-w-2xl text-3xl font-bold tracking-tight sm:text-4xl">Find your path to the right care.</h2><p className="mt-4 max-w-2xl leading-7 text-mf-muted">Explore active hospital departments and the specialties available through MediFlow.</p></ScrollReveal>
      <PublicDirectoryState state={preview.list} onRetry={preview.retryList} kind="departments" />
      {preview.list.status === 'ready' && preview.list.data.length > 0 && <div className="mt-9 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{preview.list.data.map((department, index) => <ScrollReveal key={department.id} delay={index * 0.06}><PublicDepartmentCard department={department} onOpen={preview.openDetail} /></ScrollReveal>)}</div>}
      {preview.list.status === 'ready' && <div className="mt-8 text-center"><Link to="/departments" className="inline-flex min-h-11 items-center rounded-xl border border-mf-accent-line px-5 text-sm font-bold text-mf-accent hover:bg-mf-accent-soft focus-visible:outline-2 focus-visible:outline-mf-accent">View All Departments</Link></div>}
      {preview.selectedId && <PublicDepartmentProfile detail={preview.detail} onClose={preview.closeDetail} onRetry={preview.retryDetail} />}
    </div>
  </section>
}
