import { Link } from 'react-router-dom';
import { ArrowLeft, Sparkles, RotateCcw } from 'lucide-react';
import PublicLayout from '../components/public/PublicLayout.jsx';
import { ConciergeComposer, ConciergeMessages } from '../components/ai/ConciergeChat.jsx';
import { useConcierge } from '../components/ai/ConciergeContext.jsx';

export default function AIConciergePage() {
  const { clear, messages, pending } = useConcierge();
  return <PublicLayout><main className="mx-auto flex h-[calc(100dvh-7rem)] min-h-[500px] max-w-5xl flex-col px-4 pb-5 pt-10 sm:px-6 sm:pt-12 text-mf-text sm:px-6">
    <div className="mb-7 flex flex-wrap items-center justify-between gap-3"><Link to="/" className="inline-flex items-center gap-2 rounded-lg text-sm font-medium text-mf-muted hover:text-mf-accent focus-visible:outline-2 focus-visible:outline-mf-accent"><ArrowLeft size={17} />Back to MediFlow</Link><button type="button" onClick={clear} disabled={!messages.length && !pending} className="inline-flex items-center gap-2 rounded-lg border border-mf-border bg-mf-surface px-3 py-2 text-sm text-mf-text hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent disabled:opacity-50"><RotateCcw size={16} />New chat</button></div>
    <div className="mb-6 flex items-center gap-3"><span className="grid size-11 place-items-center rounded-xl bg-mf-accent-soft text-mf-accent"><Sparkles size={23} /></span><div><h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">MediFlow AI Concierge</h1><p className="mt-1 text-sm text-mf-muted">Guidance for navigating hospital services</p></div></div>
    <section aria-label="AI concierge chat" className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-mf-border/50 bg-mf-page"><ConciergeMessages /><ConciergeComposer /></section>
    <p className="mt-3 text-center text-xs text-mf-muted">Live doctor availability, fees and hospital-specific policies cannot be verified here.</p>
  </main></PublicLayout>;
}
