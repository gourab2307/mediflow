import { API_BASE_URL } from '../../api/config.js';
const endpoint = API_BASE_URL + '/api/ai/chat';

export async function askConcierge(message, history, signal) {
  const timeout = AbortSignal.timeout(35000);
  let response;

  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ message, history }),
      signal: AbortSignal.any([signal, timeout]),
    });
  } catch (error) {
    if (signal.aborted) throw error;

    throw new Error(
      timeout.aborted
        ? 'The request timed out. Please try again.'
        : 'Could not connect to the concierge. Check your connection.'
    );
  }

  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

  if (!response.ok) {
    if (response.status === 503) {
      const body = await response.json().catch(() => null);
      if (body?.message === 'AI concierge is at capacity. Please try again shortly.') {
        throw new Error('The concierge is busy with other requests. Please try again shortly.');
      }
    }
    const messages = {
      400: 'Please check your question and try again.',
      429: 'You have reached the request limit. Please wait 15 minutes.',
      502: 'The AI service encountered a temporary error. Please try again.',
      503: 'The concierge is temporarily unavailable.',
      504: 'The AI took too long to respond. Please try again.',
    };

    throw new Error(
      messages[response.status] ||
      'The concierge could not respond. Please try again.'
    );
  }

  let body;

  try {
    body = await response.json();
  } catch {
    throw new Error('The concierge returned an unreadable response.');
  }

  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

  if (
    body?.success !== true ||
    typeof body.reply !== 'string' ||
    !body.reply.trim()
  ) {
    throw new Error('The concierge returned an unexpected response.');
  }

  const sources = Array.isArray(body.sources) ? body.sources.filter((source) =>
    source && typeof source.documentId === 'string' && typeof source.title === 'string' &&
    source.documentId.length <= 100 && source.title.length <= 160).slice(0, 5) : [];
  return { reply: body.reply.trim(), sources };
}