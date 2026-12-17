// Optional password for the panel. A local panel on 127.0.0.1 needs none; a panel reachable
// from other machines (Docker, Render) must set PANEL_PASSWORD, and server.js refuses to start
// on a non-loopback host without it. HTTP Basic auth: any user name, the password is checked.
const crypto = require('node:crypto');

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
const isLoopback = (host) => LOOPBACK.has(String(host || '').toLowerCase());

function safeEqual(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

/** Express middleware; a no-op without a password. /api/health stays open for platform health checks. */
function basicAuth(password) {
  if (!password) return (req, res, next) => next();
  return (req, res, next) => {
    if (req.path === '/api/health') return next();
    const m = /^Basic ([A-Za-z0-9+/=]+)$/.exec(req.get('authorization') || '');
    if (m) {
      const decoded = Buffer.from(m[1], 'base64').toString('utf8');
      const given = decoded.slice(decoded.indexOf(':') + 1);
      if (decoded.includes(':') && safeEqual(given, password)) return next();
    }
    res.set('WWW-Authenticate', 'Basic realm="promo-radar", charset="UTF-8"');
    res.status(401).json({ error: 'password required' });
  };
}

module.exports = { basicAuth, isLoopback };
