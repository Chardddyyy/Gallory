'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { TOTAL_CHAIRS, CARDS_IMG_DIR } = require('./config');

function normalizeKey(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\s+/g, '-');
}

function slugifyId(name) {
  const base = normalizeKey(name).slice(0, 48) || 'item';
  return `${base}-${crypto.randomBytes(2).toString('hex')}`;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 chars, no 0/O/1/I

function generateMemberCode() {
  let partA = '';
  let partB = '';
  for (let i = 0; i < 4; i++) {
    partA += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
    partB += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
  }
  return `GLR-${partA}-${partB}`;
}

function applyStamps(currentStamps, addedDrinks) {
  // Hold at 10 when reaching the 10th stamp so the customer can see and redeem
  // their completed card (1-time claim per card; resets to 0 on claim or overflow).
  let stamps = Math.max(0, Math.min(10, Math.floor(Number(currentStamps) || 0)));
  const count = Math.max(0, Math.floor(Number(addedDrinks) || 0));
  let wafflesEarned = 0;
  let drinksEarned = 0;
  let didReset = false;
  for (let i = 0; i < count; i++) {
    if (stamps === 10) {
      stamps = 0;
      didReset = true;
    }
    stamps += 1;
    if (stamps === 5) wafflesEarned += 1;
    else if (stamps === 10) drinksEarned += 1;
  }
  return { stamps, wafflesEarned, drinksEarned, didReset };
}

function hashPassword(pw, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(String(pw), s, 32).toString('hex');
  return { salt: s, hash: h };
}

function verifyPassword(pw, salt, expectedHash) {
  const { hash } = hashPassword(pw, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(String(expectedHash), 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function makeOrderId(prefix) {
  return `${prefix}-${crypto.randomInt(1000, 9999)}${String(Date.now()).slice(-3)}`;
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = decodeURIComponent(part.slice(idx + 1).trim());
    if (k) out[k] = v;
  }
  return out;
}

function parseJsonCol(val, fallback) {
  if (val == null) return fallback;
  if (typeof val === 'object') return val;
  try { return JSON.parse(val); } catch { return fallback; }
}

function isValidEmail(email) {
  return /^[^\s@]+@gmail\.com$/i.test(String(email || '').trim());
}

function formatMenuRow(r) {
  return {
    id: r.id,
    name: r.name,
    category: r.category,
    price: Number(r.price),
    earnsStamp: Boolean(r.earns_stamp),
    desc: r.description || '',
    imageUrl: r.image_url || '',
    isActive: Boolean(r.is_active),
    sortOrder: Number(r.sort_order || 0)
  };
}

function formatCustomerRow(r) {
  if (!r) return null;
  return {
    key: r.customer_key,
    displayName: r.display_name,
    memberCode: r.member_code,
    stamps: Number(r.stamps),
    cardNumber: Number(r.card_number) || 1,
    waffleClaimed: Boolean(r.waffle_claimed),
    freeWaffles: Number(r.free_waffles),
    freeDrinks: Number(r.free_drinks),
    lifetimeDrinks: Number(r.lifetime_drinks),
    totalSpent: Number(r.total_spent),
    orderCount: Number(r.order_count),
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

function formatPreOrderRow(r) {
  return {
    id: r.id,
    customerKey: r.customer_key,
    customerName: r.customer_name,
    items: parseJsonCol(r.items_json, []),
    drinkCount: Number(r.drink_count),
    foodCount: Number(r.food_count),
    subtotal: Number(r.subtotal),
    pickupTime: r.pickup_time,
    orderType: r.order_type || 'pickup',
    guestCount: Number(r.guest_count) || 1,
    reservedChairs: r.reserved_chairs || '',
    paymentMethod: r.payment_method || 'pickup',
    paymentStatus: r.payment_status || 'unpaid',
    paymentProofUrl: r.payment_proof_url || '',
    gcashRef: r.gcash_ref || '',
    note: r.note || '',
    requestedVouchers: {
      waffle: Boolean(r.request_waffle),
      drink: Boolean(r.request_drink)
    },
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

function formatSaleRow(r) {
  return {
    id: r.id,
    source: r.source,
    preOrderId: r.preorder_id,
    customerKey: r.customer_key,
    customerName: r.customer_name,
    items: parseJsonCol(r.items_json, []),
    drinkCount: Number(r.drink_count),
    foodCount: Number(r.food_count),
    subtotal: Number(r.subtotal),
    total: Number(r.total),
    paymentMethod: r.payment_method,
    stampsAdded: Number(r.stamps_added),
    wafflesEarned: Number(r.waffles_earned),
    drinksEarned: Number(r.drinks_earned),
    vouchersRedeemed: parseJsonCol(r.vouchers_redeemed_json, []),
    cardUpdate: r.card_update || '',
    cashier: r.cashier,
    createdAt: r.created_at
  };
}

function listImagesIn(dir, urlPrefix) {
  try {
    return fs.readdirSync(dir)
      .filter((f) => /\.(jpe?g|png|webp|avif)$/i.test(f) && !f.startsWith('.'))
      .sort()
      .map((f) => `${urlPrefix}/${encodeURIComponent(f)}`);
  } catch {
    return [];
  }
}

function allocateChairs(takenSet, count) {
  const free = [];
  for (let i = 1; i <= TOTAL_CHAIRS; i++) {
    const label = `C-${String(i).padStart(2, '0')}`;
    if (!takenSet.has(label)) {
      free.push(label);
      if (free.length === count) return free;
    }
  }
  return null;
}

function formatTime12h(raw) {
  const m = String(raw || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return String(raw || '').trim().slice(0, 64) || 'As soon as possible';
  let h = Number(m[1]);
  const min = m[2];
  if (h < 0 || h > 23) return String(raw).slice(0, 64);
  const suffix = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${min} ${suffix}`;
}

function saveSnapshotDataUrl(customerKey, dataUrl) {
  if (typeof dataUrl !== 'string') return '';
  const m = dataUrl.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return '';
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length < 8 || buf.length > 3 * 1024 * 1024) return '';
  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!buf.subarray(0, 8).equals(pngSig)) return '';
  const safeKey = normalizeKey(customerKey).slice(0, 32) || 'member';
  const filename = `card-${safeKey}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}.png`;
  fs.writeFileSync(path.join(CARDS_IMG_DIR, filename), buf);
  return `images/cards/${filename}`;
}

module.exports = {
  normalizeKey,
  slugifyId,
  generateMemberCode,
  applyStamps,
  hashPassword,
  verifyPassword,
  makeOrderId,
  parseCookies,
  parseJsonCol,
  isValidEmail,
  formatMenuRow,
  formatCustomerRow,
  formatPreOrderRow,
  formatSaleRow,
  listImagesIn,
  allocateChairs,
  formatTime12h,
  saveSnapshotDataUrl
};
