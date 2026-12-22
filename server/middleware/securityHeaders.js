function securityHeaders(req, res, next) {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'DENY');
  res.set('Referrer-Policy', 'no-referrer');
  if (process.env.NODE_ENV === 'production') {
    res.set('Strict-Transport-Security', 'max-age=31536000');
  }
  next();
}

function privateApiCache(req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  next();
}

module.exports = { securityHeaders, privateApiCache };
