'use strict';

const express = require('express');
const { makeOrderId, formatTime12h } = require('../helpers');
const { pool } = require('../db');
const { requireRole, createRateLimiter } = require('../middleware');

const router = express.Router();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

const requestLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 15,
  message: 'Too many piercing schedule requests. Please try again later.'
});

function toIsoDate(val) {
  if (!val) return '';
  if (val instanceof Date) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(val).slice(0, 10);
}

function todayIsoLocal() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const VALID_DAY_STATUSES = new Set(['open', 'closed', 'store_closed']);

function formatDayRow(r) {
  return {
    slotDate: toIsoDate(r.slot_date),
    status: VALID_DAY_STATUSES.has(r.status) ? r.status : 'open',
    hoursLabel: r.hours_label || '',
    note: r.note || '',
    updatedBy: r.updated_by || ''
  };
}

function formatRequestRow(r) {
  return {
    id: r.id,
    customerName: r.customer_name,
    customerEmail: r.customer_email || '',
    slotDate: toIsoDate(r.slot_date),
    preferredTime: r.preferred_time,
    placement: r.placement,
    note: r.note || '',
    status: r.status,
    adminNote: r.admin_note || '',
    reviewedBy: r.reviewed_by || '',
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

// Get calendar overrides + request counts for a given month (YYYY-MM)
router.get('/api/piercing/calendar', requireRole('customer', 'admin', 'superadmin'), async (req, res, next) => {
  try {
    const now = new Date();
    const fallbackMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const month = MONTH_RE.test(String(req.query.month || '')) ? String(req.query.month) : fallbackMonth;
    const [y, m] = month.split('-').map(Number);
    const start = `${y}-${String(m).padStart(2, '0')}-01`;
    const lastDay = new Date(y, m, 0).getDate();
    const end = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

    const [dayRows] = await pool.query(
      'SELECT * FROM piercing_calendar WHERE slot_date BETWEEN ? AND ? ORDER BY slot_date ASC',
      [start, end]
    );

    const isStaff = req.session.role === 'admin' || req.session.role === 'superadmin';
    const counts = {};
    const myDates = {};

    if (isStaff) {
      const [cntRows] = await pool.query(
        `SELECT slot_date, status, COUNT(*) AS c
         FROM piercing_requests
         WHERE slot_date BETWEEN ? AND ? AND status IN ('pending', 'approved')
         GROUP BY slot_date, status`,
        [start, end]
      );
      for (const r of cntRows) {
        const d = toIsoDate(r.slot_date);
        if (!counts[d]) counts[d] = { pending: 0, approved: 0 };
        counts[d][r.status] = Number(r.c);
      }
    } else if (req.session.userId) {
      const [myRows] = await pool.query(
        `SELECT slot_date, status
         FROM piercing_requests
         WHERE user_id = ? AND slot_date BETWEEN ? AND ? AND status IN ('pending', 'approved')`,
        [req.session.userId, start, end]
      );
      for (const r of myRows) {
        const d = toIsoDate(r.slot_date);
        // Prefer 'approved' over 'pending' if customer has both on same day
        if (myDates[d] !== 'approved') myDates[d] = r.status;
      }
    }

    res.json({
      ok: true,
      month,
      today: todayIsoLocal(),
      days: dayRows.map(formatDayRow),
      counts,
      myDates
    });
  } catch (err) { next(err); }
});

function expandDateRange(startIso, endIso) {
  if (!endIso || !DATE_RE.test(endIso) || endIso < startIso) return [startIso];
  const out = [];
  const [sy, sm, sd] = startIso.split('-').map(Number);
  const [ey, em, ed] = endIso.split('-').map(Number);
  const cur = new Date(sy, sm - 1, sd);
  const end = new Date(ey, em - 1, ed);
  while (cur <= end && out.length < 62) {
    out.push(toIsoDate(cur));
    cur.setDate(cur.getDate() + 1);
  }
  return out;
}

// Super Admin: create or update a calendar date (or optional date range)
router.put('/api/piercing/calendar/:date', requireRole('superadmin'), async (req, res, next) => {
  try {
    const slotDate = String(req.params.date || '');
    if (!DATE_RE.test(slotDate)) {
      return res.status(400).json({ ok: false, error: 'Invalid date format (use YYYY-MM-DD).' });
    }
    const endDate = String((req.body && req.body.endDate) || '').trim();
    if (endDate && (!DATE_RE.test(endDate) || endDate < slotDate)) {
      return res.status(400).json({ ok: false, error: 'End date must be on or after start date.' });
    }
    const rawStatus = String((req.body && req.body.status) || 'open');
    const status = VALID_DAY_STATUSES.has(rawStatus) ? rawStatus : 'open';
    const hoursLabel = String((req.body && req.body.hoursLabel) || '').trim().slice(0, 80);
    const note = String((req.body && req.body.note) || '').trim().slice(0, 255);
    const dates = expandDateRange(slotDate, endDate);

    for (const d of dates) {
      await pool.query(
        `INSERT INTO piercing_calendar (slot_date, status, hours_label, note, updated_by)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           status = VALUES(status),
           hours_label = VALUES(hours_label),
           note = VALUES(note),
           updated_by = VALUES(updated_by)`,
        [d, status, hoursLabel, note, req.session.displayName]
      );
    }
    const [rows] = await pool.query('SELECT * FROM piercing_calendar WHERE slot_date = ?', [slotDate]);
    res.json({ ok: true, updatedCount: dates.length, day: formatDayRow(rows[0]) });
  } catch (err) { next(err); }
});

// Super Admin: reset a date (or optional date range via ?end=YYYY-MM-DD) back to default
router.delete('/api/piercing/calendar/:date', requireRole('superadmin'), async (req, res, next) => {
  try {
    const slotDate = String(req.params.date || '');
    if (!DATE_RE.test(slotDate)) {
      return res.status(400).json({ ok: false, error: 'Invalid date format (use YYYY-MM-DD).' });
    }
    const endDate = String(req.query.end || '').trim();
    if (endDate && DATE_RE.test(endDate) && endDate >= slotDate) {
      await pool.query('DELETE FROM piercing_calendar WHERE slot_date BETWEEN ? AND ?', [slotDate, endDate]);
    } else {
      await pool.query('DELETE FROM piercing_calendar WHERE slot_date = ?', [slotDate]);
    }
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// List piercing requests (customer: own only; admin & superadmin: all)
router.get('/api/piercing/requests', requireRole('customer', 'admin', 'superadmin'), async (req, res, next) => {
  try {
    const isStaff = req.session.role === 'admin' || req.session.role === 'superadmin';
    const statusFilter = String(req.query.status || '');
    const where = [];
    const params = [];

    if (!isStaff) {
      where.push('user_id = ?');
      params.push(req.session.userId || 0);
    }
    if (['pending', 'approved', 'declined', 'cancelled'].includes(statusFilter)) {
      where.push('status = ?');
      params.push(statusFilter);
    }

    const sqlWhere = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [rows] = await pool.query(
      `SELECT * FROM piercing_requests ${sqlWhere}
       ORDER BY FIELD(status, 'pending', 'approved', 'declined', 'cancelled'), slot_date ASC, created_at DESC
       LIMIT 200`,
      params
    );

    let pendingCount = 0;
    if (isStaff) {
      const [[pRow]] = await pool.query("SELECT COUNT(*) AS c FROM piercing_requests WHERE status = 'pending'");
      pendingCount = Number(pRow.c);
    } else {
      pendingCount = rows.filter((r) => r.status === 'pending').length;
    }

    res.json({ ok: true, requests: rows.map(formatRequestRow), pendingCount });
  } catch (err) { next(err); }
});

// Customer: submit a piercing schedule request
router.post('/api/piercing/requests', requestLimiter, requireRole('customer'), async (req, res, next) => {
  try {
    const slotDate = String((req.body && req.body.slotDate) || '').trim();
    const rawTime = String((req.body && req.body.preferredTime) || '').trim();
    const placement = String((req.body && req.body.placement) || '').trim().slice(0, 120);
    const note = String((req.body && req.body.note) || '').trim().slice(0, 255);

    if (!DATE_RE.test(slotDate)) {
      return res.status(400).json({ ok: false, error: 'Please select a valid date from the calendar.' });
    }
    if (slotDate < todayIsoLocal()) {
      return res.status(400).json({ ok: false, error: 'Please choose today or a future date.' });
    }
    if (!rawTime) {
      return res.status(400).json({ ok: false, error: 'Please select a preferred time.' });
    }
    if (!placement) {
      return res.status(400).json({ ok: false, error: 'Please choose or enter a piercing placement.' });
    }

    const [dayRows] = await pool.query('SELECT status FROM piercing_calendar WHERE slot_date = ?', [slotDate]);
    if (dayRows.length > 0 && dayRows[0].status === 'store_closed') {
      return res.status(400).json({ ok: false, error: 'The store is closed on that date. Please pick another date.' });
    }
    if (dayRows.length > 0 && dayRows[0].status === 'closed') {
      return res.status(400).json({ ok: false, error: 'Piercing is unavailable on that date. Please pick another date.' });
    }

    const [[pend]] = await pool.query(
      "SELECT COUNT(*) AS c FROM piercing_requests WHERE user_id = ? AND status = 'pending'",
      [req.session.userId || 0]
    );
    if (Number(pend.c) >= 3) {
      return res.status(400).json({ ok: false, error: 'You already have 3 pending piercing requests. Wait for approval or cancel one first.' });
    }

    const id = makeOrderId('PRC');
    const preferredTime = formatTime12h(rawTime);
    await pool.query(
      `INSERT INTO piercing_requests (id, user_id, customer_key, customer_name, customer_email, slot_date, preferred_time, placement, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, req.session.userId || 0, req.session.customerKey || null, req.session.displayName, req.session.email || '', slotDate, preferredTime, placement, note]
    );
    const [rows] = await pool.query('SELECT * FROM piercing_requests WHERE id = ?', [id]);
    res.status(201).json({ ok: true, request: formatRequestRow(rows[0]) });
  } catch (err) { next(err); }
});

// Customer: cancel own pending piercing request
router.patch('/api/piercing/requests/:id/cancel', requireRole('customer'), async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      'SELECT id, user_id, status FROM piercing_requests WHERE id = ?',
      [req.params.id]
    );
    if (rows.length === 0 || Number(rows[0].user_id) !== Number(req.session.userId)) {
      return res.status(404).json({ ok: false, error: 'Request not found.' });
    }
    if (rows[0].status !== 'pending') {
      return res.status(400).json({ ok: false, error: 'Only pending requests can be cancelled.' });
    }
    await pool.query("UPDATE piercing_requests SET status = 'cancelled' WHERE id = ?", [rows[0].id]);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// Super Admin: approve or decline a piercing request
router.patch('/api/piercing/requests/:id/status', requireRole('superadmin'), async (req, res, next) => {
  try {
    const status = String((req.body && req.body.status) || '');
    const adminNote = String((req.body && req.body.adminNote) || '').trim().slice(0, 255);
    if (!['approved', 'declined'].includes(status)) {
      return res.status(400).json({ ok: false, error: 'Status must be approved or declined.' });
    }
    const [rows] = await pool.query('SELECT id, status FROM piercing_requests WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ ok: false, error: 'Request not found.' });
    await pool.query(
      'UPDATE piercing_requests SET status = ?, admin_note = ?, reviewed_by = ? WHERE id = ?',
      [status, adminNote, req.session.displayName, rows[0].id]
    );
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// Super Admin: create a manual piercing schedule (walk-in / message booking)
router.post('/api/piercing/requests/admin', requireRole('superadmin'), async (req, res, next) => {
  try {
    const customerName = String((req.body && req.body.customerName) || '').trim().slice(0, 120);
    const customerEmail = String((req.body && req.body.customerEmail) || '').trim().slice(0, 190);
    const slotDate = String((req.body && req.body.slotDate) || '').trim();
    const rawTime = String((req.body && req.body.preferredTime) || '').trim();
    const placement = String((req.body && req.body.placement) || '').trim().slice(0, 120);
    const note = String((req.body && req.body.note) || '').trim().slice(0, 255);
    const adminNote = String((req.body && req.body.adminNote) || '').trim().slice(0, 255);
    const rawStatus = String((req.body && req.body.status) || 'approved');
    const status = ['pending', 'approved', 'declined', 'cancelled'].includes(rawStatus) ? rawStatus : 'approved';

    if (!customerName) return res.status(400).json({ ok: false, error: 'Enter customer name.' });
    if (!DATE_RE.test(slotDate)) return res.status(400).json({ ok: false, error: 'Select a valid date.' });
    if (!rawTime) return res.status(400).json({ ok: false, error: 'Enter preferred time.' });
    if (!placement) return res.status(400).json({ ok: false, error: 'Enter piercing placement.' });

    const id = makeOrderId('PRC');
    const preferredTime = formatTime12h(rawTime);
    await pool.query(
      `INSERT INTO piercing_requests (id, user_id, customer_key, customer_name, customer_email, slot_date, preferred_time, placement, note, status, admin_note, reviewed_by)
       VALUES (?, 0, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, customerName, customerEmail, slotDate, preferredTime, placement, note, status, adminNote, req.session.displayName]
    );
    const [rows] = await pool.query('SELECT * FROM piercing_requests WHERE id = ?', [id]);
    res.status(201).json({ ok: true, request: formatRequestRow(rows[0]) });
  } catch (err) { next(err); }
});

// Super Admin: edit any piercing schedule / request (reschedule, update fields)
router.put('/api/piercing/requests/:id', requireRole('superadmin'), async (req, res, next) => {
  try {
    const [existing] = await pool.query('SELECT * FROM piercing_requests WHERE id = ?', [req.params.id]);
    if (existing.length === 0) return res.status(404).json({ ok: false, error: 'Request not found.' });
    const cur = existing[0];

    const customerName = String((req.body && req.body.customerName) ?? cur.customer_name).trim().slice(0, 120);
    const customerEmail = String((req.body && req.body.customerEmail) ?? cur.customer_email).trim().slice(0, 190);
    const slotDate = String((req.body && req.body.slotDate) ?? toIsoDate(cur.slot_date)).trim();
    const rawTime = String((req.body && req.body.preferredTime) ?? cur.preferred_time).trim();
    const placement = String((req.body && req.body.placement) ?? cur.placement).trim().slice(0, 120);
    const note = String((req.body && req.body.note) ?? cur.note).trim().slice(0, 255);
    const adminNote = String((req.body && req.body.adminNote) ?? cur.admin_note).trim().slice(0, 255);
    const rawStatus = String((req.body && req.body.status) ?? cur.status);
    const status = ['pending', 'approved', 'declined', 'cancelled'].includes(rawStatus) ? rawStatus : cur.status;

    if (!customerName) return res.status(400).json({ ok: false, error: 'Customer name is required.' });
    if (!DATE_RE.test(slotDate)) return res.status(400).json({ ok: false, error: 'Invalid date.' });
    if (!rawTime) return res.status(400).json({ ok: false, error: 'Time is required.' });
    if (!placement) return res.status(400).json({ ok: false, error: 'Placement is required.' });

    const preferredTime = formatTime12h(rawTime);
    await pool.query(
      `UPDATE piercing_requests
       SET customer_name = ?, customer_email = ?, slot_date = ?, preferred_time = ?, placement = ?, note = ?, status = ?, admin_note = ?, reviewed_by = ?
       WHERE id = ?`,
      [customerName, customerEmail, slotDate, preferredTime, placement, note, status, adminNote, req.session.displayName, cur.id]
    );
    const [rows] = await pool.query('SELECT * FROM piercing_requests WHERE id = ?', [cur.id]);
    res.json({ ok: true, request: formatRequestRow(rows[0]) });
  } catch (err) { next(err); }
});

// Super Admin: delete a piercing schedule / request
router.delete('/api/piercing/requests/:id', requireRole('superadmin'), async (req, res, next) => {
  try {
    const [result] = await pool.query('DELETE FROM piercing_requests WHERE id = ?', [req.params.id]);
    if (result.affectedRows === 0) return res.status(404).json({ ok: false, error: 'Request not found.' });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
