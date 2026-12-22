const { createHmac, randomBytes } = require('node:crypto');

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const REGISTRATION_WINDOW_MS = 60 * 60 * 1000;
const LOGIN_IP_LIMIT = 30;
const FAILURE_LIMIT = 5;
const REGISTRATION_IP_LIMIT = 5;
const DEFAULT_MAX_IPS = 10000;
const DEFAULT_MAX_FAILURE_KEYS = 20000;

function createAuthRateLimit({ now = Date.now, maxIps = DEFAULT_MAX_IPS,
  maxFailureKeys = DEFAULT_MAX_FAILURE_KEYS, loginIpLimit = LOGIN_IP_LIMIT,
  failureLimit = FAILURE_LIMIT, registrationIpLimit = REGISTRATION_IP_LIMIT } = {}) {
  const loginIps = new Map();
  const registrationIps = new Map();
  const failures = new Map();
  const keySecret = randomBytes(32);
  const ipOf = (req) => req.ip || req.socket?.remoteAddress || 'unknown';
  const retrySeconds = (remaining) => Math.max(1, Math.ceil(remaining / 1000));

  function reject(res, retryAfter) {
    res.set('Retry-After', String(retryAfter));
    return res.status(429).json({ success: false,
      message: 'Too many authentication attempts. Please wait and try again.' });
  }

  function cleanup(bucket, time) {
    for (const [key, entry] of bucket) {
      if (entry.resetAt <= time && !entry.active) bucket.delete(key);
    }
  }

  function capacityRetry(bucket, time, windowMs) {
    let earliest = Infinity;
    for (const entry of bucket.values()) {
      if (!entry.active && entry.resetAt < earliest) earliest = entry.resetAt;
    }
    return retrySeconds(Number.isFinite(earliest) ? earliest - time : windowMs);
  }

  function takeIp(bucket, key, limit, windowMs, time) {
    let entry = bucket.get(key);
    if (entry && entry.resetAt <= time) { bucket.delete(key); entry = undefined; }
    if (!entry && bucket.size >= maxIps) {
      cleanup(bucket, time);
      if (bucket.size >= maxIps) return capacityRetry(bucket, time, windowMs);
    }
    if (!entry) {
      entry = { count: 0, resetAt: time + windowMs };
      bucket.set(key, entry);
    }
    if (entry.count >= limit) return retrySeconds(entry.resetAt - time);
    entry.count += 1;
    return 0;
  }

  function loginIp(req, res, next) {
    const retry = takeIp(loginIps, ipOf(req), loginIpLimit, LOGIN_WINDOW_MS, now());
    return retry ? reject(res, retry) : next();
  }

  function registrationIp(req, res, next) {
    const retry = takeIp(registrationIps, ipOf(req), registrationIpLimit, REGISTRATION_WINDOW_MS, now());
    return retry ? reject(res, retry) : next();
  }

  function reserveFailure(req, normalizedIdentifier) {
    const time = now();
    const key = createHmac('sha256', keySecret)
      .update(ipOf(req)).update('\0').update(normalizedIdentifier).digest('hex');
    let entry = failures.get(key);
    if (entry && entry.resetAt <= time && !entry.active) { failures.delete(key); entry = undefined; }
    if (!entry && failures.size >= maxFailureKeys) {
      cleanup(failures, time);
      if (failures.size >= maxFailureKeys) {
        return { ok: false, retryAfter: capacityRetry(failures, time, LOGIN_WINDOW_MS) };
      }
    }
    if (!entry) {
      entry = { count: 0, active: 0, resetAt: time + LOGIN_WINDOW_MS };
      failures.set(key, entry);
    }
    if (entry.active) return { ok: false, retryAfter: 1 };
    if (entry.count >= failureLimit) return { ok: false, retryAfter: retrySeconds(entry.resetAt - time) };
    entry.active = 1;
    let finished = false;
    return { ok: true, finish(outcome = 'neutral') {
      if (finished) return;
      finished = true;
      entry.active = 0;
      if (failures.get(key) !== entry) return;
      if (outcome === 'success' || entry.resetAt <= now()) failures.delete(key);
      else if (outcome === 'failure') entry.count += 1;
    } };
  }

  return { loginIp, registrationIp, reserveFailure, reject,
    stats: () => ({ loginIps: loginIps.size, registrationIps: registrationIps.size,
      failureKeys: failures.size, activeFailures: [...failures.values()].filter((entry) => entry.active).length }) };
}

const authRateLimit = createAuthRateLimit();
module.exports = { createAuthRateLimit, authRateLimit };
