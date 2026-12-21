import { motion, useInView, useReducedMotion, useScroll, useTransform } from 'motion/react'
import { ArrowDown, ArrowRight } from 'lucide-react'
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
  return <section id="home" ref={ref} className="relative isolate overflow-hidden bg-mf-page text-mf-text dark:bg-mf-page">
    <HeroBackground />
    <div className="relative z-10 mx-auto max-w-7xl px-5 pb-10 pt-14 text-center sm:px-8 sm:pt-16 lg:pt-18">
      <motion.h1 {...reveal(0.14)} className="mx-auto max-w-5xl text-[clamp(2.65rem,5.7vw,5.2rem)] font-bold leading-[1.08] tracking-[-0.04em] text-mf-text">Bringing healthcare<br /><span className="text-mf-text">closer to you.</span></motion.h1>
      <motion.p {...reveal(0.24)} className="mx-auto mt-5 max-w-2xl text-base leading-[1.65] text-mf-muted sm:text-lg">Find the right doctor, book appointments and manage your health — all in one place.</motion.p>
      <motion.div {...reveal(0.34)} className="mt-6 flex flex-wrap justify-center gap-3"><MagneticLink to={bookingPath} className="gap-2 rounded-xl bg-mf-accent px-6 py-3 font-semibold text-mf-on-accent shadow-[var(--shadow-md)] transition-colors hover:bg-mf-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mf-accent">Book Appointment <ArrowRight size={18} aria-hidden="true" /></MagneticLink><MagneticLink href="#doctors" className="rounded-xl border border-mf-border bg-mf-surface/90 px-6 py-3 font-semibold text-mf-text transition-colors hover:border-mf-accent-line hover:text-mf-accent focus-visible:outline-2 focus-visible:outline-mf-accent">Explore Doctors</MagneticLink></motion.div>
      <div className="relative mx-auto mt-9 max-w-6xl sm:mt-10 lg:mt-11">
        <motion.div className="relative transform-gpu" style={{ y: rise, scale, rotateX: perspective, transformPerspective: 1400 }}><HeroVisual /></motion.div>
      </div>
      <a href="#features" className="relative mx-auto mt-2 hidden w-fit items-center gap-2 rounded-full px-3 py-2 text-xs font-semibold text-mf-muted transition-colors hover:text-mf-accent focus-visible:outline-2 focus-visible:outline-mf-accent lg:inline-flex">Explore more <motion.span aria-hidden="true" animate={reduceMotion || !visible ? { y: 0 } : { y: [0, 4, 0] }} transition={{ duration: visible && !reduceMotion ? 2 : 0.2, repeat: visible && !reduceMotion ? Infinity : 0 }}><ArrowDown size={15} /></motion.span></a>
    </div>
  </section>
}
