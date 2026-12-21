import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUp, FileText } from 'lucide-react';
import { useConcierge, suggestions } from './ConciergeContext.jsx';

export function ConciergeMessages({ compact = false }) {
  const { messages, pending, error, send } = useConcierge();
  const list = useRef(null);
  useEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; }, [messages, pending, error]);
  return <div ref={list} role="log" aria-label="Concierge conversation" aria-live="polite" className={'min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 ' + (compact ? '' : 'mx-auto w-full max-w-[900px]')}>
    {messages.length === 0 && <div className="mx-auto max-w-2xl py-2 text-center sm:py-6"><h2 className="text-xl font-semibold text-mf-text sm:text-2xl">How can we help you today?</h2><p className="mt-2 text-sm text-mf-muted">Ask about navigating MediFlow, appointments, or departments.</p><div className="mt-4 grid gap-2 sm:grid-cols-2">{suggestions.map((question) => <button key={question} type="button" disabled={pending} onClick={() => send(question)} className="rounded-lg border border-mf-border bg-mf-surface px-3 py-2.5 text-left text-sm text-mf-text hover:border-mf-accent focus-visible:outline-2 focus-visible:outline-mf-accent disabled:opacity-50">{question}</button>)}</div></div>}
    <div className="space-y-3">{messages.map((message) => <div key={message.id} className={'flex ' + (message.role === 'user' ? 'justify-end' : 'justify-start')}><div className={'max-w-[85%] whitespace-pre-wrap break-words rounded-lg px-3.5 py-2.5 text-sm leading-6 ' + (message.role === 'user' ? 'bg-mf-accent text-mf-on-accent' : 'border border-mf-border bg-mf-surface text-mf-text')}><p>{message.text}</p>{message.role === 'assistant' && message.sources?.length > 0 && <div className="mt-3 border-t border-mf-border/70 pt-2 text-xs leading-5 text-mf-muted"><p className="mb-1 font-semibold text-mf-text">Knowledge sources</p><ul className="space-y-1">{message.sources.map((source) => <li key={source.documentId} className="flex items-start gap-1.5"><FileText size={13} className="mt-0.5 shrink-0 text-mf-accent" aria-hidden="true" /><span>{source.title}</span></li>)}</ul><p className="mt-1">Retrieved references; they may not support every statement above.</p></div>}</div></div>)}
      {pending && <p role="status" className="text-sm text-mf-muted">MediFlow AI is responding…</p>}
      {error && <p role="alert" className="rounded-lg border border-mf-danger/30 bg-mf-danger-soft p-3 text-sm text-mf-danger">{error}</p>}
    </div>
  </div>;
}

export function ConciergeComposer({ compact = false }) {
  const { send, pending } = useConcierge();
  const [draft, setDraft] = useState('');
  const input = useRef(null);
  useLayoutEffect(() => { if (input.current) { input.current.style.height = '48px'; input.current.style.height = Math.min(input.current.scrollHeight, 128) + 'px'; } }, [draft]);
  const submit = async () => { if (pending || !draft.trim()) return; const value = draft; setDraft(''); await send(value); };
  return <div className={'shrink-0 border-t border-mf-border/70 bg-mf-surface ' + (compact ? 'p-3 sm:p-4' : 'w-full p-2 sm:p-3')}><div className={compact ? '' : 'mx-auto max-w-[900px]'}>
    {compact && <p className="mb-2 text-xs leading-5 text-mf-muted">Hospital service information, not medical advice. Do not share personal identifiers, medical records, passwords or payment details. Messages may be processed by an external AI provider.</p>}
    <div className="flex items-end gap-2 rounded-lg border border-mf-border bg-mf-page p-1.5 focus-within:border-mf-accent focus-within:ring-1 focus-within:ring-mf-accent/40"><textarea ref={input} aria-label="Message MediFlow AI" value={draft} onChange={(event) => setDraft(event.target.value.slice(0, 1000))} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submit(); } }} maxLength={1000} rows={1} placeholder="Ask a hospital guidance question…" className="max-h-32 min-h-12 flex-1 resize-none overflow-y-auto bg-transparent px-2 py-3 text-sm text-mf-text outline-none focus-visible:outline-none placeholder:text-mf-muted" /><button type="button" aria-label="Send message" disabled={pending || !draft.trim()} onClick={submit} className="grid size-10 shrink-0 place-items-center rounded-lg bg-mf-accent text-mf-on-accent hover:bg-mf-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mf-accent disabled:opacity-50"><ArrowUp size={19} /></button></div>
    <div className="mt-1 flex items-center justify-between text-[11px] text-mf-muted"><span>Enter to send · Shift+Enter for a new line</span><span>{draft.length}/1000</span></div>

  </div></div>;
}
