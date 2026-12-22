import { useEffect, useRef } from 'react';
import { Sparkles, Expand, X } from 'lucide-react';
import { ConciergeComposer, ConciergeMessages } from './ConciergeChat.jsx';

export default function FloatingConciergePanel({ onClose, onExpand }) {
  const closeButton = useRef(null);
  useEffect(() => { closeButton.current?.focus(); }, []);
  return <section aria-label="MediFlow AI concierge" onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }} className="fixed inset-2 z-50 flex flex-col overflow-hidden rounded-xl border border-mf-border bg-mf-page shadow-[var(--shadow-lg)] sm:inset-auto sm:bottom-6 sm:right-6 sm:h-[min(580px,calc(100dvh-3rem))] sm:w-[380px]">
    <header className="flex items-center gap-2 border-b border-mf-border bg-mf-surface px-4 py-3"><Sparkles size={20} className="text-mf-accent" aria-hidden="true" /><div className="min-w-0 flex-1"><h2 className="font-semibold text-mf-text">MediFlow AI</h2><p className="text-xs text-mf-muted">Hospital concierge</p></div><button type="button" onClick={onExpand} aria-label="Expand concierge" className="rounded-lg p-2 text-mf-muted hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><Expand size={18} /></button><button ref={closeButton} type="button" onClick={onClose} aria-label="Close concierge" className="rounded-lg p-2 text-mf-muted hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><X size={19} /></button></header>
    <ConciergeMessages compact /><ConciergeComposer compact />
  </section>;
}
