const express = require('express');
const { getConciergeReply } = require('../ai/conciergeService');

const router = express.Router();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_REQUESTS = 10;
const MAX_IPS = 10000;
const requests = new Map();

function rateLimit(req, res, next) {
  const now = Date.now();
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  if (requests.size >= MAX_IPS) {
    for (const [key, entry] of requests) if (entry.resetAt <= now) requests.delete(key);
    if (requests.size >= MAX_IPS && !requests.has(ip)) requests.delete(requests.keys().next().value);
  }
  let entry = requests.get(ip);
  if (!entry || entry.resetAt <= now) entry = { count: 0, resetAt: now + WINDOW_MS };
  entry.count += 1;
  requests.delete(ip);
  requests.set(ip, entry);
  if (entry.count > MAX_REQUESTS) {
    res.set('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
    return res.status(429).json({ success: false, message: 'Too many requests. Please try again later.' });
  }
  next();
}

router.post('/chat', rateLimit, async (req, res) => {
  const message = req.body?.message;
  if (typeof message !== 'string' || !message.trim() || message.length > 1000) {
    return res.status(400).json({ success: false, message: 'Message must be a non-empty string of at most 1,000 characters.' });
  }
  try {
    const reply = await getConciergeReply(message.trim());
    return res.json({ success: true, reply });
  } catch (error) {
    const code = error.code;
    const status = code === 'unavailable' ? 503 : code === 'quota' ? 503 : code === 'timeout' ? 504 : 502;
    const message = code === 'unavailable' ? 'AI concierge is currently unavailable.'
      : code === 'quota' ? 'AI concierge is busy. Please try again later.'
      : code === 'timeout' ? 'AI concierge timed out. Please try again.'
      : 'AI concierge could not respond. Please try again later.';
    return res.status(status).json({ success: false, message });
  }
});

module.exports = router;
