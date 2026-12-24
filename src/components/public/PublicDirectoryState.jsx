import { RotateCcw } from 'lucide-react'
import ConnectingMessage from './ConnectingMessage.jsx'

export default function PublicDirectoryState({ state, onRetry, kind, emptyMessage }) {
  if (state.status === 'loading') return <div role="status" aria-label={`Loading ${kind}`}><div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{Array.from({ length: 3 }, (_, index) => <div key={index} className="h-60 animate-pulse rounded-3xl border border-mf-border bg-mf-surface/75 p-6 motion-reduce:animate-none"><span className="sr-only">Loading</span><div className="size-14 rounded-2xl bg-mf-skeleton" /><div className="mt-7 h-5 w-2/3 rounded bg-mf-skeleton" /><div className="mt-4 h-4 w-full rounded bg-mf-skeleton" /></div>)}</div><ConnectingMessage /></div>
  if (state.status === 'error') return <div role="alert" className="mt-8 rounded-3xl border border-mf-border bg-mf-surface/80 p-7 text-center"><p className="font-semibold text-mf-text">Unable to load {kind}.</p><p className="mt-2 text-sm text-mf-muted">{state.error}</p><button type="button" onClick={onRetry} className="mt-5 inline-flex items-center gap-2 rounded-xl border border-mf-accent-line px-4 py-2 text-sm font-semibold text-mf-accent hover:bg-mf-accent-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><RotateCcw size={16} />Retry</button></div>
  if (state.data.length === 0) return <div className="mt-8 rounded-3xl border border-mf-border bg-mf-surface/80 p-8 text-center text-mf-muted">{emptyMessage || `No active ${kind} are listed right now.`}</div>
  return null
}
