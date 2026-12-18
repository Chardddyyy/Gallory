'use strict';

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');

const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const SCHEMA_PATH = path.join(ROOT_DIR, 'database', 'schema.sql');

const PORT = Number(process.env.PORT || 3000);
function cleanEnv(val) {
  const s = String(val == null ? '' : val).trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

let parsedUrl = null;
const rawDbUrl = cleanEnv(process.env.DATABASE_URL || process.env.MYSQL_URL);
if (rawDbUrl && /^mysql2?:\/\//i.test(rawDbUrl)) {
  try { parsedUrl = new URL(rawDbUrl); } catch {}
}

const safeDecode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
const dbHost = cleanEnv(process.env.DB_HOST) || (parsedUrl && parsedUrl.hostname) || '127.0.0.1';
const dbPort = Number(cleanEnv(process.env.DB_PORT) || (parsedUrl && parsedUrl.port) || 3307);
const dbUser = cleanEnv(process.env.DB_USER) || (parsedUrl && safeDecode(parsedUrl.username)) || 'root';
const dbPassword = cleanEnv(process.env.DB_PASSWORD) || (parsedUrl && safeDecode(parsedUrl.password)) || '';
const dbNameFromUrl = parsedUrl ? parsedUrl.pathname.replace(/^\//, '').trim() : '';
const dbName = cleanEnv(process.env.DB_NAME) || dbNameFromUrl || 'gallory_naic';
const needsSsl = String(process.env.DB_SSL || '').trim().toLowerCase() === 'true'
  || /\.tidbcloud\.com$/i.test(dbHost)
  || /\.aivencloud\.com$/i.test(dbHost);

const DB_CONFIG = {
  host: dbHost,
  port: dbPort,
  user: dbUser,
  password: dbPassword,
  database: dbName,
  connectTimeout: 8000,
  ...(needsSsl ? { ssl: { minVersion: 'TLSv1.2', servername: dbHost, rejectUnauthorized: /\.tidbcloud\.com$/i.test(dbHost) } } : {})
};

const IS_VERCEL = Boolean(process.env.VERCEL);
const TMP_UPLOAD_ROOT = '/tmp/gallory';
const COOKIE_NAME = 'gallory_session';
const TOTAL_CHAIRS = 24;
const STARTED_AT = Date.now();
const MENU_IMG_DIR = path.join(PUBLIC_DIR, 'images', 'menu');
const UPLOAD_MENU_DIR = IS_VERCEL ? path.join(TMP_UPLOAD_ROOT, 'menu') : MENU_IMG_DIR;
const CAROUSEL_IMG_DIR = path.join(PUBLIC_DIR, 'images', 'carousel');
const HERO_IMG_DIR = path.join(PUBLIC_DIR, 'images', 'hero');
const CARDS_IMG_DIR = IS_VERCEL ? path.join(TMP_UPLOAD_ROOT, 'cards') : path.join(PUBLIC_DIR, 'images', 'cards');
const PROOFS_IMG_DIR = IS_VERCEL ? path.join(TMP_UPLOAD_ROOT, 'proofs') : path.join(PUBLIC_DIR, 'images', 'proofs');

const WRITABLE_DIRS = IS_VERCEL
  ? [UPLOAD_MENU_DIR, CARDS_IMG_DIR, PROOFS_IMG_DIR]
  : [MENU_IMG_DIR, CAROUSEL_IMG_DIR, HERO_IMG_DIR, CARDS_IMG_DIR, PROOFS_IMG_DIR];
WRITABLE_DIRS.forEach((dir) => fs.mkdirSync(dir, { recursive: true }));

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const uploadProof = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, PROOFS_IMG_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase() || '.jpg';
      const safeExt = ['.jpg', '.jpeg', '.png', '.webp'].includes(ext) ? ext : '.jpg';
      cb(null, `proof-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${safeExt}`);
    }
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype && ALLOWED_IMAGE_MIMES.has(file.mimetype.toLowerCase())) cb(null, true);
    else cb(new Error('Only image files (JPG, PNG, WEBP) are allowed.'));
  }
});

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_MENU_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase() || '.jpg';
      const safeExt = ['.jpg', '.jpeg', '.png', '.webp'].includes(ext) ? ext : '.jpg';
      cb(null, `item-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${safeExt}`);
    }
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype && ALLOWED_IMAGE_MIMES.has(file.mimetype.toLowerCase())) cb(null, true);
    else cb(new Error('Only image files (JPG, PNG, WEBP) are allowed.'));
  }
});

