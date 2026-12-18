'use strict';

const crypto = require('crypto');
const { parseCookies } = require('./helpers');
const { pool } = require('./db');

const DEVICE_COOKIE = 'gallory_did';

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return String((req.socket && req.socket.remoteAddress) || req.ip || '127.0.0.1').replace(/^::ffff:/, '');
}

function detectDeviceType(ua) {
  const s = String(ua || '').toLowerCase();
  if (/ipad|tablet|playbook|silk|(android(?!.*mobi))/.test(s)) return 'tablet';
  if (/mobi|iphone|ipod|android|blackberry|iemobile|opera mini/.test(s)) return 'mobile';
  return 'desktop';
}

function isBotRequest(ua) {
  const s = String(ua || '').toLowerCase();
  if (!s) return true;
  return /bot|crawler|spider|headlesschrome|phantomjs|slurp|curl\/|wget\/|postman|insomnia|node-fetch|undici|python-requests/.test(s);
}

function appendSetCookie(res, cookieStr) {
  const prev = res.getHeader('Set-Cookie');
  if (!prev) res.setHeader('Set-Cookie', cookieStr);
  else if (Array.isArray(prev)) res.setHeader('Set-Cookie', [...prev, cookieStr]);
  else res.setHeader('Set-Cookie', [prev, cookieStr]);
}

async function trackDeviceVisitor(req, res) {
  const ua = String(req.headers['user-agent'] || '').slice(0, 255);
  if (isBotRequest(ua)) return null;

  const ip = getClientIp(req).slice(0, 64);
  const lang = String(req.headers['accept-language'] || '').slice(0, 64);
  const deviceType = detectDeviceType(ua);
  const deviceHash = crypto.createHash('sha256').update(`${ip}|${ua}|${lang}`).digest('hex');

  const cookies = parseCookies(req);
  const cookieVid = cookies[DEVICE_COOKIE] && /^[a-zA-Z0-9_-]{12,64}$/.test(cookies[DEVICE_COOKIE])
    ? cookies[DEVICE_COOKIE]
    : null;

  let row = null;
  if (cookieVid) {
    const [r] = await pool.query('SELECT visitor_id FROM visitors WHERE visitor_id = ? LIMIT 1', [cookieVid]);
    if (r.length > 0) row = r[0];
  }
  if (!row) {
    const [r] = await pool.query('SELECT visitor_id FROM visitors WHERE device_hash = ? LIMIT 1', [deviceHash]);
    if (r.length > 0) row = r[0];
  }

  let vid;
  if (row) {
    vid = row.visitor_id;
    await pool.query(
      `UPDATE visitors
       SET device_hash = ?,
           device_type = ?,
           ip_address = ?,
           user_agent = ?,
           visit_count = IF(TIMESTAMPDIFF(MINUTE, last_seen, NOW()) >= 30, visit_count + 1, visit_count),
           last_seen = NOW()
       WHERE visitor_id = ?`,
      [deviceHash, deviceType, ip, ua, vid]
    );
  } else {
    vid = `dev_${crypto.randomBytes(12).toString('hex')}`;
    await pool.query(
      `INSERT INTO visitors (visitor_id, device_hash, device_type, ip_address, user_agent, visit_count, first_seen, last_seen)
       VALUES (?, ?, ?, ?, ?, 1, NOW(), NOW())`,
      [vid, deviceHash, deviceType, ip, ua]
    );
  }

  if (cookieVid !== vid) {
    appendSetCookie(res, `${DEVICE_COOKIE}=${encodeURIComponent(vid)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`);
  }
  return vid;
}

module.exports = {
  DEVICE_COOKIE,
  getClientIp,
  detectDeviceType,
  isBotRequest,
  appendSetCookie,
  trackDeviceVisitor
};
