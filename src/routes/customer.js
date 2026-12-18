'use strict';

const fs = require('fs');
const express = require('express');
const { TOTAL_CHAIRS, uploadProof } = require('../config');
const {
  makeOrderId, formatCustomerRow, formatPreOrderRow,
  saveSnapshotDataUrl, formatTime12h, allocateChairs
} = require('../helpers');
const { pool, ensureCustomer, getHeldVouchers, getReservedChairsSet } = require('../db');
const { requireRole, preorderLimiter } = require('../middleware');

const router = express.Router();

router.get('/api/customer/me', requireRole('customer'), async (req, res, next) => {
  try {
    const rec = await ensureCustomer(pool, req.session.displayName, req.session.customerKey);
    const [hist] = await pool.query(
      'SELECT entry_type AS type, label, qty, total, created_by AS `by`, created_at AS timestamp FROM customer_history WHERE customer_key = ? ORDER BY id DESC LIMIT 30',
      [rec.customer_key]
    );
    const [poRows] = await pool.query(
      'SELECT * FROM preorders WHERE customer_key = ? ORDER BY created_at DESC LIMIT 30',
      [rec.customer_key]
    );
    const [archRows] = await pool.query(
      'SELECT id, card_number, stamps_filled, reward_claimed, claim_code, image_url, created_at FROM stamp_card_archives WHERE customer_key = ? ORDER BY id DESC LIMIT 20',
      [rec.customer_key]
    );
    const [closedRows] = await pool.query(
      "SELECT note FROM piercing_calendar WHERE slot_date = CURDATE() AND status = 'store_closed' LIMIT 1"
    );
    const held = await getHeldVouchers(pool, rec.customer_key);
    const customer = formatCustomerRow(rec);
    customer.heldWaffles = held.waffles;
    customer.heldDrinks = held.drinks;
    customer.history = hist.reverse();
    res.json({
      ok: true,
      customer,
      storeStatus: {
        closedToday: closedRows.length > 0,
        note: closedRows.length > 0 ? (closedRows[0].note || '') : ''
      },
      preorders: poRows.map(formatPreOrderRow),
      archives: archRows.map((a) => ({
        id: a.id,
        cardNumber: Number(a.card_number),
        stampsFilled: Number(a.stamps_filled),
        rewardClaimed: a.reward_claimed,
        claimCode: a.claim_code,
        imageUrl: a.image_url,
        createdAt: a.created_at
      }))
    });
  } catch (err) { next(err); }
});

