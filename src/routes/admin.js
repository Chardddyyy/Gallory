'use strict';

const express = require('express');
const {
  normalizeKey, makeOrderId, parseJsonCol,
  formatCustomerRow, formatPreOrderRow, formatSaleRow
} = require('../helpers');
const { pool, ensureCustomer, allocateUniqueCustomerKey } = require('../db');
const { requireRole } = require('../middleware');
const { executeCompleteSale } = require('../salesService');

const router = express.Router();

router.get('/api/admin/users', requireRole('admin', 'superadmin'), async (req, res, next) => {
  try {
    const isSuper = req.session.role === 'superadmin';
    const [rows] = await pool.query(
      `SELECT id, full_name, email, role, status, approved_by, created_at
       FROM users
       ${isSuper ? '' : "WHERE role = 'customer'"}
       ORDER BY FIELD(status, 'pending', 'approved', 'rejected'), created_at DESC`
    );
    res.json({
      ok: true,
      users: rows.map((r) => ({
        id: r.id,
        fullName: r.full_name,
        email: r.email,
        role: r.role,
        status: r.status,
        approvedBy: r.approved_by,
        createdAt: r.created_at
      }))
    });
  } catch (err) { next(err); }
});

router.patch('/api/admin/users/:id/status', requireRole('admin', 'superadmin'), async (req, res, next) => {
  try {
    const status = String((req.body && req.body.status) || '');
    if (!['approved', 'rejected'].includes(status)) {
      return res.status(400).json({ ok: false, error: 'Status must be approved or rejected.' });
    }
    const [rows] = await pool.query('SELECT * FROM users WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ ok: false, error: 'User not found.' });
    const target = rows[0];
    if (target.role === 'superadmin') {
      return res.status(403).json({ ok: false, error: 'Super Admin accounts cannot be modified here.' });
    }
    if (target.role === 'admin' && req.session.role !== 'superadmin') {
      return res.status(403).json({ ok: false, error: 'Only a Super Admin can approve Admin accounts.' });
    }
    await pool.query(
      'UPDATE users SET status = ?, approved_by = ? WHERE id = ?',
      [status, req.session.displayName, target.id]
    );
    if (status === 'approved' && target.role === 'customer') {
      const cKey = target.customer_key || await allocateUniqueCustomerKey(pool, target.full_name, target.id);
      const cust = await ensureCustomer(pool, target.full_name, cKey);
      await pool.query('UPDATE users SET customer_key = ? WHERE id = ?', [cust.customer_key, target.id]);
    }
    if (status === 'rejected') {
      await pool.query('DELETE FROM sessions WHERE user_id = ?', [target.id]);
    }
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// Admin POS API
router.get('/api/admin/bootstrap', requireRole('admin'), async (req, res, next) => {
  try {
    const isSuper = req.session.role === 'superadmin';
    const [custRows] = await pool.query(
      `SELECT c.*, u.email AS user_email
       FROM customers c
       INNER JOIN users u ON u.customer_key = c.customer_key
       WHERE u.role = 'customer' AND u.status = 'approved'
       ORDER BY c.display_name ASC
       LIMIT 500`
    );
    const [poRows] = await pool.query('SELECT * FROM preorders ORDER BY created_at DESC LIMIT 40');
    const [saleRows] = await pool.query('SELECT * FROM sales ORDER BY created_at DESC LIMIT 20');
    const [[pendRow]] = await pool.query(
      `SELECT COUNT(*) AS c FROM users WHERE status = 'pending' ${isSuper ? '' : "AND role = 'customer'"}`
    );

    // Loyalty & redemption counters (today + all time) for Admin POS
    const [todaySales] = await pool.query(
      'SELECT drink_count, customer_key, stamps_added, waffles_earned, drinks_earned, vouchers_redeemed_json, source FROM sales WHERE DATE(created_at) = CURDATE()'
    );
    const [allSales] = await pool.query(
      'SELECT drink_count, customer_key, stamps_added, waffles_earned, drinks_earned, vouchers_redeemed_json, source FROM sales'
    );

    function summarize(rows) {
      let orders = 0, drinksSold = 0, memberDrinks = 0, walkInDrinks = 0, stampsFromSales = 0, wafflesRedeemed = 0, drinksRedeemed = 0, cardsCompleted = 0;
      for (const r of rows) {
        if (r.source !== 'voucher') orders += 1;
        const d = Number(r.drink_count) || 0;
        drinksSold += d;
        if (r.customer_key) memberDrinks += d;
        else walkInDrinks += d;
        stampsFromSales += Number(r.stamps_added) || 0;
        cardsCompleted += Number(r.drinks_earned) || 0;
        const vr = parseJsonCol(r.vouchers_redeemed_json, []);
        for (const v of vr) {
          if (v === 'Free Waffle') wafflesRedeemed += 1;
          else if (v === 'Free Drink') drinksRedeemed += 1;
        }
      }
      return {
        orders,
        drinksSold,
        memberDrinks,
        walkInDrinks,
        stampsFromSales,
        manualStamps: 0,
        totalStampsIssued: stampsFromSales,
        wafflesRedeemed,
        drinksRedeemed,
        totalRedemptions: wafflesRedeemed + drinksRedeemed,
        stampsUsed: drinksRedeemed * 10,
        cardsCompleted: drinksRedeemed
      };
    }

    res.json({
      ok: true,
      customers: custRows.map((r) => ({ ...formatCustomerRow(r), email: r.user_email || '' })),
      preorders: poRows.map(formatPreOrderRow),
      sales: saleRows.map(formatSaleRow),
      pendingUsersCount: Number(pendRow.c),
      stats: {
        today: summarize(todaySales),
        allTime: summarize(allSales)
      }
    });
  } catch (err) { next(err); }
});

router.post('/api/admin/customers/adjust', requireRole('admin', 'superadmin'), async (_req, res) => {
  return res.status(403).json({
    ok: false,
    error: 'Manual stamp and voucher adjustments are disabled. Stamps are issued automatically from completed orders.'
  });
});

router.post('/api/admin/customers/redeem', requireRole('admin'), async (req, res, next) => {
  try {
    const { name, type } = req.body || {};
    const key = normalizeKey(name);
    if (!key) return res.status(400).json({ ok: false, error: 'No customer selected.' });
    const isWaffle = type === 'waffle';
    const col = isWaffle ? 'free_waffles' : 'free_drinks';
    const label = isWaffle ? 'Free Waffle' : 'Free Drink';

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const raw = String(name || '').trim();
      const [rows] = await conn.query(
        `SELECT c.* FROM customers c
         INNER JOIN users u ON u.customer_key = c.customer_key
         WHERE u.role = 'customer' AND u.status = 'approved'
           AND (c.customer_key = ? OR LOWER(c.member_code) = LOWER(?) OR LOWER(u.email) = LOWER(?))
         LIMIT 1 FOR UPDATE`,
        [key, raw, raw]
      );
      if (rows.length === 0) {
        await conn.rollback();
        return res.status(400).json({ ok: false, error: 'No approved customer account found.' });
      }
      if (Number(rows[0][col]) < 1) {
        await conn.rollback();
        return res.status(400).json({ ok: false, error: `No ${label} voucher available.` });
      }
      const rec = rows[0];
      const targetKey = rec.customer_key;
      if (isWaffle) {
        await conn.query('UPDATE customers SET free_waffles = 0, waffle_claimed = 1 WHERE customer_key = ?', [targetKey]);
      } else {
        await conn.query('UPDATE customers SET stamps = 0, free_waffles = 0, free_drinks = 0, waffle_claimed = 0, card_number = card_number + 1 WHERE customer_key = ?', [targetKey]);
      }
      await conn.query(
        `INSERT INTO customer_history (customer_key, entry_type, label, qty, total, created_by) VALUES (?, ?, ?, 1, 0, ?)`,
        [targetKey, isWaffle ? 'redeem-waffle' : 'redeem-drink', `Redeemed ${label} voucher`, req.session.displayName]
      );
      const saleId = makeOrderId('VO');
      const items = [{ id: `voucher-${type}`, name: `${label} (Voucher)`, category: 'Voucher', qty: 1, price: 0, earnsStamp: false }];
      await conn.query(
        `INSERT INTO sales (id, source, customer_key, customer_name, items_json, drink_count, food_count, subtotal, total, payment_method, stamps_added, waffles_earned, drinks_earned, vouchers_redeemed_json, card_update, cashier)
         VALUES (?, 'voucher', ?, ?, ?, 0, 0, 0, 0, 'Voucher', 0, 0, 0, ?, ?, ?)`,
        [saleId, targetKey, rec.display_name, JSON.stringify(items), JSON.stringify([label]), `-1 ${label}`, req.session.displayName]
      );
      const [fresh] = await conn.query('SELECT * FROM customers WHERE customer_key = ?', [targetKey]);
      await conn.commit();
      res.json({ ok: true, customer: formatCustomerRow(fresh[0]), label });
    } catch (err) {
      await conn.rollback();
      dropProof();
      throw err;
    } finally {
      conn.release();
    }
  } catch (err) { next(err); }
});

router.patch('/api/admin/preorders/:id', requireRole('admin'), async (req, res, next) => {
  try {
    const status = req.body && req.body.status ? String(req.body.status) : null;
    const paymentStatus = req.body && req.body.paymentStatus ? String(req.body.paymentStatus) : null;
    const updates = [];
    const params = [];
    if (status) {
      if (!['pending', 'preparing', 'ready', 'completed', 'cancelled'].includes(status)) {
        return res.status(400).json({ ok: false, error: 'Invalid status.' });
      }
      updates.push('status = ?');
      params.push(status);
    }
    if (paymentStatus) {
      if (!['unpaid', 'pending_verification', 'paid'].includes(paymentStatus)) {
        return res.status(400).json({ ok: false, error: 'Invalid payment status.' });
      }
      updates.push('payment_status = ?');
      params.push(paymentStatus);
    }
    if (updates.length === 0) {
      return res.status(400).json({ ok: false, error: 'Nothing to update.' });
    }
    params.push(req.params.id);
    await pool.query(`UPDATE preorders SET ${updates.join(', ')} WHERE id = ?`, params);
    const [rows] = await pool.query('SELECT * FROM preorders WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ ok: false, error: 'Pre-order not found.' });
    res.json({ ok: true, order: formatPreOrderRow(rows[0]) });
  } catch (err) { next(err); }
});

router.post('/api/admin/sales', requireRole('admin'), async (req, res, next) => {
  try {
    const body = req.body || {};
    let customerName = String(body.customerName || '').trim();
    if (customerName && !body.preOrderId) {
      const key = normalizeKey(customerName);
      const [matched] = await pool.query(
        `SELECT c.display_name FROM customers c
         INNER JOIN users u ON u.customer_key = c.customer_key
         WHERE u.role = 'customer' AND u.status = 'approved'
           AND (c.customer_key = ? OR LOWER(c.member_code) = LOWER(?) OR LOWER(u.email) = LOWER(?))
         LIMIT 1`,
        [key, customerName, customerName]
      );
      if (matched.length === 0) {
        return res.status(400).json({ ok: false, error: 'No approved customer account found. Leave customer blank for walk-in.' });
      }
      customerName = matched[0].display_name;
    }
    const result = await executeCompleteSale({
      customerName,
      items: body.items || [],
      paymentMethod: body.paymentMethod || 'Cash',
      redeemWaffle: Boolean(body.redeemWaffle),
      redeemDrink: Boolean(body.redeemDrink),
      preOrderId: body.preOrderId || null,
      cashier: req.session.displayName
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ ok: false, error: err.message });
    next(err);
  }
});

module.exports = router;
