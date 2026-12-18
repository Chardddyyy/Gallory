'use strict';

const express = require('express');
const { DB_CONFIG, TOTAL_CHAIRS, HERO_IMG_DIR, CAROUSEL_IMG_DIR } = require('../config');
const { listImagesIn, formatMenuRow, formatTime12h, allocateChairs } = require('../helpers');
const { pool, getReservedChairsSet } = require('../db');
const { trackDeviceVisitor } = require('../telemetry');

const router = express.Router();

router.get('/api/health', async (_req, res) => {
  const [rows] = await pool.query('SELECT 1 AS ok');
  res.json({ ok: rows[0].ok === 1, database: DB_CONFIG.database });
});

router.get('/api/telemetry', async (req, res, next) => {
  try {
    await trackDeviceVisitor(req, res);
    const [[tot]] = await pool.query('SELECT COUNT(*) AS c FROM visitors');
    const [[act]] = await pool.query('SELECT COUNT(*) AS c FROM visitors WHERE last_seen >= NOW() - INTERVAL 60 SECOND');
    const [[today]] = await pool.query('SELECT COUNT(*) AS c FROM visitors WHERE DATE(last_seen) = CURDATE()');
    const [calRows] = await pool.query(
      'SELECT status, hours_label, note FROM piercing_calendar WHERE slot_date = CURDATE() LIMIT 1'
    );
    const cal = calRows[0] || null;
    const status = cal && ['open', 'closed', 'store_closed'].includes(cal.status) ? cal.status : 'open';
    res.json({
      ok: true,
      totalVisitors: Number(tot.c),
      activeVisitors: Number(act.c),
      todayVisitors: Number(today.c),
      storeStatus: {
        status,
        isClosed: status === 'store_closed',
        hoursLabel: cal ? (cal.hours_label || '') : '',
        note: cal ? (cal.note || '') : ''
      },
      serverTime: new Date().toISOString()
    });
  } catch (err) { next(err); }
});

const FALLBACK_CAROUSEL = [
  'images/carousel/01-storefront.jpg',
  'images/carousel/02-seating-bar.jpg',
  'images/carousel/03-dining-lanterns.jpg',
  'images/carousel/04-coffee-art-corner.jpg',
  'images/carousel/05-golden-blinds.jpg',
  'images/carousel/06-espresso-machine.jpg',
  'images/carousel/07-iced-coasters.jpg',
  'images/carousel/08-shelf-merch.png',
  'images/carousel/09-food-spread.jpg',
  'images/carousel/10-lasagna-drinks.jpg',
  'images/carousel/11-community.jpg',
  'images/carousel/12-tattoo-station.jpg'
];

router.get('/api/gallery', (_req, res) => {
  const heroes = listImagesIn(HERO_IMG_DIR, 'images/hero');
  let carousel = listImagesIn(CAROUSEL_IMG_DIR, 'images/carousel');
  if (carousel.length === 0) carousel = FALLBACK_CAROUSEL;
  res.json({ ok: true, hero: heroes[0] || 'images/hero/hero-counter.jpg', carousel });
});

router.get('/api/seats', async (_req, res, next) => {
  try {
    const taken = await getReservedChairsSet(pool);
    res.json({
      ok: true,
      totalChairs: TOTAL_CHAIRS,
      reservedChairs: Array.from(taken).sort(),
      availableCount: Math.max(0, TOTAL_CHAIRS - taken.size)
    });
  } catch (err) { next(err); }
});

router.get('/api/menu', async (_req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const [rows] = await pool.query(
      'SELECT * FROM menu_items WHERE is_active = 1 ORDER BY sort_order ASC, name ASC'
    );
    res.json({ ok: true, menu: rows.map(formatMenuRow) });
  } catch (err) { next(err); }
});

router.get('/api/bestsellers', async (_req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const [rows] = await pool.query(`
      SELECT m.*, s.total_sold
      FROM menu_items m
      INNER JOIN (
        SELECT item_id, SUM(qty) AS total_sold
        FROM sale_items
        WHERE unit_price > 0
        GROUP BY item_id
      ) s ON s.item_id = m.id
      WHERE m.is_active = 1
      ORDER BY s.total_sold DESC, m.sort_order ASC
      LIMIT 6
    `);
    if (rows.length >= 3) {
      return res.json({
        ok: true,
        hasSalesData: true,
        items: rows.map((r) => ({ ...formatMenuRow(r), totalSold: Number(r.total_sold) }))
      });
    }
    const [fallback] = await pool.query(
      'SELECT * FROM menu_items WHERE is_active = 1 ORDER BY sort_order ASC LIMIT 6'
    );
    res.json({
      ok: true,
      hasSalesData: false,
      items: fallback.map((r) => ({ ...formatMenuRow(r), totalSold: 0 }))
    });
  } catch (err) { next(err); }
});

module.exports = router;
