import { Link } from 'react-router-dom';
import { ArrowLeft, Sparkles, RotateCcw } from 'lucide-react';
import PublicLayout from '../components/public/PublicLayout.jsx';
import { ConciergeComposer, ConciergeMessages } from '../components/ai/ConciergeChat.jsx';
import { useConcierge } from '../components/ai/ConciergeContext.jsx';

export default function AIConciergePage() {
  const { clear, messages, pending } = useConcierge();
  return <PublicLayout><main className="mx-auto flex h-[calc(100dvh-5rem)] min-h-0 w-full max-w-6xl flex-col px-3 pb-2 pt-6 text-mf-text sm:h-[calc(100dvh-6rem)] sm:px-6 sm:pb-3 sm:pt-8">
    <header className="mx-auto flex w-full max-w-[900px] flex-wrap items-center gap-x-4 gap-y-2 border-b border-mf-border/60 pb-3 sm:flex-nowrap">
      <Link to="/" className="inline-flex shrink-0 items-center gap-1.5 rounded-md text-sm font-medium text-mf-muted hover:text-mf-accent focus-visible:outline-2 focus-visible:outline-mf-accent"><ArrowLeft size={16} />Back</Link>
      <div className="flex min-w-0 flex-1 items-center gap-2 sm:border-l sm:border-mf-border sm:pl-4"><Sparkles size={19} className="shrink-0 text-mf-accent" aria-hidden="true" /><h1 className="truncate text-base font-semibold tracking-tight sm:text-lg">MediFlow AI Concierge</h1></div>
      <button type="button" onClick={clear} disabled={!messages.length && !pending} className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-mf-border bg-mf-surface px-2.5 py-1.5 text-sm text-mf-text hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent disabled:opacity-50"><RotateCcw size={15} />New chat</button>
    </header>
    <section aria-label="AI concierge chat" className="flex min-h-0 flex-1 flex-col overflow-hidden"><ConciergeMessages /><ConciergeComposer /></section>
    <p className="mx-auto w-full max-w-[900px] px-2 pt-1 text-center text-[11px] leading-4 text-mf-muted">Hospital service information, not medical advice. Do not share personal identifiers, medical records, passwords or payment details. Messages may be processed by an external AI provider. Availability may change; confirm before booking.</p>
  </main></PublicLayout>;
}
