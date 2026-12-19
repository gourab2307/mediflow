import { motion, useMotionTemplate, useMotionValue, useSpring } from 'motion/react'
import { usePointerEffects } from './usePointerEffects.js'

export default function PublicDiscoveryCard({ children, className = '' }) {
  const enabled = usePointerEffects()
  const rawX = useMotionValue(0)
  const rawY = useMotionValue(0)
  const x = useSpring(rawX, { stiffness: 150, damping: 25 })
  const y = useSpring(rawY, { stiffness: 150, damping: 25 })
  const spotX = useMotionValue(160)
  const spotY = useMotionValue(100)
  const glow = useMotionTemplate`radial-gradient(220px circle at ${spotX}px ${spotY}px, rgba(32, 205, 187, 0.12), transparent 78%)`
  const move = (event) => {
    if (!enabled) return
    const rect = event.currentTarget.getBoundingClientRect()
    const nx = (event.clientX - rect.left) / rect.width - 0.5
    const ny = (event.clientY - rect.top) / rect.height - 0.5
    rawX.set(-ny * 3)
    rawY.set(nx * 3)
    spotX.set(event.clientX - rect.left)
    spotY.set(event.clientY - rect.top)
  }
  const reset = () => { rawX.set(0); rawY.set(0) }
  return <motion.article onPointerMove={move} onPointerLeave={reset} style={{ rotateX: x, rotateY: y, transformPerspective: 900 }} className={`group relative h-full overflow-hidden rounded-3xl border border-mf-border bg-mf-surface/85 p-6 shadow-[var(--shadow-sm)] backdrop-blur-md transition-[border-color,box-shadow] duration-200 hover:border-mf-accent-line hover:shadow-[var(--shadow-md)] motion-reduce:transition-none ${className}`}>
    <motion.span aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ background: glow, opacity: enabled ? 1 : 0 }} />
    <div className="relative flex h-full flex-col">{children}</div>
  </motion.article>
}
