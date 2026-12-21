const endpoint = 'http://localhost:5001/api/ai/chat';

export async function askConcierge(message, history, signal) {
  const timeout = AbortSignal.timeout(20000);
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ message, history }),
      signal: AbortSignal.any([signal, timeout]),
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error(timeout.aborted ? 'The request timed out. Please try again.' : 'Could not connect to the concierge. Check your connection.');
  }
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  if (!response.ok) {
    const messages = { 400: 'Please check your question and try again.', 429: 'You have reached the request limit. Please wait 15 minutes.', 503: 'The concierge is temporarily unavailable.' };
    throw new Error(messages[response.status] || 'The concierge could not respond. Please try again.');
  }
  let body;
  try { body = await response.json(); } catch { throw new Error('The concierge returned an unreadable response.'); }
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  if (body?.success !== true || typeof body.reply !== 'string' || !body.reply.trim()) throw new Error('The concierge returned an unexpected response.');
  return body.reply.trim();
}
