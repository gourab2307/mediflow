import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { askConcierge } from './aiApi.js';

const ConciergeContext = createContext(null);
export const suggestions = [
  'How do I book an appointment?',
  'How can I find a doctor?',
  'How can I explore hospital departments?',
  'What can MediFlow AI help me with?',
];

export function recentCompletedHistory(messages) {
  const turns = [];
  for (let i = 0; i < messages.length - 1; i += 1) {
    const user = messages[i];
    const assistant = messages[i + 1];
    if (user.role === 'user' && assistant.role === 'assistant' &&
        typeof user.text === 'string' && user.text.trim() && user.text.length <= 1000 &&
        typeof assistant.text === 'string' && assistant.text.trim() && assistant.text.length <= 3000) {
      turns.push([{ role: 'user', content: user.text }, { role: 'assistant', content: assistant.text }]);
      i += 1;
    }
  }
  const recent = turns.slice(-5);
  let total = recent.flat().reduce((sum, entry) => sum + entry.content.length, 0);
  while (total > 10000 && recent.length) {
    const oldest = recent.shift();
    total -= oldest[0].content.length + oldest[1].content.length;
  }
  return recent.flat();
}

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
      const answer = await askConcierge(message, recentCompletedHistory(messages), controller.signal);
      if (generation.current === currentGeneration) setMessages((current) => [...current, { id: crypto.randomUUID(), role: 'assistant', text: answer.reply, sources: answer.sources }]);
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
  }, [messages]);

  useEffect(() => () => request.current?.abort(), []);
  return <ConciergeContext.Provider value={{ messages, pending, error, send, clear }}>{children}</ConciergeContext.Provider>;
}

export function useConcierge() {
  const value = useContext(ConciergeContext);
  if (!value) throw new Error('ConciergeProvider is required');
  return value;
}
