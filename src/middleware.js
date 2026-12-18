'use strict';

const crypto = require('crypto');
const { COOKIE_NAME } = require('./config');
const { parseCookies } = require('./helpers');
const { pool } = require('./db');

async function loadSession(req, _res, next) {
  try {
    const cookies = parseCookies(req);
    const token = cookies[COOKIE_NAME];
    if (!token) return next();
    if (!pool.isReady()) return next();
    const [rows] = await pool.query(
      `SELECT s.*, u.status AS user_status
       FROM sessions s
       LEFT JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND s.created_at >= NOW() - INTERVAL 7 DAY`,
      [token]
    );
    if (rows.length > 0 && (!rows[0].user_id || rows[0].user_status === 'approved')) {
      const s = rows[0];
      req.session = {
        token: s.token,
        userId: s.user_id,
        role: s.role,
        email: s.email,
        customerKey: s.customer_key,
        displayName: s.display_name
      };
    } else if (rows.length > 0) {
      await pool.query('DELETE FROM sessions WHERE token = ?', [token]).catch(() => {});
    }
    next();
  } catch (err) {
    next(err);
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.session || !roles.includes(req.session.role)) {
      return res.status(401).json({ ok: false, error: 'Authentication required.' });
    }
    next();
  };
}

async function createSessionCookie(req, res, data) {
  const token = crypto.randomBytes(32).toString('hex');
  await pool.query(
    `INSERT INTO sessions (token, user_id, role, email, customer_key, display_name) VALUES (?, ?, ?, ?, ?, ?)`,
    [token, data.userId || null, data.role, data.email || null, data.customerKey || null, data.displayName]
  );
  const isHttps = req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${isHttps ? '; Secure' : ''}`
  );
  return {
    userId: data.userId || null,
    role: data.role,
    email: data.email || null,
    customerKey: data.customerKey || null,
    displayName: data.displayName
  };
}

function createRateLimiter({ windowMs, max, message, keyFn }) {
  const buckets = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, b] of buckets) {
      if (now >= b.resetAt) buckets.delete(k);
    }
  }, Math.min(windowMs, 300000)).unref();
  return (req, res, next) => {
    const key = keyFn ? keyFn(req) : (req.ip || req.socket.remoteAddress || 'unknown');
    const now = Date.now();
    let b = buckets.get(key);
    if (!b || now >= b.resetAt) {
      b = { count: 0, resetAt: now + windowMs };
      buckets.set(key, b);
    }
    b.count += 1;
    if (b.count > max) {
      const retrySec = Math.max(1, Math.ceil((b.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      return res.status(429).json({ ok: false, error: message || 'Too many requests. Please try again later.' });
    }
    next();
  };
}

const loginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many sign-in attempts. Please wait 15 minutes and try again.',
  keyFn: (req) => `${req.ip || req.socket.remoteAddress}:${String((req.body && req.body.email) || '').trim().toLowerCase()}`
});
const registerLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 10,
  message: 'Too many registration attempts. Please try again later.'
});
const preorderLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 25,
  message: 'Too many order requests. Please slow down.'
});

function corsMiddleware(req, res, next) {
  const origin = req.headers.origin;
  if (origin && /^(https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?|capacitor:\/\/localhost)$/.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
}

function securityHeaders(_req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  );
  next();
}

module.exports = {
  loadSession,
  requireRole,
  createSessionCookie,
  createRateLimiter,
  loginLimiter,
  registerLimiter,
  preorderLimiter,
  corsMiddleware,
  securityHeaders
};
