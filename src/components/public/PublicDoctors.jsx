import { ArrowRight, Stethoscope } from 'lucide-react'
import { Link } from 'react-router-dom'
import { getPublicDoctor, getPublicDoctors } from './publicApi.js'
import { usePublicPreview } from './usePublicPreview.js'
import PublicDoctorCard from './PublicDoctorCard.jsx'
import PublicDoctorProfile from './PublicDoctorProfile.jsx'
import PublicDirectoryState from './PublicDirectoryState.jsx'
import ScrollReveal from './ScrollReveal.jsx'

export default function PublicDoctors() {
  const preview = usePublicPreview(getPublicDoctors, getPublicDoctor)
  return <section id="doctors" aria-labelledby="public-doctors-heading" className="relative isolate overflow-hidden bg-[#f7fbfa] px-5 py-20 text-mf-text dark:bg-[linear-gradient(to_bottom,#08121d,#060d15)] sm:px-8 sm:py-24">
    <div aria-hidden="true" className="pointer-events-none absolute -left-40 top-0 size-[32rem] rounded-full bg-cyan-400/5 blur-3xl" />
    <div className="relative mx-auto max-w-7xl">
      <ScrollReveal><p className="text-xs font-bold uppercase tracking-[0.2em] text-mf-accent">Doctors</p><h2 id="public-doctors-heading" className="mt-3 max-w-2xl text-3xl font-bold tracking-tight sm:text-4xl">Meet the people behind the care.</h2><p className="mt-4 max-w-2xl leading-7 text-mf-muted">Browse active doctor profiles. Availability describes a doctor’s booking status; open appointment times are checked after sign-in.</p></ScrollReveal>
      <PublicDirectoryState state={preview.list} onRetry={preview.retryList} kind="doctors" />
      {preview.list.status === 'ready' && preview.list.data.length > 0 && <div className="mt-9 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{preview.list.data.map((doctor, index) => <ScrollReveal key={doctor.id} delay={index * 0.06}><PublicDoctorCard doctor={doctor} onOpen={preview.openDetail} /></ScrollReveal>)}</div>}
      {preview.selectedId && <PublicDoctorProfile detail={preview.detail} onClose={preview.closeDetail} onRetry={preview.retryDetail} />}
      <Link to="/doctors" className="mt-8 inline-flex items-center gap-2 rounded-xl border border-mf-accent-line bg-mf-surface/85 px-5 py-3 text-sm font-bold text-mf-accent hover:bg-mf-accent-soft focus-visible:outline-2 focus-visible:outline-mf-accent">View All Doctors <ArrowRight size={17} aria-hidden="true" /></Link>
      <div className="mt-8 flex items-center gap-2 text-sm text-mf-muted"><Stethoscope size={17} className="shrink-0 text-mf-accent" aria-hidden="true" />Doctor status does not guarantee an open appointment slot.</div>
    </div>
  </section>
}
