import { motion, useInView, useReducedMotion } from 'motion/react'
import { useRef } from 'react'

export default function ScrollReveal({ children, className = '', delay = 0, amount = 0.15 }) {
  const ref = useRef(null)
  const visible = useInView(ref, { once: true, amount })
  const reduceMotion = useReducedMotion()
  return <motion.div ref={ref} className={className}
    initial={reduceMotion ? false : { opacity: 0, y: 22 }}
    animate={reduceMotion || visible ? { opacity: 1, y: 0 } : undefined}
    transition={{ duration: 0.55, delay: reduceMotion ? 0 : delay, ease: 'easeOut' }}>
    {children}
  </motion.div>
}
