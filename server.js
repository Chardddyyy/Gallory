'use strict';

const os = require('os');
const express = require('express');
const { PORT } = require('./src/config');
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

module.exports = { app, startServer };
