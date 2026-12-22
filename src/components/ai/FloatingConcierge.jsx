import { lazy, Suspense, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import ErrorBoundary from '../ErrorBoundary.jsx';

const FloatingConciergePanel = lazy(() => import('./FloatingConciergePanel.jsx'));

export default function FloatingConcierge() {
  const [open, setOpen] = useState(false);
  const launcher = useRef(null);
  const navigate = useNavigate();
  const close = () => { setOpen(false); requestAnimationFrame(() => launcher.current?.focus()); };
  return <>
    {!open && <button ref={launcher} type="button" onClick={() => setOpen(true)} aria-label="Open MediFlow AI concierge" className="fixed bottom-5 right-5 z-50 flex size-14 items-center justify-center rounded-xl bg-mf-accent text-mf-on-accent shadow-[var(--shadow-md)] hover:bg-mf-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mf-accent sm:bottom-6 sm:right-6"><Sparkles size={25} aria-hidden="true" /></button>}
    {open && <ErrorBoundary panel onClose={close}><Suspense fallback={<section ref={(node) => node?.focus()} tabIndex={-1} role="status" aria-label="Opening MediFlow AI concierge" onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }} className="fixed inset-2 z-50 flex flex-col rounded-xl border border-mf-border bg-mf-page p-4 text-sm text-mf-muted shadow-[var(--shadow-lg)] outline-none sm:inset-auto sm:bottom-6 sm:right-6 sm:h-[min(580px,calc(100dvh-3rem))] sm:w-[380px]">Opening MediFlow AI…</section>}>
      <FloatingConciergePanel onClose={close} onExpand={() => { setOpen(false); navigate('/ai-concierge'); }} />
    </Suspense></ErrorBoundary>}
  </>;
}
