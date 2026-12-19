import { motion, useInView, useReducedMotion } from 'motion/react'
import { CalendarDays, CreditCard, FileHeart, LayoutDashboard, Pill, ShieldCheck } from 'lucide-react'
import { useRef } from 'react'

const symbols = {
  booking: [CalendarDays, 'Discover doctor', 'Choose a time', 'Request a visit'],
  records: [FileHeart, 'Released record', 'Diagnosis', 'Treatment plan'],
  prescriptions: [Pill, 'Prescription', 'Medicine details', 'Instructions'],
  billing: [CreditCard, 'Invoices', 'Payment history', 'Receipts'],
  dashboard: [LayoutDashboard, 'Overview', 'Appointments', 'Care history'],
  privacy: [ShieldCheck, 'Private account', 'Role-based access', 'Approved records'],
}

export default function FeatureIllustration({ kind }) {
  const ref = useRef(null)
  const visible = useInView(ref, { margin: '80px' })
  const reduceMotion = useReducedMotion()
  const [Icon, heading, ...items] = symbols[kind]
  return <div ref={ref} aria-label={`${heading} illustrative interface preview`} className="relative mt-7 overflow-hidden rounded-2xl border border-mf-border bg-mf-page/80 p-4 shadow-[var(--shadow-sm)] sm:p-5">
    <div aria-hidden="true" className="pointer-events-none absolute -right-12 -top-12 size-40 rounded-full bg-mf-accent/10 blur-2xl" />
    <div className="relative flex items-center gap-3 border-b border-mf-border pb-3"><span className="flex size-9 items-center justify-center rounded-xl bg-mf-accent-soft text-mf-accent"><Icon size={18} aria-hidden="true" /></span><div><p className="text-xs font-bold text-mf-text">{heading}</p><p className="text-[10px] text-mf-muted">Illustrative interface</p></div></div>
    <div className="relative mt-3 space-y-2">{items.map((item, index) => <motion.div key={item} className="flex items-center gap-3 rounded-xl border border-mf-border/70 bg-mf-surface/80 px-3 py-2.5 text-xs font-medium text-mf-muted" animate={visible && !reduceMotion ? { y: [0, -2, 0] } : { y: 0 }} transition={{ duration: visible && !reduceMotion ? 5 + index : 0.2, delay: visible && !reduceMotion ? index * 0.4 : 0, repeat: visible && !reduceMotion ? Infinity : 0, ease: 'easeInOut' }}><span aria-hidden="true" className="size-1.5 rounded-full bg-mf-accent" />{item}</motion.div>)}</div>
  </div>
}
