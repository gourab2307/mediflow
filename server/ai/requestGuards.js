const WINDOW_MS = 15 * 60 * 1000;
const MAX_REQUESTS = 10;
const MAX_IPS = 10000;
const MAX_ACTIVE_PER_IP = 1;
const MAX_ACTIVE_GLOBAL = 5;

function createGuards({ now = Date.now, maxIps = MAX_IPS, maxRequests = MAX_REQUESTS,
  maxActivePerIp = MAX_ACTIVE_PER_IP, maxActiveGlobal = MAX_ACTIVE_GLOBAL } = {}) {
  const windows = new Map();
  const active = new Map();
  let activeGlobal = 0;
  const ipOf = (req) => req.ip || req.socket.remoteAddress || 'unknown';
  function cleanup(time) {
    for (const [ip, entry] of windows) if (entry.resetAt <= time) windows.delete(ip);
  }
  function rateLimit(req, res, next) {
    const time = now();
    const ip = ipOf(req);
    let entry = windows.get(ip);
    if (entry && entry.resetAt <= time) { windows.delete(ip); entry = null; }
    if (!entry && windows.size >= maxIps) {
      cleanup(time);
      if (windows.size >= maxIps) {
        res.set('Retry-After', String(Math.ceil(WINDOW_MS / 1000)));
        return res.status(429).json({ success: false, message: 'AI capacity is temporarily limited. Please try again later.' });
      }
    }
    if (!entry) { entry = { count: 0, resetAt: time + WINDOW_MS }; windows.set(ip, entry); }
    if (entry.count >= maxRequests) {
      res.set('Retry-After', String(Math.max(1, Math.ceil((entry.resetAt - time) / 1000))));
      return res.status(429).json({ success: false, message: 'Too many requests. Please try again later.' });
    }
    entry.count += 1;
    next();
  }
  function acquire(req) {
    const ip = ipOf(req);
    if (activeGlobal >= maxActiveGlobal || (active.get(ip) || 0) >= maxActivePerIp) return null;
    activeGlobal += 1;
    active.set(ip, (active.get(ip) || 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      activeGlobal -= 1;
      const count = active.get(ip) - 1;
      if (count) active.set(ip, count); else active.delete(ip);
    };
  }
  return { rateLimit, acquire, stats: () => ({ windows: windows.size, activeGlobal, activeIps: active.size }) };
}
module.exports = { createGuards };
