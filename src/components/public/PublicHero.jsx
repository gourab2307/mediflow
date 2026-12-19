import { motion, useInView, useReducedMotion, useScroll, useTransform } from 'motion/react'
import { ArrowDown, ArrowRight, HeartPulse } from 'lucide-react'
import { useRef, useSyncExternalStore } from 'react'
import HeroBackground from './HeroBackground.jsx'
import HeroVisual from './HeroVisual.jsx'
import MagneticLink from './MagneticLink.jsx'
import usePublicBookingPath from './usePublicBookingPath.js'

const subscribeDesktop = (notify) => {
  const media = window.matchMedia('(min-width: 1024px)')
  media.addEventListener('change', notify)
  return () => media.removeEventListener('change', notify)
}
const isDesktop = () => window.matchMedia('(min-width: 1024px)').matches

export default function PublicHero() {
  const ref = useRef(null)
  const bookingPath = usePublicBookingPath()
  const reduceMotion = useReducedMotion()
  const visible = useInView(ref, { margin: '100px' })
  const desktop = useSyncExternalStore(subscribeDesktop, isDesktop, () => false)
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end start'] })
  const activeScroll = desktop && !reduceMotion
  const rise = useTransform(scrollYProgress, [0, 1], [0, activeScroll ? -85 : 0])
  const scale = useTransform(scrollYProgress, [0, 1], [1, activeScroll ? 1.045 : 1])
  const perspective = useTransform(scrollYProgress, [0, 1], [0, activeScroll ? -3 : 0])
  const reveal = (delay) => ({ initial: reduceMotion ? false : { opacity: 0, y: 22 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.65, delay } })
  return <section id="home" ref={ref} className="relative isolate overflow-hidden bg-[#f7fbfa] text-mf-text dark:bg-[#060d15]">
    <HeroBackground />
    <div className="relative z-10 mx-auto max-w-7xl px-5 pb-10 pt-16 text-center sm:px-8 sm:pt-18 lg:pt-20">
      <motion.div {...reveal(0.05)} className="mx-auto mb-5 inline-flex items-center gap-2 rounded-full border border-mf-accent-line bg-mf-surface/75 px-4 py-2 text-xs font-semibold tracking-wide text-mf-accent shadow-[var(--shadow-sm)] backdrop-blur"><HeartPulse size={15} aria-hidden="true" />The connected care experience</motion.div>
      <motion.h1 {...reveal(0.14)} className="mx-auto max-w-5xl text-[clamp(2.55rem,5.6vw,5.1rem)] font-bold leading-[1.1] tracking-[-0.035em] text-mf-text">Better healthcare.<br /><span className="bg-gradient-to-r from-mf-accent via-teal-500 to-cyan-600 bg-clip-text text-transparent dark:via-teal-300 dark:to-cyan-300">Smarter connections.</span></motion.h1>
      <motion.p {...reveal(0.24)} className="mx-auto mt-5 max-w-2xl text-base leading-[1.7] text-mf-muted sm:text-lg">Find the right doctor, request an appointment, and stay connected to your care through one thoughtfully designed platform.</motion.p>
      <motion.div {...reveal(0.34)} className="mt-6 flex flex-wrap justify-center gap-3"><MagneticLink to={bookingPath} className="gap-2 rounded-xl bg-mf-accent px-6 py-3 font-semibold text-mf-on-accent shadow-[var(--shadow-md)] transition-colors hover:bg-mf-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mf-accent">Book Appointment <ArrowRight size={18} aria-hidden="true" /></MagneticLink><MagneticLink href="#doctors" className="rounded-xl border border-mf-border bg-mf-surface/90 px-6 py-3 font-semibold text-mf-text transition-colors hover:border-mf-accent-line hover:text-mf-accent focus-visible:outline-2 focus-visible:outline-mf-accent">Explore Doctors</MagneticLink></motion.div>
      <div className="relative mx-auto mt-9 max-w-6xl sm:mt-10 lg:mt-11">
        <motion.div aria-hidden="true" className="pointer-events-none absolute inset-x-[8%] -top-16 h-72 rounded-[50%] bg-[radial-gradient(ellipse_at_center,rgba(20,184,166,0.26)_0%,rgba(20,184,166,0.12)_42%,transparent_76%)] blur-2xl dark:bg-[radial-gradient(ellipse_at_center,rgba(32,205,187,0.38)_0%,rgba(13,148,136,0.16)_42%,transparent_76%)]" animate={visible && !reduceMotion ? { opacity: [0.78, 1, 0.78], scale: [1, 1.07, 1] } : { opacity: 0.78, scale: 1 }} transition={{ duration: visible && !reduceMotion ? 11 : 0.2, repeat: visible && !reduceMotion ? Infinity : 0, ease: 'easeInOut' }} />
        <motion.div className="relative transform-gpu" style={{ y: rise, scale, rotateX: perspective, transformPerspective: 1400 }}><HeroVisual /></motion.div>
      </div>
      <a href="#features" className="relative mx-auto mt-2 hidden w-fit items-center gap-2 rounded-full px-3 py-2 text-xs font-semibold text-mf-muted transition-colors hover:text-mf-accent focus-visible:outline-2 focus-visible:outline-mf-accent lg:inline-flex">Explore more <motion.span aria-hidden="true" animate={reduceMotion || !visible ? { y: 0 } : { y: [0, 4, 0] }} transition={{ duration: visible && !reduceMotion ? 2 : 0.2, repeat: visible && !reduceMotion ? Infinity : 0 }}><ArrowDown size={15} /></motion.span></a>
    </div>
  </section>
}
