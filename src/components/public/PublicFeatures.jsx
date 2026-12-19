import { CalendarDays, CreditCard, FileHeart, LayoutDashboard, Pill, ShieldCheck } from 'lucide-react'
import FeatureIllustration from './FeatureIllustration.jsx'
import PublicDiscoveryCard from './PublicDiscoveryCard.jsx'
import ScrollReveal from './ScrollReveal.jsx'

const features = [
  { kind: 'booking', icon: CalendarDays, title: 'Appointments, made clearer.', description: 'Discover doctors, review real available slots after sign-in, and request a visit from your patient account.', span: 'sm:col-span-2 lg:col-span-7' },
  { kind: 'records', icon: FileHeart, title: 'Records you can access.', description: 'View medical records only after your doctor explicitly releases them.', span: 'lg:col-span-5' },
  { kind: 'prescriptions', icon: Pill, title: 'Prescriptions in one place.', description: 'Read and download prescriptions included in released medical records.', span: 'lg:col-span-5' },
  { kind: 'billing', icon: CreditCard, title: 'Billing and receipts.', description: 'Review invoices, payment history, and downloadable receipts. Payments are recorded by the hospital.', span: 'lg:col-span-7' },
  { kind: 'dashboard', icon: LayoutDashboard, title: 'Your care dashboard.', description: 'See your appointments and released information in one authenticated workspace.', span: 'lg:col-span-6' },
  { kind: 'privacy', icon: ShieldCheck, title: 'Access built around you.', description: 'Patient, doctor, and administrator roles each see the information appropriate to their work.', span: 'lg:col-span-6' },
]

export default function PublicFeatures() {
  return <section id="features" aria-labelledby="public-features-heading" className="relative isolate overflow-hidden bg-[#f7fbfa] px-5 py-20 text-mf-text dark:bg-[#060d15] sm:px-8 sm:py-24">
    <div aria-hidden="true" className="pointer-events-none absolute -left-52 top-24 size-[38rem] rounded-full bg-mf-accent/5 blur-3xl" />
    <div className="relative mx-auto max-w-7xl">
      <ScrollReveal><p className="text-center text-xs font-bold uppercase tracking-[0.2em] text-mf-accent">One connected experience</p><h2 id="public-features-heading" className="mx-auto mt-3 max-w-3xl text-center text-3xl font-bold tracking-tight sm:text-4xl">Care that feels organized from the first step.</h2><p className="mx-auto mt-4 max-w-2xl text-center leading-7 text-mf-muted">Real patient workflows in one calm, secure place.</p></ScrollReveal>
      <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-12">{features.map((feature, index) => { const Icon = feature.icon; return <ScrollReveal key={feature.kind} delay={Math.min(index, 3) * 0.07} className={feature.span}><PublicDiscoveryCard className="min-h-[20rem] sm:min-h-[21rem]"><div className="flex items-center justify-between"><span className="flex size-12 items-center justify-center rounded-2xl border border-mf-accent-line bg-mf-accent-soft text-mf-accent transition-colors group-hover:bg-mf-accent group-hover:text-mf-on-accent"><Icon size={23} aria-hidden="true" /></span><span className="text-xs font-semibold text-mf-muted">0{index + 1}</span></div><h3 className="mt-5 text-xl font-bold tracking-tight text-mf-text sm:text-2xl">{feature.title}</h3><p className="mt-3 max-w-lg text-sm leading-7 text-mf-muted">{feature.description}</p><div className="mt-auto"><FeatureIllustration kind={feature.kind} /></div></PublicDiscoveryCard></ScrollReveal> })}</div>
    </div>
  </section>
}
