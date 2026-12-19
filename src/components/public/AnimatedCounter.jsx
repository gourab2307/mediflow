import { animate, useInView, useMotionValue, useMotionValueEvent, useReducedMotion } from 'motion/react'
import { useEffect, useRef } from 'react'

const format = (value) => new Intl.NumberFormat('en-IN').format(value)

export default function AnimatedCounter({ value }) {
  const ref = useRef(null)
  const visible = useInView(ref, { once: true, amount: 0.5 })
  const reduceMotion = useReducedMotion()
  const progress = useMotionValue(0)
  useMotionValueEvent(progress, 'change', (current) => {
    if (ref.current) ref.current.textContent = format(Math.round(current))
  })
  useEffect(() => {
    if (!visible) return undefined
    if (reduceMotion || value === 0) {
      progress.set(value)
      return undefined
    }
    const control = animate(progress, value, { duration: 1.25, ease: 'easeOut' })
    return () => control.stop()
  }, [visible, reduceMotion, progress, value])
  return <><span ref={ref} aria-hidden="true" className="tabular-nums">{reduceMotion ? format(value) : '0'}</span><span className="sr-only">{format(value)}</span></>
}
