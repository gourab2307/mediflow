import { motion, useInView, useMotionTemplate, useMotionValue, useReducedMotion, useSpring } from 'motion/react'
import { CalendarDays, ChevronRight, ClipboardList, FileHeart, HeartPulse, LayoutDashboard, ShieldCheck, Stethoscope } from 'lucide-react'
import { useRef } from 'react'
import { usePointerEffects } from './usePointerEffects.js'

const modules = [
  { icon: CalendarDays, title: 'Appointments', detail: 'Request and manage visits' },
  { icon: FileHeart, title: 'Medical records', detail: 'View released records' },
  { icon: ClipboardList, title: 'Prescriptions', detail: 'Keep care instructions close' },
]

export default function HeroVisual() {
  const ref = useRef(null)
  const visible = useInView(ref, { margin: '100px' })
  const reduceMotion = useReducedMotion()
  const pointerEnabled = usePointerEffects()
  const float = visible && !reduceMotion
  const rawX = useMotionValue(0)
  const rawY = useMotionValue(0)
  const rotationX = useSpring(rawX, { stiffness: 110, damping: 19, mass: 0.8 })
  const rotationY = useSpring(rawY, { stiffness: 110, damping: 19, mass: 0.8 })
  const spotlightX = useMotionValue(480)
  const spotlightY = useMotionValue(270)
  const softX = useSpring(spotlightX, { stiffness: 95, damping: 24 })
  const softY = useSpring(spotlightY, { stiffness: 95, damping: 24 })
  const spotlight = useMotionTemplate`radial-gradient(340px circle at ${softX}px ${softY}px, rgba(32, 205, 187, 0.15), transparent 74%)`
  const onPointerMove = (event) => {
    if (!pointerEnabled) return
    const rect = event.currentTarget.getBoundingClientRect()
    const nx = (event.clientX - rect.left) / rect.width - 0.5
    const ny = (event.clientY - rect.top) / rect.height - 0.5
    rawX.set(-ny * 7)
    rawY.set(nx * 7)
    spotlightX.set(event.clientX - rect.left)
    spotlightY.set(event.clientY - rect.top)
  }
  const reset = () => { rawX.set(0); rawY.set(0); spotlightX.set(480); spotlightY.set(270) }
  return <div ref={ref} onPointerMove={onPointerMove} onPointerLeave={reset} className="relative mx-auto w-full max-w-5xl px-1 pb-10 pt-3 sm:px-8 sm:pb-10 sm:pt-6" style={{ perspective: 1250 }} aria-label="Illustrative MediFlow patient dashboard preview">
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-[12%] -inset-y-2 rounded-[50%] bg-mf-accent/20 blur-3xl" />
    <motion.div style={{ rotateX: rotationX, rotateY: rotationY, transformStyle: 'preserve-3d' }} className="relative">
      <div style={{ transform: 'translateZ(18px)' }}>
        <motion.div initial={reduceMotion ? false : { opacity: 0, y: 36 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, delay: 0.28 }} className="relative overflow-hidden rounded-[1.4rem] border border-mf-accent-line/60 bg-mf-surface text-left shadow-[0_0_0_1px_rgba(20,184,166,0.1),0_24px_75px_rgba(3,35,49,0.16)] dark:border-teal-400/35 dark:shadow-[0_0_0_1px_rgba(32,205,187,0.16),0_0_36px_rgba(20,184,166,0.13),0_38px_100px_rgba(0,0,0,0.5)] sm:rounded-[1.8rem]">
          <motion.div aria-hidden="true" className="pointer-events-none absolute inset-0 z-10" style={{ background: spotlight, opacity: pointerEnabled ? 1 : 0 }} />
          <div className="relative z-0 flex min-h-[25rem] sm:min-h-[30rem]">
            <aside className="hidden w-48 shrink-0 border-r border-mf-border bg-mf-soft/70 p-5 sm:block lg:w-56" aria-hidden="true">
              <div className="flex items-center gap-2 font-bold text-mf-text"><span className="flex size-8 items-center justify-center rounded-lg bg-mf-accent text-mf-on-accent"><HeartPulse size={17} /></span>Medi<span className="-ml-1.5 text-mf-accent">Flow</span></div>
              <p className="mt-9 px-2 text-[10px] font-bold uppercase tracking-[0.15em] text-mf-muted">Patient workspace</p>
              <div className="mt-3 flex items-center gap-2 rounded-xl bg-mf-accent-soft px-3 py-2.5 text-sm font-semibold text-mf-accent"><LayoutDashboard size={17} />Overview</div>
              {['Book appointment', 'My appointments', 'Medical records', 'My prescriptions'].map((label) => <p key={label} className="px-3 py-2.5 text-xs font-medium text-mf-muted">{label}</p>)}
            </aside>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-3 border-b border-mf-border px-4 py-3 sm:px-6"><span className="text-xs font-semibold text-mf-muted">Patient dashboard</span><span className="rounded-full border border-mf-accent-line bg-mf-accent-soft px-2.5 py-1 text-[10px] font-bold text-mf-accent">Illustrative preview</span></div>
              <div className="space-y-5 p-4 sm:p-6 lg:p-8">
                <div className="rounded-2xl border border-mf-accent-line bg-gradient-to-r from-mf-accent-soft to-mf-surface p-5 sm:p-6"><p className="text-xs font-bold uppercase tracking-[0.15em] text-mf-accent">Your care, connected</p><h3 className="mt-2 text-xl font-bold tracking-tight text-mf-text sm:text-2xl">A clearer path to every visit.</h3><p className="mt-2 max-w-lg text-xs leading-5 text-mf-muted sm:text-sm">Discover care, request appointments, and keep your information in one secure place.</p><span className="mt-4 inline-flex items-center gap-1 rounded-lg bg-mf-accent px-3 py-2 text-xs font-bold text-mf-on-accent">Explore care <ChevronRight size={14} /></span></div>
                <div className="grid gap-3 sm:grid-cols-3">{modules.map(({ icon: Icon, title, detail }) => <div key={title} className="group rounded-2xl border border-mf-border bg-mf-page/70 p-4 transition-[transform,border-color,box-shadow] duration-200 hover:-translate-y-1 hover:border-mf-accent-line hover:shadow-[var(--shadow-md)] motion-reduce:transform-none motion-reduce:transition-none"><span className="flex size-9 items-center justify-center rounded-xl bg-mf-accent-soft text-mf-accent transition-colors group-hover:bg-mf-accent group-hover:text-mf-on-accent"><Icon size={18} aria-hidden="true" /></span><p className="mt-4 text-sm font-bold text-mf-text">{title}</p><p className="mt-1 text-xs leading-5 text-mf-muted">{detail}</p></div>)}</div>
                <div className="hidden items-center gap-3 rounded-xl border border-mf-border px-4 py-3 text-xs text-mf-muted lg:flex"><ShieldCheck size={17} className="text-mf-accent" />Protected information appears only in your authenticated account.</div>
              </div>
            </div>
          </div>
        </motion.div>
      </div>
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-2 right-0 hidden sm:block" style={{ transform: 'translateZ(55px)' }}><motion.div className="flex items-center gap-2 rounded-2xl border border-mf-border bg-mf-surface px-4 py-3 text-xs font-semibold text-mf-text shadow-[var(--shadow-md)]" animate={float ? { y: [0, -8, 0] } : { y: 0 }} transition={{ duration: float ? 6 : 0.2, repeat: float ? Infinity : 0, ease: 'easeInOut' }}><ShieldCheck size={17} className="text-mf-accent" />Privacy at every step</motion.div></div>
      <div aria-hidden="true" className="pointer-events-none absolute -left-3 top-8 hidden sm:block" style={{ transform: 'translateZ(70px)' }}><motion.div className="flex items-center gap-2 rounded-2xl border border-mf-border bg-mf-surface px-4 py-3 text-xs font-semibold text-mf-text shadow-[var(--shadow-md)]" animate={float ? { y: [0, 7, 0] } : { y: 0 }} transition={{ duration: float ? 7 : 0.2, repeat: float ? Infinity : 0, ease: 'easeInOut' }}><Stethoscope size={17} className="text-mf-accent" />Care made clearer</motion.div></div>
    </motion.div>
  </div>
}
