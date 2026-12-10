const getAllowedOrigins = (env = process.env) => {
  const configured = String(env.CLIENT_URL || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => {
      try { return new URL(value).origin; } catch { return null; }
    })
    .filter(Boolean);
  const development = env.NODE_ENV === 'development'
    ? ['http://localhost:5173', 'http://localhost:3000', 'http://127.0.0.1:5173']
    : [];
  const productionSite = ['https://bloodhero-nagercoil.vercel.app'];
  return new Set([...configured, ...productionSite, ...development]);
};

const isOriginAllowed = (origin, env = process.env) => !origin || getAllowedOrigins(env).has(origin);

module.exports = { getAllowedOrigins, isOriginAllowed };