const INITIAL_MENU = [
  ['espresso', 'Espresso', 'Drinks', 110, 1, 'Double-shot house roast.', 1],
  ['americano', 'Americano', 'Drinks', 130, 1, 'Double espresso over hot or iced water.', 2],
  ['caffe-latte', 'Caffe Latte', 'Drinks', 150, 1, 'Espresso with steamed or cold milk.', 3],
  ['spanish-latte', 'Spanish Latte', 'Drinks', 165, 1, 'Espresso, fresh milk, condensed milk.', 4],
  ['matcha-latte', 'Matcha Latte', 'Drinks', 175, 1, 'Whisked Uji matcha with milk.', 5],
  ['cold-brew', 'Cold Brew', 'Drinks', 145, 1, 'Slow-steeped 18-hour concentrate.', 6],
  ['oat-flat-white', 'Oat Flat White', 'Drinks', 170, 1, 'Ristretto shots with oat milk.', 7],
  ['caramel-macchiato', 'Caramel Macchiato', 'Drinks', 175, 1, 'Milk, espresso, house caramel.', 8],
  ['cookies-frappe', 'Cookies & Cream Frappe', 'Drinks', 185, 1, 'Blended cream base with crushed cookies.', 9],
  ['biscoff-frappe', 'Biscoff Cream Frappe', 'Drinks', 195, 1, 'Blended caramel biscuit with whipped cream.', 10],
  ['classic-waffle', 'Classic Waffle', 'Waffles', 135, 0, 'Crisp waffle with butter and syrup.', 11],
  ['cookies-waffle', 'Cookies & Cream Waffle', 'Waffles', 165, 0, 'Waffles with whipped cream and cookie crumble.', 12],
  ['beef-tapsilog', 'Beef Tapsilog', 'Mains', 195, 0, 'Beef tapa, garlic rice, fried egg, dips.', 13],
  ['bacon-burger', 'Bacon Cheeseburger', 'Mains', 185, 0, 'Beef patty, bacon, cheese sauce, lettuce.', 14],
  ['jjajangmyeon', 'Jjajangmyeon', 'Mains', 210, 0, 'Black bean noodles with crispy pork and sesame.', 15],
  ['bibimbap', 'Bibimbap Rice Bowl', 'Mains', 205, 0, 'Rice bowl, savory beef, vegetables, egg.', 16],
  ['beef-mushroom', 'Beef Mushroom Bowl', 'Mains', 195, 0, 'Steamed rice topped with garlic beef and mushrooms.', 17],
  ['katsu-karekare', 'Crispy Katsu Kare-Kare', 'Mains', 225, 0, 'Pork katsu, peanut sauce, vegetables, bagoong.', 18],
  ['crispy-fries', 'Crispy Fries', 'Snacks', 115, 0, 'Salted fries with ketchup-mayo dip.', 19],
  ['quesadilla', 'Cheese Quesadilla & Chips', 'Snacks', 165, 0, 'Toasted tortilla, corn chips, salsa, cream dip.', 20],
  ['baked-lasagna', 'Baked Lasagna', 'Mains', 215, 0, 'Layered meat sauce, pasta, and melted cheese.', 21],
  ['katsu-alfredo', 'Katsu Alfredo Pasta', 'Mains', 220, 0, 'Creamy alfredo pasta topped with crispy pork katsu.', 22],
  ['katsu-curry', 'Katsu Curry Omelette', 'Mains', 225, 0, 'Japanese curry rice with fluffy omelette and katsu.', 23],
  ['clubhouse-sandwich', 'Clubhouse Sandwich & Fries', 'Snacks', 185, 0, 'Triple-decker toasted sandwich served with fries.', 24]
];

const INITIAL_USERS = [
  ['Super Admin', 'superadmin@gmail.com', 'super123', 'superadmin', 'approved'],
  ['Store Owner', 'gallorytattooandcoffee@gmail.com', 'owner123', 'superadmin', 'approved'],
  ['Cashier Admin', 'admin@gmail.com', 'admin123', 'admin', 'approved'],
  ['Sample Customer', 'customer@gmail.com', 'customer123', 'customer', 'approved']
];

module.exports = {
  ROOT_DIR,
  PUBLIC_DIR,
  SCHEMA_PATH,
  IS_VERCEL,
  PORT,
  DB_CONFIG,
  COOKIE_NAME,
  TOTAL_CHAIRS,
  STARTED_AT,
  MENU_IMG_DIR,
  UPLOAD_MENU_DIR,
  CAROUSEL_IMG_DIR,
  HERO_IMG_DIR,
  CARDS_IMG_DIR,
  PROOFS_IMG_DIR,
  ALLOWED_IMAGE_MIMES,
  uploadProof,
  upload,
  INITIAL_MENU,
  INITIAL_USERS
};
