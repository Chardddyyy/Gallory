'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');
const { PUBLIC_DIR, IS_VERCEL, UPLOAD_MENU_DIR, PROOFS_IMG_DIR, CARDS_IMG_DIR } = require('./config');
const { normalizeKey } = require('./helpers');
const { requireRole } = require('./middleware');

let esbuild = null;
try { esbuild = require('esbuild'); } catch {}

const PUBLIC_FILES = new Set([
  'index.html', 'login.html', 'customer.html', 'admin.html', 'superadmin.html',
  'styles.css', 'app.js', 'sw.js', 'manifest.json',
  'js/index.js', 'js/login.js', 'js/customer.js', 'js/admin.js', 'js/superadmin.js'
]);

const ROLE_ASSETS = {
  'customer.html': ['customer'],
  'js/customer.js': ['customer'],
  'admin.html': ['admin'],
  'js/admin.js': ['admin'],
  'superadmin.html': ['superadmin'],
  'js/superadmin.js': ['superadmin']
};

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/manifest+json; charset=utf-8'
};

const assetCache = new Map();

function getServedAsset(relPath) {
  const fullPath = path.join(PUBLIC_DIR, relPath);
  const stat = fs.statSync(fullPath);
  const cached = assetCache.get(relPath);
  if (cached && cached.mtimeMs === stat.mtimeMs) return cached.body;

  let body = fs.readFileSync(fullPath, 'utf8');
  if (esbuild) {
    try {
      if (relPath.endsWith('.js')) {
        body = esbuild.transformSync(body, {
          loader: 'js', minify: true, drop: ['console', 'debugger'], sourcemap: false
        }).code;
      } else if (relPath.endsWith('.css')) {
        body = esbuild.transformSync(body, {
          loader: 'css', minify: true, sourcemap: false
        }).code;
      } else if (relPath.endsWith('.html')) {
        body = body
          .replace(/<script>([\s\S]*?)<\/script>/g, (_m, code) => {
            const min = esbuild.transformSync(code, {
              loader: 'js', minify: true, drop: ['console', 'debugger'], sourcemap: false
            }).code.trim();
            return `<script>${min}</script>`;
          })
          .replace(/<style>([\s\S]*?)<\/style>/g, (_m, code) => {
            const min = esbuild.transformSync(code, {
              loader: 'css', minify: true, sourcemap: false
            }).code.trim();
            return `<style>${min}</style>`;
          })
          .replace(/<!--[\s\S]*?-->/g, '')
          .replace(/>\s+</g, '><')
          .trim();
      } else if (relPath.endsWith('.json')) {
        body = JSON.stringify(JSON.parse(body));
      }
    } catch { /* fall back to raw on unexpected transform error */ }
  }
  assetCache.set(relPath, { mtimeMs: stat.mtimeMs, body });
  return body;
}

function sendAllowedAsset(req, res, relPath) {
  if (!PUBLIC_FILES.has(relPath)) return res.status(404).send('Not found');

  const allowedRoles = ROLE_ASSETS[relPath];
  if (allowedRoles) {
    if (!req.session || !allowedRoles.includes(req.session.role)) {
      if (relPath.endsWith('.html')) {
        return res.redirect(302, `/login?next=${encodeURIComponent(relPath.replace('.html', ''))}`);
      }
      return res.status(401).type('text/plain').send('Unauthorized');
    }
    res.setHeader('Cache-Control', 'no-store');
  }

  const fullPath = path.join(PUBLIC_DIR, relPath);
  if (!fs.existsSync(fullPath)) {
    if (IS_VERCEL && relPath === 'index.html' && req.path === '/') {
      return res.redirect(302, '/index.html');
    }
    return res.status(404).send('Not found');
  }
  const ext = path.extname(relPath);
  res.setHeader('Content-Type', MIME_MAP[ext] || 'application/octet-stream');
  res.send(getServedAsset(relPath));
}

function registerAssetRoutes(app) {
  // Private uploaded images (role-protected)
  app.use('/images/proofs', requireRole('admin', 'superadmin'), (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  }, express.static(PROOFS_IMG_DIR, { dotfiles: 'deny', index: false }));

  app.use('/images/cards', requireRole('customer', 'admin', 'superadmin'), (req, res, next) => {
    if (req.session.role === 'customer') {
      let decoded = '';
      try { decoded = decodeURIComponent(req.path || ''); } catch { return res.status(400).json({ ok: false, error: 'Bad request.' }); }
      const file = path.basename(decoded);
      const safeKey = normalizeKey(req.session.customerKey).slice(0, 32) || 'member';
      if (!file.startsWith(`card-${safeKey}-`) || decoded.includes('..') || decoded.indexOf('/', 1) !== -1) {
        return res.status(403).json({ ok: false, error: 'Forbidden.' });
      }
    }
    res.setHeader('Cache-Control', 'no-store');
    next();
  }, express.static(CARDS_IMG_DIR, { dotfiles: 'deny', index: false }));

  // Public images (on Vercel, check /tmp uploads first, then bundled public/images)
  if (IS_VERCEL) {
    app.use('/images/menu', express.static(UPLOAD_MENU_DIR, { dotfiles: 'deny', index: false }));
  }
  app.use('/images', express.static(path.join(PUBLIC_DIR, 'images'), { dotfiles: 'deny', index: false }));

  // Extracted page scripts (js/*.js)
  app.get('/js/:file', (req, res) => {
    sendAllowedAsset(req, res, `js/${req.params.file}`);
  });

  // Explicit root public assets (never expose server.js, src/, schema.sql, package.json, .env, etc.)
  app.get(['/', '/index', '/login', '/customer', '/admin', '/superadmin', '/:file'], (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    const raw = req.path === '/' ? 'index.html' : req.path.slice(1);
    const name = raw.includes('.') ? raw : `${raw}.html`;
    sendAllowedAsset(req, res, name);
  });
}

module.exports = { PUBLIC_FILES, ROLE_ASSETS, getServedAsset, registerAssetRoutes };
