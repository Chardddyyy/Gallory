'use strict';

const { app } = require('../server');
const { initDatabase } = require('../src/db');

let initPromise = null;

module.exports = async (req, res) => {
  if (!initPromise) {
    initPromise = initDatabase().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  try {
    await initPromise;
  } catch (err) {
    console.error('Database initialization failed:', err);
    return res.status(500).json({ ok: false, error: 'Database connection error.' });
  }
  return app(req, res);
};
