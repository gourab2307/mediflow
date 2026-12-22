const WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_LIMIT = 60;
const DEFAULT_MAX_IPS = 10000;

function createPublicRateLimit({ now = Date.now, limit = DEFAULT_LIMIT, maxIps = DEFAULT_MAX_IPS } = {}) {
  const windows = new Map();
  const retrySeconds = (ms) => Math.max(1, Math.ceil(ms / 1000));

  function middleware(req, res, next) {
    const time = now();
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    let entry = windows.get(ip);
    if (entry?.resetAt <= time) { windows.delete(ip); entry = undefined; }
    if (!entry && windows.size >= maxIps) {
      for (const [key, value] of windows) {
        if (value.resetAt <= time) windows.delete(key);
      }
      if (windows.size >= maxIps) {
        let earliest = Infinity;
        for (const value of windows.values()) earliest = Math.min(earliest, value.resetAt);
        return reject(res, retrySeconds(earliest - time));
      }
    }
    if (!entry) {
      entry = { count: 0, resetAt: time + WINDOW_MS };
      windows.set(ip, entry);
    }
    if (entry.count >= limit) return reject(res, retrySeconds(entry.resetAt - time));
    entry.count += 1;
    return next();
  }

  function reject(res, retryAfter) {
    res.set('Retry-After', String(retryAfter));
    res.set('Cache-Control', 'private, no-store');
    return res.status(429).json({ success: false, message: 'Too many directory requests. Please wait and try again.' });
  }

  middleware.stats = () => windows.size;
  return middleware;
}

module.exports = { createPublicRateLimit };
