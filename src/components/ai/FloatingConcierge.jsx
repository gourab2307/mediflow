import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles, Expand, X } from 'lucide-react';
import { ConciergeComposer, ConciergeMessages } from './ConciergeChat.jsx';

export default function FloatingConcierge() {
  const [open, setOpen] = useState(false);
  const launcher = useRef(null);
  const closeButton = useRef(null);
  const navigate = useNavigate();
  useEffect(() => { if (open) closeButton.current?.focus(); }, [open]);
  const close = () => { setOpen(false); requestAnimationFrame(() => launcher.current?.focus()); };
  return <>
    {!open && <button ref={launcher} type="button" onClick={() => setOpen(true)} aria-label="Open MediFlow AI concierge" className="fixed bottom-5 right-5 z-50 flex size-14 items-center justify-center rounded-xl bg-mf-accent text-mf-on-accent shadow-[var(--shadow-md)] hover:bg-mf-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mf-accent sm:bottom-6 sm:right-6"><Sparkles size={25} aria-hidden="true" /></button>}
    {open && <section aria-label="MediFlow AI concierge" onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }} className="fixed inset-2 z-50 flex flex-col overflow-hidden rounded-xl border border-mf-border bg-mf-page shadow-[var(--shadow-lg)] sm:inset-auto sm:bottom-6 sm:right-6 sm:h-[min(580px,calc(100dvh-3rem))] sm:w-[380px]">
      <header className="flex items-center gap-2 border-b border-mf-border bg-mf-surface px-4 py-3"><Sparkles size={20} className="text-mf-accent" aria-hidden="true" /><div className="min-w-0 flex-1"><h2 className="font-semibold text-mf-text">MediFlow AI</h2><p className="text-xs text-mf-muted">Hospital concierge</p></div><button type="button" onClick={() => { setOpen(false); navigate('/ai-concierge'); }} aria-label="Expand concierge" className="rounded-lg p-2 text-mf-muted hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><Expand size={18} /></button><button ref={closeButton} type="button" onClick={close} aria-label="Close concierge" className="rounded-lg p-2 text-mf-muted hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><X size={19} /></button></header>
      <ConciergeMessages compact /><ConciergeComposer compact />
    </section>}
  </>;
}
