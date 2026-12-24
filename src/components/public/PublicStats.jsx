import { motion, useMotionTemplate, useMotionValue, useSpring } from 'motion/react'
import { Building2, RotateCcw, Stethoscope, UserRoundCheck } from 'lucide-react'
import { usePublicOverview } from './publicOverviewContext.js'
import { usePointerEffects } from './usePointerEffects.js'
import AnimatedCounter from './AnimatedCounter.jsx'
import ScrollReveal from './ScrollReveal.jsx'
import ConnectingMessage from './ConnectingMessage.jsx'

const metrics = [
  { key: 'activeDoctors', label: 'Active doctors', detail: 'Across active departments', icon: Stethoscope },
  { key: 'activeDepartments', label: 'Active departments', detail: 'Specialties currently listed', icon: Building2 },
  { key: 'availableDoctors', label: 'Doctors marked available', detail: 'Status only; appointment slots may vary', icon: UserRoundCheck },
]

function StatCard({ metric, value, index }) {
  const pointerEnabled = usePointerEffects()
  const x = useMotionValue(160)
  const y = useMotionValue(80)
  const softX = useSpring(x, { stiffness: 140, damping: 28 })
  const softY = useSpring(y, { stiffness: 140, damping: 28 })
  const glow = useMotionTemplate`radial-gradient(190px circle at ${softX}px ${softY}px, rgba(56, 169, 232, 0.14), transparent 75%)`
  const Icon = metric.icon
  const move = (event) => {
    if (!pointerEnabled) return
    const rect = event.currentTarget.getBoundingClientRect()
    x.set(event.clientX - rect.left)
    y.set(event.clientY - rect.top)
  }
  return <ScrollReveal delay={index * 0.09} className="h-full">
    <article onPointerMove={move} className="group relative h-full overflow-hidden rounded-3xl border border-mf-border/80 bg-mf-surface/75 p-6 text-left shadow-[var(--shadow-sm)] backdrop-blur-lg transition-[transform,border-color,box-shadow] duration-200 hover:-translate-y-1 hover:border-mf-accent-line hover:shadow-[var(--shadow-md)] motion-reduce:transform-none motion-reduce:transition-none sm:p-7">
      <motion.span aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ background: glow, opacity: pointerEnabled ? 1 : 0 }} />
      <div className="relative"><span className="flex size-11 items-center justify-center rounded-xl border border-mf-accent-line bg-mf-accent-soft text-mf-accent"><Icon size={21} aria-hidden="true" /></span><p className="mt-6 text-4xl font-bold tracking-tight text-mf-text sm:text-5xl"><AnimatedCounter value={value} /></p><h3 className="mt-3 text-sm font-bold text-mf-text">{metric.label}</h3><p className="mt-1 text-sm leading-6 text-mf-muted">{metric.detail}</p></div>
    </article>
  </ScrollReveal>
}

export default function PublicStats() {
  const state = usePublicOverview()
  return <section aria-labelledby="public-stats-heading" className="relative isolate overflow-hidden bg-mf-page px-5 pb-20 pt-10 text-mf-text dark:bg-mf-page sm:px-8 sm:pb-24 sm:pt-14">
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-[radial-gradient(ellipse_55%_80%_at_50%_0%,rgba(18,101,184,0.1),transparent_85%)] dark:bg-[radial-gradient(ellipse_55%_80%_at_50%_0%,rgba(56,169,232,0.12),transparent_85%)]" />
    <div className="relative mx-auto max-w-6xl">
      <ScrollReveal><p className="text-center text-xs font-bold uppercase tracking-[0.2em] text-mf-accent">MediFlow at a glance</p><h2 id="public-stats-heading" className="mx-auto mt-3 max-w-2xl text-center text-3xl font-bold tracking-tight sm:text-4xl">Care teams, clearly connected.</h2><p className="mx-auto mt-4 max-w-2xl text-center text-sm leading-7 text-mf-muted sm:text-base">A live view of active departments and doctors in the public directory.</p></ScrollReveal>
      {state.status === 'loading' && <div role="status" aria-label="Loading public statistics" className="mt-10 grid gap-4 md:grid-cols-3">{metrics.map((metric) => <div key={metric.key} className="h-56 animate-pulse rounded-3xl border border-mf-border bg-mf-surface/70 p-7 motion-reduce:animate-none"><div className="size-11 rounded-xl bg-mf-skeleton" /><div className="mt-7 h-10 w-20 rounded bg-mf-skeleton" /><div className="mt-4 h-4 w-36 rounded bg-mf-skeleton" /><span className="sr-only">Loading</span></div>)}</div>}
      {state.status === 'loading' && <ConnectingMessage />}
      {state.status === 'error' && <div role="alert" className="mx-auto mt-10 max-w-xl rounded-2xl border border-mf-border bg-mf-surface/80 p-6 text-center"><p className="font-semibold text-mf-text">Public statistics are unavailable.</p><p className="mt-2 text-sm text-mf-muted">{state.error}</p><button type="button" onClick={state.retry} className="mt-5 inline-flex items-center gap-2 rounded-xl border border-mf-accent-line px-4 py-2 text-sm font-semibold text-mf-accent hover:bg-mf-accent-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><RotateCcw size={16} aria-hidden="true" />Retry</button></div>}
      {state.status === 'ready' && <div className="mt-10 grid gap-4 md:grid-cols-3">{metrics.map((metric, index) => <StatCard key={metric.key} metric={metric} value={state.data.counts[metric.key]} index={index} />)}</div>}
      <p className="mt-5 text-center text-xs leading-5 text-mf-muted">“Available” is a doctor profile status. Open appointment slots must be checked after sign-in.</p>
    </div>
  </section>
}
