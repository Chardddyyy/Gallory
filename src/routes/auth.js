'use strict';

const express = require('express');
const { COOKIE_NAME } = require('../config');
const { normalizeKey, isValidEmail, hashPassword, verifyPassword } = require('../helpers');
const { pool, ensureCustomer, allocateUniqueCustomerKey } = require('../db');
const { createSessionCookie, loginLimiter, registerLimiter } = require('../middleware');

const router = express.Router();

router.get('/api/auth/me', (req, res) => {
  res.json({ ok: true, session: req.session || null });
});

router.post('/api/auth/login', loginLimiter, async (req, res, next) => {
  try {
    const email = String((req.body && req.body.email) || '').trim().toLowerCase();
    const password = String((req.body && req.body.password) || '');
    if (!email || !password) {
      return res.status(400).json({ ok: false, error: 'Enter both your email and password.' });
    }
    if (password.length > 128) {
      return res.status(400).json({ ok: false, error: 'Invalid email or password.' });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ ok: false, error: 'Please use a valid @gmail.com email address.' });
    }
    const [rows] = await pool.query('SELECT * FROM users WHERE email = ?', [email]);
    if (rows.length === 0 || !verifyPassword(password, rows[0].password_salt, rows[0].password_hash)) {
      return res.status(401).json({ ok: false, error: 'Invalid email or password.' });
    }
    const user = rows[0];
    if (user.status === 'pending') {
      return res.status(403).json({
        ok: false,
        error: 'Your account is pending approval from an Admin or Super Admin.'
      });
    }
    if (user.status === 'rejected') {
      return res.status(403).json({
        ok: false,
        error: 'Your account request was declined. Please contact the store.'
      });
    }

    let cKey = user.customer_key;
    if (user.role === 'customer') {
      if (!cKey) cKey = await allocateUniqueCustomerKey(pool, user.full_name, user.id);
      const cust = await ensureCustomer(pool, user.full_name, cKey);
      cKey = cust.customer_key;
      if (user.customer_key !== cKey) {
        await pool.query('UPDATE users SET customer_key = ? WHERE id = ?', [cKey, user.id]);
      }
    }

    const session = await createSessionCookie(req, res, {
      userId: user.id,
      role: user.role,
      email: user.email,
      customerKey: cKey,
      displayName: user.full_name
    });
    const redirect = user.role === 'superadmin' ? 'superadmin.html' : user.role === 'admin' ? 'admin.html' : 'customer.html';
    res.json({ ok: true, session, redirect });
  } catch (err) { next(err); }
});

router.post('/api/auth/register', registerLimiter, async (req, res, next) => {
  try {
    const fullName = String((req.body && req.body.fullName) || '').trim();
    const email = String((req.body && req.body.email) || '').trim().toLowerCase();
    const password = String((req.body && req.body.password) || '');
    const acceptedTerms = req.body && req.body.acceptedTerms === true;
    const requestedRole = String((req.body && req.body.role) || 'customer').toLowerCase();
    const role = requestedRole === 'admin' ? 'admin' : 'customer';

    if (!normalizeKey(fullName)) {
      return res.status(400).json({ ok: false, error: 'Enter your full name.' });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ ok: false, error: 'Please use a valid @gmail.com email address.' });
    }
    if (password.length < 6 || password.length > 128) {
      return res.status(400).json({ ok: false, error: 'Password must be between 6 and 128 characters.' });
    }
    if (!acceptedTerms) {
      return res.status(400).json({ ok: false, error: 'You must agree to the Terms of Use and Privacy Policy.' });
    }

    const [exists] = await pool.query('SELECT id FROM users WHERE email = ?', [email]);
    if (exists.length > 0) {
      return res.status(409).json({ ok: false, error: 'An account with this email already exists.' });
    }

    const { salt, hash } = hashPassword(password);
    const cKey = role === 'customer' ? await allocateUniqueCustomerKey(pool, fullName) : null;
    await pool.query(
      `INSERT INTO users (full_name, email, password_salt, password_hash, role, status, customer_key)
       VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
      [fullName.slice(0, 120), email, salt, hash, role, cKey]
    );

    res.status(201).json({
      ok: true,
      message: 'Account created and sent for approval. You can sign in once an Admin or Super Admin approves your account.'
    });
  } catch (err) { next(err); }
});

router.post('/api/auth/logout', async (req, res, next) => {
  try {
    if (req.session && req.session.token) {
      await pool.query('DELETE FROM sessions WHERE token = ?', [req.session.token]);
    }
    res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
