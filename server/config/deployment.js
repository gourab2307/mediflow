function corsOrigins(env = process.env) {
  const value = env.CORS_ORIGINS?.trim();
  if (!value && env.NODE_ENV !== 'production') return ['http://localhost:5173'];
  if (!value) throw new Error('CORS_ORIGINS is required in production.');
  const origins = value.split(',').map((item) => item.trim());
  if (origins.some((origin) => {
    try {
      const url = new URL(origin);
      return !['http:', 'https:'].includes(url.protocol) || url.origin !== origin || origin === '*';
    } catch { return true; }
  })) throw new Error('CORS_ORIGINS must contain exact HTTP(S) origins.');
  return [...new Set(origins)];
}

function validateBackendConfig(env = process.env) {
  if (!env.MONGODB_URI?.trim()) throw new Error('MONGODB_URI is required.');
  if (!env.JWT_SECRET?.trim()) throw new Error('JWT_SECRET is required.');
  const port = env.PORT === undefined || env.PORT === '' ? 5001 : Number(env.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port.');
  return { port, origins: corsOrigins(env) };
}

module.exports = { corsOrigins, validateBackendConfig };
