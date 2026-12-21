import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { askConcierge } from './aiApi.js';

const ConciergeContext = createContext(null);
export const suggestions = [
  'How do I book an appointment?',
  'How can I find a doctor?',
  'How can I explore hospital departments?',
  'What can MediFlow AI help me with?',
];

export function ConciergeProvider({ children }) {
  const [messages, setMessages] = useState([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(null);
  const generation = useRef(0);
  const busy = useRef(false);

  const clear = useCallback(() => {
    generation.current += 1;
    request.current?.abort();
    request.current = null;
    busy.current = false;
    setMessages([]);
    setPending(false);
    setError('');
  }, []);

  const send = useCallback(async (value) => {
    const message = value.trim();
    if (!message || message.length > 1000 || busy.current) return false;
    busy.current = true;
    setPending(true);
    setError('');
    setMessages((current) => [...current, { id: crypto.randomUUID(), role: 'user', text: message }]);
    const controller = new AbortController();
    request.current = controller;
    const currentGeneration = generation.current;
    try {
      const reply = await askConcierge(message, controller.signal);
      if (generation.current === currentGeneration) setMessages((current) => [...current, { id: crypto.randomUUID(), role: 'assistant', text: reply }]);
    } catch (failure) {
      if (generation.current === currentGeneration && !controller.signal.aborted) setError(failure.message);
    } finally {
      if (generation.current === currentGeneration) {
        busy.current = false;
        request.current = null;
        setPending(false);
      }
    }
    return true;
  }, []);

  useEffect(() => () => request.current?.abort(), []);
  return <ConciergeContext.Provider value={{ messages, pending, error, send, clear }}>{children}</ConciergeContext.Provider>;
}

export function useConcierge() {
  const value = useContext(ConciergeContext);
  if (!value) throw new Error('ConciergeProvider is required');
  return value;
}
