import { motion, useInView, useMotionTemplate, useMotionValue, useReducedMotion, useSpring } from 'motion/react'
import { useEffect, useRef } from 'react'
import { usePointerEffects } from './usePointerEffects.js'

const particles = [[9, 24, 0], [21, 70, 1.4], [40, 18, 2.2], [63, 70, 0.8], [79, 29, 2.8], [89, 65, 1.1], [52, 86, 3.2]]

export default function HeroBackground() {
  const ref = useRef(null)
  const visible = useInView(ref, { margin: '100px' })
  const reduceMotion = useReducedMotion()
  const pointerEnabled = usePointerEffects()
  const animate = visible && !reduceMotion
  const x = useMotionValue(500)
  const y = useMotionValue(300)
  const softX = useSpring(x, { stiffness: 75, damping: 24 })
  const softY = useSpring(y, { stiffness: 75, damping: 24 })
  const glow = useMotionTemplate`radial-gradient(350px circle at ${softX}px ${softY}px, rgba(32, 205, 187, 0.11), transparent 75%)`
  useEffect(() => {
    if (!pointerEnabled || !ref.current?.parentElement) return undefined
    const area = ref.current.parentElement
    const move = (event) => {
      const rect = area.getBoundingClientRect()
      x.set(event.clientX - rect.left)
      y.set(event.clientY - rect.top)
    }
    area.addEventListener('pointermove', move, { passive: true })
    return () => area.removeEventListener('pointermove', move)
  }, [pointerEnabled, x, y])
  return <div ref={ref} aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
    <div className="absolute inset-0 bg-[radial-gradient(ellipse_55%_42%_at_50%_77%,rgba(20,184,166,0.14),transparent_85%)] dark:bg-[radial-gradient(ellipse_65%_50%_at_50%_76%,rgba(13,148,136,0.22),transparent_85%)]" />
    <div className="absolute inset-0 opacity-[0.025] [background-image:radial-gradient(var(--color-accent-line)_0.7px,transparent_0.7px)] [background-size:34px_34px] [mask-image:linear-gradient(to_bottom,transparent,black_40%,transparent_95%)]" />
    <motion.div className="absolute left-[9%] top-[32%] size-72 rounded-full bg-mf-accent/10 blur-3xl sm:size-[30rem]" animate={animate ? { x: [0, 50, 0], y: [0, -24, 0] } : { x: 0, y: 0 }} transition={{ duration: animate ? 18 : 0.2, repeat: animate ? Infinity : 0, ease: 'easeInOut' }} />
    <motion.div className="absolute right-[6%] top-[42%] size-64 rounded-full bg-cyan-400/10 blur-3xl sm:size-[28rem]" animate={animate ? { x: [0, -42, 0], y: [0, 25, 0] } : { x: 0, y: 0 }} transition={{ duration: animate ? 21 : 0.2, repeat: animate ? Infinity : 0, ease: 'easeInOut' }} />
    <motion.div className="absolute inset-0" style={{ background: glow, opacity: pointerEnabled ? 1 : 0 }} />
    {particles.map(([left, top, delay], index) => <motion.span key={index} className={`absolute size-1 rounded-full bg-mf-accent/35 ${index > 2 ? 'hidden sm:block' : ''}`} style={{ left: `${left}%`, top: `${top}%` }} animate={animate ? { opacity: [0.15, 0.65, 0.15], y: [0, -10, 0] } : { opacity: 0.35, y: 0 }} transition={{ duration: animate ? 6 + index % 3 : 0.2, delay: animate ? delay : 0, repeat: animate ? Infinity : 0, ease: 'easeInOut' }} />)}
  </div>
}