// Customer self-redeem (1-time claim per card; Free Drink resets card & clears unclaimed rewards)
router.post('/api/customer/redeem', requireRole('customer'), async (req, res, next) => {
  try {
    const type = String((req.body && req.body.type) || '');
    const snapshotDataUrl = req.body && req.body.snapshotDataUrl;
    if (!['waffle', 'drink'].includes(type)) {
      return res.status(400).json({ ok: false, error: 'Invalid reward type.' });
    }
    const isWaffle = type === 'waffle';
    const label = isWaffle ? 'Free Waffle' : 'Free Drink';
    const key = req.session.customerKey;

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query('SELECT * FROM customers WHERE customer_key = ? FOR UPDATE', [key]);
      if (rows.length === 0) {
        await conn.rollback();
        return res.status(404).json({ ok: false, error: 'Customer card not found.' });
      }
      const rec = rows[0];
      const held = await getHeldVouchers(conn, key);
      if (isWaffle) {
        if (Boolean(rec.waffle_claimed) || Number(rec.free_waffles) < 1) {
          await conn.rollback();
          return res.status(400).json({ ok: false, error: 'Free Waffle is either not unlocked yet or already claimed on this card.' });
        }
        if (Number(rec.free_waffles) - held.waffles < 1) {
          await conn.rollback();
          return res.status(400).json({ ok: false, error: 'Your Free Waffle is already applied to a pending pre-order.' });
        }
      } else {
        if (Number(rec.free_drinks) < 1) {
          await conn.rollback();
          return res.status(400).json({ ok: false, error: 'Free Drink requires 10 stamps on this card.' });
        }
        if (Number(rec.free_drinks) - held.drinks < 1) {
          await conn.rollback();
          return res.status(400).json({ ok: false, error: 'Your Free Drink is already applied to a pending pre-order.' });
        }
        if (held.waffles > 0) {
          await conn.rollback();
          return res.status(400).json({ ok: false, error: 'Your Free Waffle is applied to a pending pre-order. Wait for it to be completed or cancelled before resetting your card.' });
        }
      }

      const claimCode = makeOrderId('CLM');
      const cardNumber = Number(rec.card_number) || 1;
      const stampsFilled = Number(rec.stamps) || 0;
      const imageUrl = saveSnapshotDataUrl(key, snapshotDataUrl);

      await conn.query(
        `INSERT INTO stamp_card_archives (customer_key, member_code, card_number, stamps_filled, reward_claimed, claim_code, image_url)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [key, rec.member_code, cardNumber, stampsFilled, label, claimCode, imageUrl]
      );

      let cardReset = false;
      if (isWaffle) {
        await conn.query(
          'UPDATE customers SET free_waffles = 0, waffle_claimed = 1 WHERE customer_key = ?',
          [key]
        );
      } else {
        // Reset card to 0/10 and expire any unclaimed Free Waffle from this card
        cardReset = true;
        await conn.query(
          'UPDATE customers SET stamps = 0, free_waffles = 0, free_drinks = 0, waffle_claimed = 0, card_number = card_number + 1 WHERE customer_key = ?',
          [key]
        );
      }

      await conn.query(
        `INSERT INTO customer_history (customer_key, entry_type, label, qty, total, created_by)
         VALUES (?, ?, ?, 1, 0, ?)`,
        [key, isWaffle ? 'redeem-waffle' : 'redeem-drink', `Claimed ${label} (${claimCode})${cardReset ? ' · Card reset' : ''}`, rec.display_name]
      );

      const saleId = makeOrderId('VO');
      const items = [{ id: `voucher-${type}`, name: `${label} (Self-Claim ${claimCode})`, category: 'Voucher', qty: 1, price: 0, earnsStamp: false }];
      await conn.query(
        `INSERT INTO sales (id, source, customer_key, customer_name, items_json, drink_count, food_count, subtotal, total, payment_method, stamps_added, waffles_earned, drinks_earned, vouchers_redeemed_json, card_update, cashier)
         VALUES (?, 'voucher', ?, ?, ?, 0, 0, 0, 0, 'Voucher', 0, 0, 0, ?, ?, ?)`,
        [saleId, key, rec.display_name, JSON.stringify(items), JSON.stringify([label]), `-1 ${label}${cardReset ? ' · Card reset' : ''}`, 'Customer Self-Claim']
      );

      const [fresh] = await conn.query('SELECT * FROM customers WHERE customer_key = ?', [key]);
      await conn.commit();
      res.json({
        ok: true,
        label,
        claimCode,
        cardNumber,
        imageUrl,
        cardReset,
        customer: formatCustomerRow(fresh[0])
      });
    } catch (err) {
      await conn.rollback();
      dropProof();
      throw err;
    } finally {
      conn.release();
    }
  } catch (err) { next(err); }
});

router.post('/api/preorders', preorderLimiter, requireRole('customer'), uploadProof.single('paymentProof'), async (req, res, next) => {
  const dropProof = () => { if (req.file && req.file.path) fs.unlink(req.file.path, () => {}); };
  try {
    const [closedToday] = await pool.query(
      "SELECT note FROM piercing_calendar WHERE slot_date = CURDATE() AND status = 'store_closed' LIMIT 1"
    );
    if (closedToday.length > 0) {
      dropProof();
      const extra = closedToday[0].note ? ` (${closedToday[0].note})` : '';
      return res.status(400).json({ ok: false, error: `The store is closed today${extra}. Please order on our next open day.` });
    }
    const body = req.body || {};
    let items = body.items || [];
    if (typeof items === 'string') {
      try { items = JSON.parse(items); } catch { items = []; }
    }
    const pickupTime = body.pickupTime || '';
    const orderType = body.orderType || 'pickup';
    const guestCount = body.guestCount || 1;
    const note = body.note || '';
    const requestWaffle = body.requestWaffle === true || body.requestWaffle === 'true';
    const requestDrink = body.requestDrink === true || body.requestDrink === 'true';
    const paymentMethod = body.paymentMethod === 'gcash' ? 'gcash' : 'pickup';
    const gcashRef = String(body.gcashRef || '').trim().slice(0, 64);

    if (!Array.isArray(items) || items.length === 0) {
      dropProof();
      return res.status(400).json({ ok: false, error: 'Add at least one item to your order.' });
    }
    const cleanTime = formatTime12h(pickupTime);
    if (!String(pickupTime || '').trim()) {
      dropProof();
      return res.status(400).json({ ok: false, error: 'Please select a preferred time.' });
    }
    if (paymentMethod === 'gcash' && !req.file) {
      return res.status(400).json({ ok: false, error: 'Please upload your GCash payment screenshot.' });
    }

    const paymentStatus = paymentMethod === 'gcash' ? 'pending_verification' : 'unpaid';
    const paymentProofUrl = paymentMethod === 'gcash' && req.file ? `images/proofs/${req.file.filename}` : '';
    const type = orderType === 'dinein' ? 'dinein' : 'pickup';
    const guests = type === 'dinein' ? Math.max(1, Math.min(8, Math.floor(Number(guestCount) || 1))) : 1;

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [menuRows] = await conn.query('SELECT * FROM menu_items WHERE is_active = 1');
      const menuMap = Object.fromEntries(menuRows.map((m) => [m.id, m]));

      let subtotal = 0;
      let drinkCount = 0;
      let foodCount = 0;
      const normalized = [];
      for (const it of items) {
        const m = menuMap[it.id];
        const qty = Math.max(0, Math.min(99, Math.floor(Number(it.qty) || 0)));
        if (!m || qty <= 0) continue;
        const price = Number(m.price);
        const earns = Boolean(m.earns_stamp);
        subtotal += price * qty;
        if (earns) drinkCount += qty;
        else foodCount += qty;
        normalized.push({ id: m.id, name: m.name, category: m.category, price, qty, earnsStamp: earns });
      }
      if (normalized.length === 0) {
        await conn.rollback();
        dropProof();
        return res.status(400).json({ ok: false, error: 'Add at least one valid item.' });
      }

      if (requestWaffle || requestDrink) {
        const [custRows] = await conn.query(
          'SELECT free_waffles, free_drinks, waffle_claimed FROM customers WHERE customer_key = ? FOR UPDATE',
          [req.session.customerKey]
        );
        const cust = custRows[0] || { free_waffles: 0, free_drinks: 0, waffle_claimed: 0 };
        const held = await getHeldVouchers(conn, req.session.customerKey);
        const availWaffles = Boolean(cust.waffle_claimed) ? 0 : Math.max(0, Number(cust.free_waffles) - held.waffles);
        const availDrinks = Math.max(0, Number(cust.free_drinks) - held.drinks);
        if (requestWaffle && availWaffles < 1) {
          await conn.rollback();
          dropProof();
          return res.status(400).json({ ok: false, error: 'Your Free Waffle voucher is already applied to a pending order or unavailable.' });
        }
        if (requestDrink && availDrinks < 1) {
          await conn.rollback();
          dropProof();
          return res.status(400).json({ ok: false, error: 'Your Free Drink voucher is already applied to a pending order or unavailable.' });
        }
      }

      let reservedChairs = '';
      if (type === 'dinein') {
        const taken = await getReservedChairsSet(conn);
        const assigned = allocateChairs(taken, guests);
        if (!assigned) {
          await conn.rollback();
          dropProof();
          const avail = Math.max(0, TOTAL_CHAIRS - taken.size);
          return res.status(409).json({
            ok: false,
            error: `Only ${avail} chair${avail === 1 ? '' : 's'} available right now. Choose fewer guests or switch to Pick-up.`
          });
        }
        reservedChairs = assigned.join(', ');
      }

      const id = makeOrderId('ORD');
      await conn.query(
        `INSERT INTO preorders (id, customer_key, customer_name, items_json, drink_count, food_count, subtotal, pickup_time, order_type, guest_count, reserved_chairs, payment_method, payment_status, payment_proof_url, gcash_ref, note, request_waffle, request_drink)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, req.session.customerKey, req.session.displayName, JSON.stringify(normalized), drinkCount, foodCount, subtotal, cleanTime, type, guests, reservedChairs, paymentMethod, paymentStatus, paymentProofUrl, gcashRef, String(note || '').slice(0, 255), requestWaffle ? 1 : 0, requestDrink ? 1 : 0]
      );
      const [rows] = await conn.query('SELECT * FROM preorders WHERE id = ?', [id]);
      await conn.commit();
      res.json({ ok: true, order: formatPreOrderRow(rows[0]) });
    } catch (err) {
      await conn.rollback();
      dropProof();
      throw err;
    } finally {
      conn.release();
    }
  } catch (err) { next(err); }
});

module.exports = router;
