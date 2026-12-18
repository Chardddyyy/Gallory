'use strict';

const os = require('os');
const express = require('express');
const { PORT, IS_VERCEL } = require('./src/config');
const { initDatabase } = require('./src/db');
const { corsMiddleware, securityHeaders, loadSession } = require('./src/middleware');
const { registerAssetRoutes } = require('./src/assets');

const publicRoutes = require('./src/routes/public');
const authRoutes = require('./src/routes/auth');
const customerRoutes = require('./src/routes/customer');
const adminRoutes = require('./src/routes/admin');
const superadminRoutes = require('./src/routes/superadmin');
const piercingRoutes = require('./src/routes/piercing');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '5mb' }));
app.use(corsMiddleware);
app.use(securityHeaders);
if (IS_VERCEL) {
  let dbInitPromise = null;
  app.use((req, res, next) => {
    if (req.path === '/api/gallery' || (!req.path.startsWith('/api/') && !['/customer', '/customer.html', '/admin', '/admin.html', '/superadmin', '/superadmin.html', '/js/customer.js', '/js/admin.js', '/js/superadmin.js'].includes(req.path) && !req.path.startsWith('/images/proofs') && !req.path.startsWith('/images/cards'))) {
      return next();
    }
    if (IS_VERCEL && !process.env.DB_HOST && !process.env.DATABASE_URL && !process.env.MYSQL_URL) {
      return res.status(503).json({
        ok: false,
        error: 'Database not configured. Add DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, and DB_SSL=true in Vercel Settings > Environment Variables (Production), then Redeploy.'
      });
    }
    if (!dbInitPromise) {
      dbInitPromise = initDatabase().catch((err) => {
        dbInitPromise = null;
        throw err;
      });
    }
    dbInitPromise.then(() => next()).catch((err) => {
      console.error('Vercel DB init error:', err && err.code, err && err.message);
      let msg = `Database unavailable: ${err.code || err.message}`;
      if (err && err.code === 'ER_ACCESS_DENIED_ERROR') {
        msg = `ER_ACCESS_DENIED_ERROR (${err.sqlMessage || err.message}) — Verify DB_USER, DB_PASSWORD (re-generate in TiDB Cloud), and DB_NAME=gallory_naic in Vercel, then Redeploy.`;
      } else if (err && err.code === 'INVALID_DB_NAME') {
        msg = err.message;
      }
      if (req.path.startsWith('/api/')) {
        return res.status(503).json({ ok: false, error: msg });
      }
      return res.status(503).type('text/plain').send(msg);
    });
  });
}
app.use(loadSession);

// API routes
app.use(publicRoutes);
app.use(authRoutes);
app.use(customerRoutes);
app.use(adminRoutes);
app.use(superadminRoutes);
app.use(piercingRoutes);

// Allowlisted frontend assets & protected uploads
registerAssetRoutes(app);

// Multer & generic error handler
app.use((err, _req, res, _next) => {
  if (err && (err.name === 'MulterError' || /Only image files/.test(err.message))) {
    return res.status(400).json({ ok: false, error: err.message });
  }
  console.error(err);
  res.status(500).json({ ok: false, error: 'Server error. Please try again.' });
});

async function startServer() {
  await initDatabase();
  return new Promise((resolve) => {
    const server = app.listen(PORT, '0.0.0.0', () => {
      console.log(`Gallory Naic running at http://localhost:${PORT}`);
      for (const list of Object.values(os.networkInterfaces())) {
        for (const n of (list || [])) {
          if (n.family === 'IPv4' && !n.internal) {
            console.log(`LAN (Android/other devices): http://${n.address}:${PORT}`);
          }
        }
      }
      resolve(server);
    });
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('Failed to initialize MySQL:', err.message);
    process.exit(1);
  });
}

app.app = app;
app.startServer = startServer;
module.exports = app;
