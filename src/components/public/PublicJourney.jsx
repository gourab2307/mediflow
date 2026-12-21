import { motion, useReducedMotion, useScroll, useSpring } from 'motion/react'
import { CalendarDays, FileHeart, HeartPulse, Stethoscope, UserRoundCheck } from 'lucide-react'
import { useRef } from 'react'
import PublicDiscoveryCard from './PublicDiscoveryCard.jsx'
import ScrollReveal from './ScrollReveal.jsx'

const steps = [
  { icon: Stethoscope, title: 'Discover a doctor', description: 'Explore active professional profiles and departments.' },
  { icon: CalendarDays, title: 'Book an appointment', description: 'Sign in, choose an available slot, and send a booking request.' },
  { icon: HeartPulse, title: 'Attend your consultation', description: 'Meet your doctor for the confirmed visit.' },
  { icon: FileHeart, title: 'Access released records', description: 'See clinical information your doctor has explicitly released to you.' },
  { icon: UserRoundCheck, title: 'Manage your healthcare', description: 'Review appointments, prescriptions, invoices, and receipts in your account.' },
]

export default function PublicJourney() {
  const timeline = useRef(null)
  const reduceMotion = useReducedMotion()
  const { scrollYProgress } = useScroll({ target: timeline, offset: ['start 80%', 'end 35%'] })
  const progress = useSpring(scrollYProgress, { stiffness: 90, damping: 25 })
  return <section aria-labelledby="public-journey-heading" className="relative isolate overflow-hidden bg-mf-page px-5 pb-24 pt-16 text-mf-text dark:bg-mf-page sm:px-8 sm:pb-28 sm:pt-20">
    <div aria-hidden="true" className="pointer-events-none absolute -right-48 top-20 size-[36rem] rounded-full bg-cyan-400/5 blur-3xl" />
    <div className="relative mx-auto max-w-5xl"><ScrollReveal><p className="text-center text-xs font-bold uppercase tracking-[0.2em] text-mf-accent">The care journey</p><h2 id="public-journey-heading" className="mx-auto mt-3 max-w-2xl text-center text-3xl font-bold tracking-tight sm:text-4xl">From finding care to staying informed.</h2><p className="mx-auto mt-4 max-w-2xl text-center leading-7 text-mf-muted">A clear sequence through the patient experience.</p></ScrollReveal>
      <div ref={timeline} className="relative mt-12 space-y-5 pl-10 sm:pl-16">
        <div aria-hidden="true" className="absolute bottom-7 left-[15px] top-7 w-px bg-mf-border sm:left-[23px]" />
        <motion.div aria-hidden="true" className="absolute bottom-7 left-[14px] top-7 w-[3px] origin-top rounded-full bg-gradient-to-b from-mf-accent via-mf-accent to-mf-secondary-accent sm:left-[22px]" style={{ scaleY: reduceMotion ? 1 : progress }} />
        {steps.map(({ icon: Icon, title, description }, index) => <ScrollReveal key={title} delay={index * 0.06} className="relative"><span aria-hidden="true" className="absolute -left-[34px] top-7 z-10 flex size-7 items-center justify-center rounded-full border border-mf-accent-line bg-mf-accent-soft text-[10px] font-bold text-mf-accent sm:-left-[58px] sm:size-9">{index + 1}</span><PublicDiscoveryCard className="min-h-36"><div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5"><span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-mf-accent-soft text-mf-accent transition-colors group-hover:bg-mf-accent group-hover:text-mf-on-accent"><Icon size={22} aria-hidden="true" /></span><div><h3 className="text-lg font-bold text-mf-text">{title}</h3><p className="mt-1 text-sm leading-6 text-mf-muted">{description}</p></div></div></PublicDiscoveryCard></ScrollReveal>)}
      </div>
    </div>
  </section>
}
