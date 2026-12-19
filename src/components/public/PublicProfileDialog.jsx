import { RotateCcw, X } from 'lucide-react'
import { useEffect, useRef } from 'react'

export default function PublicProfileDialog({ title, detail, onClose, onRetry, children }) {
  const dialogRef = useRef(null)
  useEffect(() => {
    const dialog = dialogRef.current
    const previousFocus = document.activeElement
    const previousOverflow = document.body.style.overflow
    if (dialog && !dialog.open) dialog.showModal()
    dialog?.querySelector('button')?.focus()
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
      previousFocus?.focus?.()
    }
  }, [])
  return <dialog ref={dialogRef} onClose={onClose} aria-label={title} className="m-auto max-h-[min(88dvh,52rem)] w-[min(92vw,38rem)] overflow-y-auto rounded-3xl border border-mf-border bg-mf-surface p-0 text-mf-text shadow-[var(--shadow-lg)] backdrop:bg-[var(--color-overlay)]">
    <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-mf-border bg-mf-surface/95 px-5 py-4 backdrop-blur sm:px-6"><h2 className="text-lg font-bold">{title}</h2><button type="button" aria-label="Close details" onClick={() => dialogRef.current?.close()} className="flex size-10 shrink-0 items-center justify-center rounded-xl text-mf-muted hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><X size={20} /></button></div>
    <div className="p-5 sm:p-6">
      {detail.status === 'loading' && <div role="status" className="space-y-4 animate-pulse motion-reduce:animate-none"><span className="sr-only">Loading details</span><div className="h-6 w-1/2 rounded bg-mf-skeleton" /><div className="h-4 w-full rounded bg-mf-skeleton" /><div className="h-4 w-3/4 rounded bg-mf-skeleton" /></div>}
      {detail.status === 'error' && <div role="alert"><p className="font-semibold">Unable to load details.</p><p className="mt-2 text-sm text-mf-muted">{detail.error}</p><button type="button" onClick={onRetry} className="mt-4 inline-flex items-center gap-2 rounded-xl border border-mf-accent-line px-4 py-2 font-semibold text-mf-accent focus-visible:outline-2 focus-visible:outline-mf-accent"><RotateCcw size={16} />Retry</button></div>}
      {detail.status === 'ready' && children(detail.data)}
    </div>
  </dialog>
}
