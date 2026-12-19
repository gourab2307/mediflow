import { ArrowUpRight, FileHeart, HeartPulse, ShieldCheck } from 'lucide-react'
import ScrollReveal from './ScrollReveal.jsx'

const points = [
  { icon: HeartPulse, title: 'A connected patient journey', detail: 'Discover doctors, request appointments, and manage your visits.' },
  { icon: FileHeart, title: 'Released care information', detail: 'Access medical records and prescriptions after your doctor releases them.' },
  { icon: ShieldCheck, title: 'Purposeful access', detail: 'Separate workspaces for patients, doctors, and administrators.' },
]

export default function PublicAbout() {
  return <section id="about" aria-labelledby="public-about-heading" className="relative isolate overflow-hidden bg-[#f7fbfa] px-5 py-20 text-mf-text dark:bg-[linear-gradient(to_bottom,#060d15,#08121d)] sm:px-8 sm:py-24">
    <div aria-hidden="true" className="pointer-events-none absolute -right-44 top-10 size-[32rem] rounded-full bg-mf-accent/5 blur-3xl" />
    <div className="relative mx-auto grid max-w-7xl items-center gap-10 lg:grid-cols-[1.1fr_.9fr] lg:gap-16">
      <ScrollReveal><div className="rounded-[2rem] border border-mf-border bg-mf-surface/75 p-7 shadow-[var(--shadow-md)] backdrop-blur-xl sm:p-10"><span className="flex size-13 items-center justify-center rounded-2xl border border-mf-accent-line bg-mf-accent-soft text-mf-accent"><HeartPulse size={27} aria-hidden="true" /></span><p className="mt-7 text-xs font-bold uppercase tracking-[0.2em] text-mf-accent">About MediFlow</p><h2 id="public-about-heading" className="mt-3 max-w-xl text-3xl font-bold leading-tight tracking-tight sm:text-4xl">A calmer way to stay connected to care.</h2><p className="mt-5 max-w-xl text-base leading-8 text-mf-muted">MediFlow is a full-stack healthcare workflow project. Patients can discover doctors, request appointments, view explicitly released clinical records and prescriptions, and review invoices and receipts. Doctors and administrators have dedicated workspaces for their responsibilities.</p><a href="#features" className="mt-7 inline-flex items-center gap-2 rounded-lg font-semibold text-mf-accent hover:underline focus-visible:outline-2 focus-visible:outline-mf-accent">Explore the features <ArrowUpRight size={18} aria-hidden="true" /></a></div></ScrollReveal>
      <div className="space-y-4">{points.map(({ icon: Icon, title, detail }, index) => <ScrollReveal key={title} delay={index * 0.08}><div className="group flex gap-4 rounded-2xl border border-mf-border bg-mf-surface/65 p-5 transition-[border-color,box-shadow] hover:border-mf-accent-line hover:shadow-[var(--shadow-sm)] motion-reduce:transition-none"><span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-mf-accent-soft text-mf-accent transition-colors group-hover:bg-mf-accent group-hover:text-mf-on-accent"><Icon size={21} aria-hidden="true" /></span><div><h3 className="font-bold text-mf-text">{title}</h3><p className="mt-1 text-sm leading-6 text-mf-muted">{detail}</p></div></div></ScrollReveal>)}</div>
    </div>
  </section>
}
