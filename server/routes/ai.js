const express = require('express');
const { getConciergeReply } = require('../ai/conciergeService');
const { screenInput } = require('../ai/privacySafety');

const router = express.Router();
const { createGuards } = require('../ai/requestGuards');
const guards = createGuards();

router.use((req, res, next) => {
  if (!req.is('application/json')) return res.status(415).json({ success: false, message: 'Content-Type must be application/json.' });
  next();
});
router.use(guards.rateLimit);
router.use(express.json({ limit: '32kb', strict: true }));
router.use((error, req, res, next) => {
  if (error.type === 'entity.too.large') return res.status(413).json({ success: false, message: 'AI request body is too large.' });
  if (error instanceof SyntaxError && 'body' in error) return res.status(400).json({ success: false, message: 'Invalid JSON body.' });
  next(error);
});

function validHistory(history) {
  if (!Array.isArray(history) || history.length > 10 || history.length % 2 !== 0) return false;
  let total = 0;
  return history.every((entry, index) => {
    const role = index % 2 === 0 ? 'user' : 'assistant';
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
        Object.keys(entry).length !== 2 || entry.role !== role ||
        typeof entry.content !== 'string' || !entry.content.trim() ||
        entry.content.length > (role === 'user' ? 1000 : 3000)) return false;
    total += entry.content.length;
    return total <= 10000;
  });
}

router.post('/chat', async (req, res) => {
  const message = req.body?.message;
  if (typeof message !== 'string' || !message.trim() || message.length > 1000) {
    return res.status(400).json({ success: false, message: 'Message must be a non-empty string of at most 1,000 characters.' });
  }
  const history = req.body?.history === undefined ? [] : req.body.history;
  if (!validHistory(history)) {
    return res.status(400).json({ success: false, message: 'Invalid conversation history.' });
  }
  const localResponse = screenInput(message, history);
  if (localResponse) return res.json({ success: true, reply: localResponse.reply });
  const release = guards.acquire(req);
  if (!release) {
    res.set('Retry-After', '1');
    return res.status(503).json({ success: false, message: 'AI concierge is at capacity. Please try again shortly.' });
  }
  const controller = new AbortController();
  const onClose = () => { if (!res.writableEnded) controller.abort({ code: 'client' }); };
  res.on('close', onClose);
  const work = new Set();
  const metrics = { generationCalls: 0, retrievalCalls: 0, tokenUsage: {} };
  const started = Date.now();
  let outcome = 'failure';
  try {
    const answer = await getConciergeReply(message.trim(), history, { work, metrics, signal: controller.signal });
    outcome = 'success';
    return res.json({ success: true, reply: answer.reply, ...(answer.sources?.length ? { sources: answer.sources } : {}) });
  } catch (error) {
    const code = error.code;
    outcome = code || 'failure';
    if (code === 'cancelled' && (res.destroyed || controller.signal.aborted)) return;
    const status = ['unavailable', 'quota', 'rate_limited'].includes(code) ? 503 : code === 'timeout' ? 504 : 502;
    const message = code === 'unavailable' ? 'AI concierge is currently unavailable.'
      : code === 'quota' ? 'AI concierge is busy. Please try again later.'
      : code === 'rate_limited' ? 'AI provider is busy. Please try again later.'
      : code === 'timeout' ? 'AI concierge timed out. Please try again.'
      : 'AI concierge could not respond. Please try again later.';
    return res.status(status).json({ success: false, message });
  } finally {
    res.off('close', onClose);
    await Promise.allSettled([...work]);
    release();
    if (process.env.AI_USAGE_DIAGNOSTICS === 'true') console.log('[AI Usage]', {
      outcome, generationCalls: metrics.generationCalls, retrievalCalls: metrics.retrievalCalls,
      elapsedMs: Date.now() - started, ...(Object.keys(metrics.tokenUsage).length ? { tokenUsage: metrics.tokenUsage } : {}),
    });
  }
});

module.exports = router;
