import { motion, useMotionValue, useSpring } from 'motion/react'
import { Link } from 'react-router-dom'
import { usePointerEffects } from './usePointerEffects.js'

export default function MagneticLink({ to, href, children, className }) {
  const enabled = usePointerEffects()
  const x = useMotionValue(0)
  const y = useMotionValue(0)
  const springX = useSpring(x, { stiffness: 220, damping: 24 })
  const springY = useSpring(y, { stiffness: 220, damping: 24 })
  const reset = () => { x.set(0); y.set(0) }
  const move = (event) => {
    if (!enabled) return
    const rect = event.currentTarget.getBoundingClientRect()
    x.set(((event.clientX - rect.left) / rect.width - 0.5) * 7)
    y.set(((event.clientY - rect.top) / rect.height - 0.5) * 7)
  }
  const content = <><span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-[inherit] bg-mf-accent/20 opacity-0 blur-xl transition-opacity duration-300 group-hover:opacity-70 motion-reduce:transition-none" /><motion.span className="relative inline-flex items-center gap-2" style={{ x: springX, y: springY }}>{children}</motion.span></>
  const props = { className: `group relative inline-flex min-h-12 items-center justify-center overflow-visible ${className}`, onPointerMove: move, onPointerLeave: reset, onBlur: reset }
  return to ? <Link to={to} {...props}>{content}</Link> : <a href={href} {...props}>{content}</a>
}
