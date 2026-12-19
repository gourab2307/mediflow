import { useReducedMotion } from 'motion/react'
import { useSyncExternalStore } from 'react'

const subscribeFinePointer = (notify) => {
  const media = window.matchMedia('(hover: hover) and (pointer: fine)')
  media.addEventListener('change', notify)
  return () => media.removeEventListener('change', notify)
}
const hasFinePointer = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches

export function usePointerEffects() {
  const reduceMotion = useReducedMotion()
  const finePointer = useSyncExternalStore(subscribeFinePointer, hasFinePointer, () => false)
  return finePointer && !reduceMotion
}

