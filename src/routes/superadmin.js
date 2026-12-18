'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');
const { PUBLIC_DIR, UPLOAD_MENU_DIR, INITIAL_MENU, INITIAL_USERS, upload } = require('../config');
const {
  normalizeKey, slugifyId, parseJsonCol, hashPassword,
  generateMemberCode, applyStamps, makeOrderId,
  formatMenuRow, formatCustomerRow, formatSaleRow
} = require('../helpers');
const { pool } = require('../db');
const { requireRole } = require('../middleware');

const router = express.Router();

router.get('/api/superadmin/menu', requireRole('superadmin'), async (_req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT * FROM menu_items ORDER BY sort_order ASC, name ASC');
    res.json({ ok: true, menu: rows.map(formatMenuRow) });
  } catch (err) { next(err); }
});

router.post('/api/superadmin/menu', requireRole('superadmin'), upload.single('image'), async (req, res, next) => {
  try {
    const name = String((req.body && req.body.name) || '').trim();
    const category = String((req.body && req.body.category) || '').trim();
    const price = Math.floor(Number((req.body && req.body.price) || 0));
    const description = String((req.body && req.body.description) || '').trim().slice(0, 255);
    const earnsStamp = String((req.body && req.body.earnsStamp) || '') === 'true' || category === 'Drinks';

    if (!name) return res.status(400).json({ ok: false, error: 'Item name is required.' });
    if (!['Drinks', 'Waffles', 'Mains', 'Snacks'].includes(category)) {
      return res.status(400).json({ ok: false, error: 'Select a valid category.' });
    }
    if (!price || price <= 0) return res.status(400).json({ ok: false, error: 'Enter a valid price.' });
    if (!req.file) return res.status(400).json({ ok: false, error: 'A photo is required for every new menu item.' });

    const id = slugifyId(name);
    const imageUrl = `images/menu/${req.file.filename}`;
    const [[maxSort]] = await pool.query('SELECT COALESCE(MAX(sort_order), 0) AS m FROM menu_items');

    await pool.query(
      `INSERT INTO menu_items (id, name, category, price, earns_stamp, description, image_url, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, name, category, price, earnsStamp ? 1 : 0, description, imageUrl, Number(maxSort.m) + 1]
    );
    const [rows] = await pool.query('SELECT * FROM menu_items WHERE id = ?', [id]);
    res.status(201).json({ ok: true, item: formatMenuRow(rows[0]) });
  } catch (err) { next(err); }
});

router.put('/api/superadmin/menu/:id', requireRole('superadmin'), upload.single('image'), async (req, res, next) => {
  try {
    const [existingRows] = await pool.query('SELECT * FROM menu_items WHERE id = ?', [req.params.id]);
    if (existingRows.length === 0) return res.status(404).json({ ok: false, error: 'Menu item not found.' });
    const existing = existingRows[0];

    const name = String((req.body && req.body.name) || existing.name).trim();
    const category = String((req.body && req.body.category) || existing.category).trim();
    const price = Math.floor(Number((req.body && req.body.price) ?? existing.price));
    const description = String((req.body && req.body.description) ?? existing.description).trim().slice(0, 255);
    const earnsStamp = String((req.body && req.body.earnsStamp)) === 'true'
      ? true
      : String((req.body && req.body.earnsStamp)) === 'false'
        ? false
        : Boolean(existing.earns_stamp);

    if (!name) return res.status(400).json({ ok: false, error: 'Item name is required.' });
    if (!['Drinks', 'Waffles', 'Mains', 'Snacks'].includes(category)) {
      return res.status(400).json({ ok: false, error: 'Select a valid category.' });
    }
    if (!price || price <= 0) return res.status(400).json({ ok: false, error: 'Enter a valid price.' });

    let imageUrl = existing.image_url || '';
    if (req.file) {
      // Remove previous uploaded file if it lived in images/menu/
      if (imageUrl.startsWith('images/menu/')) {
        for (const base of [UPLOAD_MENU_DIR, path.join(PUBLIC_DIR, 'images', 'menu')]) {
          const oldPath = path.join(base, path.basename(imageUrl));
          try { if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath); } catch {}
        }
      }
      imageUrl = `images/menu/${req.file.filename}`;
    }

    if (!imageUrl) {
      return res.status(400).json({ ok: false, error: 'Please upload a photo for this menu item.' });
    }

    await pool.query(
      `UPDATE menu_items SET name = ?, category = ?, price = ?, earns_stamp = ?, description = ?, image_url = ?
       WHERE id = ?`,
      [name, category, price, earnsStamp ? 1 : 0, description, imageUrl, existing.id]
    );
    const [rows] = await pool.query('SELECT * FROM menu_items WHERE id = ?', [existing.id]);
    res.json({ ok: true, item: formatMenuRow(rows[0]) });
  } catch (err) { next(err); }
});

router.delete('/api/superadmin/menu/:id', requireRole('superadmin'), async (req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT * FROM menu_items WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ ok: false, error: 'Menu item not found.' });
    const img = rows[0].image_url || '';
    await pool.query('DELETE FROM menu_items WHERE id = ?', [req.params.id]);
    if (img.startsWith('images/menu/')) {
      for (const base of [UPLOAD_MENU_DIR, path.join(PUBLIC_DIR, 'images', 'menu')]) {
        const full = path.join(base, path.basename(img));
        try { if (fs.existsSync(full)) fs.unlinkSync(full); } catch {}
      }
    }
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// Super Admin Dashboard API
router.get('/api/superadmin/dashboard', requireRole('superadmin'), async (req, res, next) => {
  try {
    const range = String(req.query.range || '7d');
    let where = '';
    if (range === 'today') {
      where = 'WHERE DATE(created_at) = CURDATE()';
    } else if (range === '7d') {
      where = 'WHERE created_at >= NOW() - INTERVAL 7 DAY';
    } else if (range === '30d') {
      where = 'WHERE created_at >= NOW() - INTERVAL 30 DAY';
    }

    const [[countRow]] = await pool.query('SELECT COUNT(*) AS total FROM sales');
    const [[pendRow]] = await pool.query("SELECT COUNT(*) AS c FROM users WHERE status = 'pending'");
    const [saleRows] = await pool.query(`SELECT * FROM sales ${where} ORDER BY created_at DESC LIMIT 500`);
    const [custRows] = await pool.query(`
      SELECT c.*, u.email AS user_email
      FROM customers c
      LEFT JOIN users u ON u.customer_key = c.customer_key AND u.role = 'customer'
      ORDER BY c.updated_at DESC
      LIMIT 300
    `);
    const [lastSaleRows] = await pool.query(`
      SELECT customer_key, created_at, total, items_json
      FROM sales
      WHERE customer_key IS NOT NULL AND source != 'voucher'
      ORDER BY created_at DESC, id DESC
      LIMIT 1500
    `);
    const lastSaleMap = new Map();
    for (const r of lastSaleRows) {
      if (!lastSaleMap.has(r.customer_key)) lastSaleMap.set(r.customer_key, r);
    }
    const [adjRows] = await pool.query(
      `SELECT h.id, h.customer_key, COALESCE(c.display_name, h.customer_key) AS customer_name,
              h.label, h.qty, h.created_by, h.created_at
       FROM customer_history h
       LEFT JOIN customers c ON c.customer_key = h.customer_key
       WHERE h.entry_type = 'adjust'
       ORDER BY h.id DESC LIMIT 200`
    );

    const sales = saleRows.map(formatSaleRow);
    let totalDrinksSold = 0;
    let memberDrinksSold = 0;
    let walkInDrinksSold = 0;
    let stampsFromSales = 0;
    let wafflesUnlocked = 0;
    let drinksUnlocked = 0;
    let wafflesRedeemed = 0;
    let drinksRedeemed = 0;

    for (const s of sales) {
      totalDrinksSold += s.drinkCount;
      if (s.customerKey) memberDrinksSold += s.drinkCount;
      else walkInDrinksSold += s.drinkCount;
      stampsFromSales += s.stampsAdded;
      wafflesUnlocked += s.wafflesEarned;
      drinksUnlocked += s.drinksEarned;
      for (const v of (s.vouchersRedeemed || [])) {
        if (v === 'Free Waffle') wafflesRedeemed += 1;
        else if (v === 'Free Drink') drinksRedeemed += 1;
      }
    }

    const variance = stampsFromSales - memberDrinksSold;
    const totalRedemptions = wafflesRedeemed + drinksRedeemed;

    res.json({
      ok: true,
      totalAllTimeSales: Number(countRow.total),
      pendingUsersCount: Number(pendRow.c),
      sales,
      members: custRows
        .map((r) => {
          const base = formatCustomerRow(r);
          const ls = lastSaleMap.get(r.customer_key);
          const lastItems = ls ? parseJsonCol(ls.items_json, []) : [];
          return {
            ...base,
            email: r.user_email || '',
            lastPurchaseAt: ls ? ls.created_at : null,
            lastPurchaseTotal: ls && ls.total != null ? Number(ls.total) : 0,
            lastPurchaseSummary: lastItems.map((i) => `${i.qty}x ${i.name}`).join(', '),
            _sortTs: new Date((ls && ls.created_at) || r.updated_at || 0).getTime()
          };
        })
        .sort((a, b) => b._sortTs - a._sortTs)
        .map(({ _sortTs, ...m }) => m),
      reconciliation: {
        totalDrinksSold,
        memberDrinksSold,
        walkInDrinksSold,
        stampsFromSales,
        manualStampsAdded: 0,
        totalStampsIssued: stampsFromSales,
        variance,
        isMatched: variance === 0 && (stampsFromSales + walkInDrinksSold === totalDrinksSold),
        wafflesUnlocked,
        drinksUnlocked,
        wafflesRedeemed,
        drinksRedeemed,
        totalRedemptions,
        cardsReset: drinksRedeemed,
        stampsUsed: drinksRedeemed * 10
      },
      manualAdjustments: adjRows.map((r) => ({
        id: r.id,
        customerName: r.customer_name,
        label: r.label,
        qty: Number(r.qty) || 0,
        by: r.created_by || 'Admin',
        createdAt: r.created_at
      }))
    });
  } catch (err) { next(err); }
});

// Export all dashboard data as a multi-sheet Excel (.xlsx) workbook
router.get('/api/superadmin/export', requireRole('superadmin'), async (req, res, next) => {
  try {
    const ExcelJS = require('exceljs');
    const range = String(req.query.range || 'all');
    let where = '';
    if (range === 'today') where = 'WHERE DATE(created_at) = CURDATE()';
    else if (range === '7d') where = 'WHERE created_at >= NOW() - INTERVAL 7 DAY';
    else if (range === '30d') where = 'WHERE created_at >= NOW() - INTERVAL 30 DAY';

    const [saleRows] = await pool.query(`SELECT * FROM sales ${where} ORDER BY created_at DESC LIMIT 2000`);
    const [custRows] = await pool.query(`
      SELECT c.*, u.email AS user_email
      FROM customers c
      LEFT JOIN users u ON u.customer_key = c.customer_key AND u.role = 'customer'
      ORDER BY c.display_name ASC LIMIT 2000
    `);
    const [prcRows] = await pool.query('SELECT * FROM piercing_requests ORDER BY slot_date DESC, created_at DESC LIMIT 1000');
    const [adjRows] = await pool.query(`
      SELECT h.*, COALESCE(c.display_name, h.customer_key) AS customer_name
      FROM customer_history h
      LEFT JOIN customers c ON c.customer_key = h.customer_key
      WHERE h.entry_type = 'adjust'
      ORDER BY h.id DESC LIMIT 1000
    `);

    const sales = saleRows.map(formatSaleRow);
    const safe = (v) => {
      if (typeof v === 'number') return v;
      const s = String(v == null ? '' : v);
      return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    };
    const styleHeader = (ws) => {
      const row = ws.getRow(1);
      row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2937' } };
      row.alignment = { vertical: 'middle' };
      row.height = 24;
    };

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Gallory Naic';
    wb.created = new Date();

    // 1. Summary & Reconciliation
    const wsSum = wb.addWorksheet('Summary');
    wsSum.columns = [
      { header: 'Metric', key: 'metric', width: 32 },
      { header: 'Value', key: 'value', width: 22 }
    ];
    let revenue = 0, drinksTotal = 0, memberDrinks = 0, walkInDrinks = 0, stampsGiven = 0, wafflesRed = 0, drinksRed = 0, foodTotal = 0, paidOrders = 0;
    const itemMap = new Map();
    for (const s of sales) {
      revenue += Number(s.total) || 0;
      if (s.source !== 'voucher') paidOrders += 1;
      drinksTotal += s.drinkCount;
      foodTotal += s.foodCount;
      if (s.customerKey) memberDrinks += s.drinkCount;
      else walkInDrinks += s.drinkCount;
      stampsGiven += s.stampsAdded;
      for (const v of (s.vouchersRedeemed || [])) {
        if (v === 'Free Waffle') wafflesRed += 1;
        else if (v === 'Free Drink') drinksRed += 1;
      }
      for (const it of (s.items || [])) {
        if (it.category === 'Voucher') continue;
        const cur = itemMap.get(it.name) || { name: it.name, category: it.category || '', qty: 0, revenue: 0 };
        cur.qty += Number(it.qty) || 0;
        cur.revenue += (Number(it.qty) || 0) * (Number(it.price) || 0);
        itemMap.set(it.name, cur);
      }
    }
    wsSum.addRows([
      { metric: 'Date range', value: range },
      { metric: 'Total revenue (PHP)', value: revenue },
      { metric: 'Completed orders', value: paidOrders },
      { metric: 'Drinks ordered', value: drinksTotal },
      { metric: 'Food items sold', value: foodTotal },
      { metric: 'Stamps given (with account)', value: stampsGiven },
      { metric: 'No stamp (no account)', value: walkInDrinks },
      { metric: 'Reconciliation variance', value: stampsGiven - memberDrinks },
      { metric: 'Free waffles redeemed', value: wafflesRed },
      { metric: 'Free drinks redeemed', value: drinksRed },
      { metric: 'Total rewards redeemed', value: wafflesRed + drinksRed }
    ]);
    styleHeader(wsSum);

    // 2. Sales Ledger
    const wsSales = wb.addWorksheet('Sales Ledger');
    wsSales.columns = [
      { header: 'ID', key: 'id', width: 16 },
      { header: 'Date', key: 'date', width: 22 },
      { header: 'Source', key: 'source', width: 12 },
      { header: 'Customer', key: 'customer', width: 22 },
      { header: 'Items', key: 'items', width: 42 },
      { header: 'Drinks', key: 'drinks', width: 10 },
      { header: 'Food', key: 'food', width: 10 },
      { header: 'Stamps Added', key: 'stamps', width: 14 },
      { header: 'Payment', key: 'payment', width: 12 },
      { header: 'Total (PHP)', key: 'total', width: 14 },
      { header: 'Cashier', key: 'cashier', width: 18 }
    ];
    for (const s of sales) {
      wsSales.addRow({
        id: safe(s.id),
        date: new Date(s.createdAt).toLocaleString('en-PH', { timeZone: 'Asia/Manila' }),
        source: safe(s.source),
        customer: safe(s.customerName),
        items: safe((s.items || []).map((i) => `${i.qty}x ${i.name}`).join(' | ')),
        drinks: s.drinkCount,
        food: s.foodCount,
        stamps: s.stampsAdded,
        payment: safe(s.paymentMethod),
        total: Number(s.total) || 0,
        cashier: safe(s.cashier || '')
      });
    }
    styleHeader(wsSales);

    // 3. Top Selling Items
    const wsTop = wb.addWorksheet('Top Items');
    wsTop.columns = [
      { header: 'Item', key: 'name', width: 28 },
      { header: 'Category', key: 'category', width: 14 },
      { header: 'Qty Sold', key: 'qty', width: 12 },
      { header: 'Revenue (PHP)', key: 'revenue', width: 16 }
    ];
    [...itemMap.values()].sort((a, b) => b.revenue - a.revenue).forEach((it) => {
      wsTop.addRow({ name: safe(it.name), category: safe(it.category), qty: it.qty, revenue: it.revenue });
    });
    styleHeader(wsTop);

    // 4. Loyalty Members
    const wsMem = wb.addWorksheet('Loyalty Members');
    wsMem.columns = [
      { header: 'Name', key: 'name', width: 24 },
      { header: 'Email', key: 'email', width: 28 },
      { header: 'Member Code', key: 'code', width: 18 },
      { header: 'Card #', key: 'card', width: 10 },
      { header: 'Stamps', key: 'stamps', width: 10 },
      { header: 'Free Waffles', key: 'waffles', width: 14 },
      { header: 'Free Drinks', key: 'drinks', width: 14 },
      { header: 'Lifetime Drinks', key: 'lifetime', width: 16 }
    ];
    for (const c of custRows) {
      wsMem.addRow({
        name: safe(c.display_name),
        email: safe(c.user_email || 'POS-only'),
        code: safe(c.member_code),
        card: Number(c.card_number) || 1,
        stamps: Number(c.stamps) || 0,
        waffles: Number(c.free_waffles) || 0,
        drinks: Number(c.free_drinks) || 0,
        lifetime: Number(c.lifetime_drinks) || 0
      });
    }
    styleHeader(wsMem);

    // 5. Piercing Schedule
    const wsPrc = wb.addWorksheet('Piercing Schedule');
    wsPrc.columns = [
      { header: 'ID', key: 'id', width: 16 },
      { header: 'Date', key: 'date', width: 14 },
      { header: 'Time', key: 'time', width: 14 },
      { header: 'Customer', key: 'customer', width: 22 },
      { header: 'Email', key: 'email', width: 26 },
      { header: 'Placement', key: 'placement', width: 18 },
      { header: 'Status', key: 'status', width: 12 },
      { header: 'Customer Note', key: 'note', width: 28 },
      { header: 'Staff Note', key: 'adminNote', width: 28 }
    ];
    for (const r of prcRows) {
      const d = r.slot_date instanceof Date ? r.slot_date.toISOString().slice(0, 10) : String(r.slot_date).slice(0, 10);
      wsPrc.addRow({
        id: safe(r.id),
        date: d,
        time: safe(r.preferred_time),
        customer: safe(r.customer_name),
        email: safe(r.customer_email || ''),
        placement: safe(r.placement),
        status: safe(r.status),
        note: safe(r.note || ''),
        adminNote: safe(r.admin_note || '')
      });
    }
    styleHeader(wsPrc);

    // 6. Audit Log
    const wsAdj = wb.addWorksheet('Audit Log');
    wsAdj.columns = [
      { header: 'Customer', key: 'customer', width: 22 },
      { header: 'Details', key: 'label', width: 42 },
      { header: 'Stamps', key: 'qty', width: 10 },
      { header: 'Staff', key: 'by', width: 18 },
      { header: 'Date', key: 'date', width: 22 }
    ];
    for (const a of adjRows) {
      wsAdj.addRow({
        customer: safe(a.customer_name),
        label: safe(a.label),
        qty: Number(a.qty) || 0,
        by: safe(a.created_by || 'Admin'),
        date: new Date(a.created_at).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })
      });
    }
    styleHeader(wsAdj);

    const stamp = new Date().toISOString().slice(0, 10);
    const filename = `gallory-naic-report-${range}-${stamp}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    await wb.xlsx.write(res);
    res.end();
  } catch (err) { next(err); }
});

router.post('/api/superadmin/seed', requireRole('superadmin'), async (_req, res, next) => {
  try {
    // 1. Seed realistic demo accounts (all @gmail.com, idempotent via INSERT IGNORE)
    const demoUsers = [
      ['Camille Dizon', 'camille@gmail.com', 'password123', 'customer', 'approved'],
      ['Paolo Santos', 'paolo@gmail.com', 'password123', 'customer', 'approved'],
      ['Sofia Mendoza', 'sofia@gmail.com', 'password123', 'customer', 'approved'],
      ['Daniel Villanueva', 'daniel@gmail.com', 'password123', 'customer', 'approved'],
      ['Hannah Bautista', 'hannah@gmail.com', 'password123', 'customer', 'approved'],
      ['Joshua Aquino', 'joshua@gmail.com', 'password123', 'customer', 'approved'],
      ['Katrina Ramos', 'katrina@gmail.com', 'password123', 'customer', 'approved'],
      ['Mark Lim', 'mark@gmail.com', 'password123', 'customer', 'approved'],
      ['Barista Lea', 'lea@gmail.com', 'password123', 'admin', 'approved'],
      ['Bianca Cruz', 'bianca@gmail.com', 'password123', 'customer', 'pending'],
      ['Carlo Reyes', 'carlo@gmail.com', 'password123', 'customer', 'pending'],
      ['Miguel Torres', 'miguel@gmail.com', 'password123', 'admin', 'pending']
    ];
    const userValues = demoUsers.map(([fullName, email, password, role, status]) => {
      const { salt, hash } = hashPassword(password);
      const cKey = role === 'customer' ? normalizeKey(fullName) : null;
      return [fullName, email, salt, hash, role, status, status === 'approved' ? 'Super Admin' : null, cKey];
    });
    await pool.query(
      `INSERT IGNORE INTO users (full_name, email, password_salt, password_hash, role, status, approved_by, customer_key)
       VALUES ?`,
      [userValues]
    );

    const [[menuRows], [existingCustRows]] = await Promise.all([
      pool.query('SELECT * FROM menu_items WHERE is_active = 1'),
      pool.query('SELECT * FROM customers')
    ]);
    const menuMap = Object.fromEntries(menuRows.map((m) => [m.id, m]));
    const custMap = new Map();
    const usedCodes = new Set();
    for (const c of existingCustRows) {
      usedCodes.add(c.member_code);
      custMap.set(c.customer_key, {
        customer_key: c.customer_key,
        display_name: c.display_name,
        member_code: c.member_code,
        stamps: Number(c.stamps) || 0,
        card_number: Number(c.card_number) || 1,
        waffle_claimed: Boolean(c.waffle_claimed),
        free_waffles: Number(c.free_waffles) || 0,
        free_drinks: Number(c.free_drinks) || 0,
        lifetime_drinks: Number(c.lifetime_drinks) || 0,
        total_spent: Number(c.total_spent) || 0,
        order_count: Number(c.order_count) || 0,
        dirty: false
      });
    }

    const nextCode = () => {
      let code = generateMemberCode();
      while (usedCodes.has(code)) code = generateMemberCode();
      usedCodes.add(code);
      return code;
    };

    const getOrCreateCust = (displayName) => {
      const key = normalizeKey(displayName);
      if (!key) return null;
      if (!custMap.has(key)) {
        custMap.set(key, {
          customer_key: key,
          display_name: displayName,
          member_code: nextCode(),
          stamps: 0,
          card_number: 1,
          waffle_claimed: false,
          free_waffles: 0,
          free_drinks: 0,
          lifetime_drinks: 0,
          total_spent: 0,
          order_count: 0,
          dirty: true
        });
      }
      return custMap.get(key);
    };

    for (const [fullName, , , role, status] of demoUsers) {
      if (role === 'customer' && status === 'approved') getOrCreateCust(fullName);
    }

    // 2. Seed realistic sales spread across the past 7 days (batched in one transaction)
    const now = Date.now();
    const hour = 3600 * 1000;
    const day = 24 * hour;
    const entries = [
      { offset: -6 * day + 2 * hour, name: 'Sofia Mendoza', items: [{ id: 'spanish-latte', qty: 3 }, { id: 'baked-lasagna', qty: 1 }], pay: 'GCash', source: 'pos' },
      { offset: -6 * day + 5 * hour, name: '', items: [{ id: 'americano', qty: 2 }, { id: 'crispy-fries', qty: 1 }], pay: 'Cash', source: 'pos' },
      { offset: -5 * day + 1 * hour, name: 'Sofia Mendoza', items: [{ id: 'biscoff-frappe', qty: 4 }, { id: 'katsu-alfredo', qty: 1 }], pay: 'GCash', source: 'pos' },
      { offset: -5 * day + 4 * hour, name: 'Daniel Villanueva', items: [{ id: 'matcha-latte', qty: 5 }, { id: 'beef-tapsilog', qty: 2 }], pay: 'Card', source: 'pos' },
      { offset: -4 * day + 2 * hour, name: 'Camille Dizon', items: [{ id: 'spanish-latte', qty: 2 }, { id: 'beef-tapsilog', qty: 1 }], pay: 'GCash', source: 'pos' },
      { offset: -4 * day + 6 * hour, name: 'Hannah Bautista', items: [{ id: 'caramel-macchiato', qty: 3 }, { id: 'classic-waffle', qty: 2 }], pay: 'GCash', source: 'preorder' },
      { offset: -3 * day + 1 * hour, name: 'Daniel Villanueva', items: [{ id: 'cold-brew', qty: 5 }, { id: 'katsu-curry', qty: 1 }], pay: 'Cash', source: 'pos' },
      { offset: -3 * day + 3 * hour, name: 'Paolo Santos', items: [{ id: 'matcha-latte', qty: 1 }, { id: 'cookies-frappe', qty: 2 }, { id: 'cookies-waffle', qty: 1 }], pay: 'Card', source: 'preorder' },
      { offset: -3 * day + 5 * hour, name: '', items: [{ id: 'espresso', qty: 1 }, { id: 'clubhouse-sandwich', qty: 1 }], pay: 'Cash', source: 'pos' },
      { offset: -2 * day + 1 * hour, name: 'Sofia Mendoza', items: [{ id: 'oat-flat-white', qty: 3 }, { id: 'quesadilla', qty: 1 }], pay: 'GCash', source: 'pos' },
      { offset: -2 * day + 4 * hour, name: 'Joshua Aquino', items: [{ id: 'biscoff-frappe', qty: 2 }, { id: 'jjajangmyeon', qty: 1 }], pay: 'Cash', source: 'pos' },
      { offset: -2 * day + 6 * hour, name: 'Katrina Ramos', items: [{ id: 'caffe-latte', qty: 2 }, { id: 'bibimbap', qty: 1 }], pay: 'GCash', source: 'pos' },
      { offset: -1 * day + 1 * hour, name: 'Camille Dizon', items: [{ id: 'biscoff-frappe', qty: 3 }, { id: 'quesadilla', qty: 1 }], pay: 'GCash', source: 'pos' },
      { offset: -1 * day + 3 * hour, name: 'Mark Lim', items: [{ id: 'cold-brew', qty: 2 }, { id: 'bacon-burger', qty: 1 }], pay: 'Card', source: 'pos' },
      { offset: -1 * day + 5 * hour, name: 'Hannah Bautista', items: [{ id: 'spanish-latte', qty: 3 }, { id: 'katsu-karekare', qty: 1 }], pay: 'Cash', source: 'preorder' },
      { offset: -1 * day + 7 * hour, name: '', items: [{ id: 'americano', qty: 2 }, { id: 'classic-waffle', qty: 1 }], pay: 'Cash', source: 'pos' },
      { offset: -6 * hour, name: 'Paolo Santos', items: [{ id: 'caramel-macchiato', qty: 3 }, { id: 'bacon-burger', qty: 1 }], pay: 'GCash', source: 'pos' },
      { offset: -5 * hour, name: 'Sample Customer', items: [{ id: 'spanish-latte', qty: 3 }, { id: 'beef-mushroom', qty: 1 }], pay: 'GCash', source: 'pos' },
      { offset: -4 * hour, name: 'Daniel Villanueva', items: [{ id: 'baked-lasagna', qty: 1 }], pay: 'Cash', source: 'pos', redeemDrink: true },
      { offset: -3 * hour, name: 'Camille Dizon', items: [{ id: 'cookies-frappe', qty: 1 }], pay: 'GCash', source: 'pos', redeemWaffle: true },
      { offset: -2 * hour, name: '', items: [{ id: 'caffe-latte', qty: 2 }, { id: 'katsu-karekare', qty: 1 }], pay: 'Cash', source: 'pos' },
      { offset: -1 * hour, name: 'Sample Customer', items: [{ id: 'oat-flat-white', qty: 2 }, { id: 'crispy-fries', qty: 1 }], pay: 'Card', source: 'preorder' }
    ];
    const salesValues = [];
    const saleItemsValues = [];
    const historyValues = [];
    const usedSaleIds = new Set();

    for (const e of entries) {
      const createdAt = new Date(now + e.offset);
      const cleanName = String(e.name || '').trim();
      const rec = cleanName ? getOrCreateCust(cleanName) : null;

      let subtotal = 0;
      let drinkCount = 0;
      let foodCount = 0;
      const normalizedItems = [];
      for (const it of e.items) {
        const m = menuMap[it.id];
        if (!m || !it.qty) continue;
        const price = Number(m.price);
        const earns = Boolean(m.earns_stamp);
        subtotal += price * it.qty;
        if (earns) drinkCount += it.qty;
        else foodCount += it.qty;
        normalizedItems.push({ id: m.id, name: m.name, category: m.category, price, qty: it.qty, earnsStamp: earns });
      }
      if (normalizedItems.length === 0 && !e.redeemWaffle && !e.redeemDrink) continue;

      let stampsAdded = 0;
      let wafflesEarned = 0;
      let drinksEarned = 0;
      const vouchersRedeemed = [];
      let cardUpdate = 'Walk-in (no stamps)';

      if (rec) {
        if (e.redeemWaffle && rec.free_waffles > 0 && !rec.waffle_claimed) {
          rec.free_waffles = 0;
          rec.waffle_claimed = true;
          vouchersRedeemed.push('Free Waffle');
          normalizedItems.push({ id: 'voucher-waffle', name: 'Free Waffle (Voucher)', category: 'Voucher', price: 0, qty: 1, earnsStamp: false });
        }
        if (e.redeemDrink && rec.free_drinks > 0) {
          vouchersRedeemed.push('Free Drink');
          normalizedItems.push({ id: 'voucher-drink', name: 'Free Drink (Voucher)', category: 'Voucher', price: 0, qty: 1, earnsStamp: false });
          rec.stamps = 0;
          rec.free_waffles = 0;
          rec.free_drinks = 0;
          rec.waffle_claimed = false;
          rec.card_number += 1;
        }
        if (drinkCount > 0) {
          const r = applyStamps(rec.stamps, drinkCount);
          stampsAdded = drinkCount;
          wafflesEarned = r.wafflesEarned;
          drinksEarned = r.drinksEarned;
          if (r.didReset) {
            rec.card_number += 1;
            rec.free_waffles = 0;
            rec.free_drinks = 0;
            rec.waffle_claimed = false;
          }
          rec.stamps = r.stamps;
          if (wafflesEarned > 0 && !rec.waffle_claimed) rec.free_waffles = 1;
          if (drinksEarned > 0) rec.free_drinks = 1;
        }
        rec.lifetime_drinks += drinkCount;
        rec.total_spent += subtotal;
        rec.order_count += 1;
        rec.dirty = true;

        const summary = normalizedItems.map((i) => `${i.qty}x ${i.name}`).join(', ');
        historyValues.push([rec.customer_key, 'purchase', summary, stampsAdded, subtotal, 'Cashier Admin', createdAt]);

        const notes = [];
        notes.push(stampsAdded > 0 ? `+${stampsAdded} (${rec.stamps}/10)` : '0 stamps (no drinks)');
        if (wafflesEarned > 0) notes.push(`+${wafflesEarned} Waffle`);
        if (drinksEarned > 0) notes.push(`+${drinksEarned} Free Drink`);
        if (vouchersRedeemed.length) notes.push(`Used ${vouchersRedeemed.join(', ')}`);
        cardUpdate = notes.join(' · ');
      }

      const source = e.source || 'pos';
      const prefix = source === 'preorder' ? 'PO' : source === 'voucher' ? 'VO' : 'POS';
      let saleId = makeOrderId(prefix);
      while (usedSaleIds.has(saleId)) saleId = makeOrderId(prefix);
      usedSaleIds.add(saleId);

      const payMethod = subtotal === 0 && vouchersRedeemed.length ? 'Voucher' : e.pay;
      salesValues.push([
        saleId, source, null, rec ? rec.customer_key : null, rec ? rec.display_name : 'Walk-in Guest',
        JSON.stringify(normalizedItems), drinkCount, foodCount, subtotal, subtotal, payMethod,
        stampsAdded, wafflesEarned, drinksEarned, JSON.stringify(vouchersRedeemed),
        cardUpdate, 'Cashier Admin', createdAt
      ]);
      for (const it of normalizedItems) {
        saleItemsValues.push([saleId, it.id, it.name, it.category, it.qty, it.price, it.price * it.qty, it.earnsStamp ? 1 : 0]);
      }
    }

    const dirtyCusts = [...custMap.values()].filter((c) => c.dirty);
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      if (dirtyCusts.length) {
        await conn.query(
          `INSERT INTO customers (
             customer_key, display_name, member_code, stamps, card_number,
             waffle_claimed, free_waffles, free_drinks, lifetime_drinks, total_spent, order_count
           ) VALUES ?
           ON DUPLICATE KEY UPDATE
             stamps = VALUES(stamps),
             card_number = VALUES(card_number),
             waffle_claimed = VALUES(waffle_claimed),
             free_waffles = VALUES(free_waffles),
             free_drinks = VALUES(free_drinks),
             lifetime_drinks = VALUES(lifetime_drinks),
             total_spent = VALUES(total_spent),
             order_count = VALUES(order_count)`,
          [dirtyCusts.map((c) => [
            c.customer_key, c.display_name, c.member_code, c.stamps, c.card_number,
            c.waffle_claimed ? 1 : 0, c.free_waffles, c.free_drinks, c.lifetime_drinks, c.total_spent, c.order_count
          ])]
        );
      }
      if (salesValues.length) {
        await conn.query(
          `INSERT INTO sales (
             id, source, preorder_id, customer_key, customer_name, items_json,
             drink_count, food_count, subtotal, total, payment_method,
             stamps_added, waffles_earned, drinks_earned, vouchers_redeemed_json,
             card_update, cashier, created_at
           ) VALUES ?`,
          [salesValues]
        );
      }
      if (saleItemsValues.length) {
        await conn.query(
          `INSERT INTO sale_items (sale_id, item_id, item_name, category, qty, unit_price, line_total, earns_stamp)
           VALUES ?`,
          [saleItemsValues]
        );
      }
      if (historyValues.length) {
        await conn.query(
          `INSERT INTO customer_history (customer_key, entry_type, label, qty, total, created_by, created_at)
           VALUES ?`,
          [historyValues]
        );
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    res.json({ ok: true, count: salesValues.length, accounts: demoUsers.length });
  } catch (err) { next(err); }
});

router.delete('/api/superadmin/data', requireRole('superadmin'), async (_req, res, next) => {
  try {
    await pool.query('DELETE FROM sale_items');
    await pool.query('DELETE FROM sales');
    await pool.query('DELETE FROM preorders');
    await pool.query('DELETE FROM stamp_card_archives');
    await pool.query('DELETE FROM customer_history');
    await pool.query('DELETE FROM customers');
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
