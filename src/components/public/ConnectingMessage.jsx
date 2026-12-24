import { useEffect, useState } from 'react'

export default function ConnectingMessage() {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 8_000)
    return () => clearTimeout(timer)
  }, [])
  return visible ? <p className="mt-4 text-center text-sm text-mf-muted">Connecting to MediFlow. This may take a moment.</p> : null
}
