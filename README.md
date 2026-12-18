# Gallory Naic — Web, Loyalty Card & POS System

Full-stack café website, 10-stamp digital loyalty card, advance ordering (pick-up & dine-in with automatic chair reservation), Admin POS terminal, and Super Admin sales/analytics dashboard for **Gallory Naic** (Ibayo Silangan, Naic, Cavite).

## Tech Stack

- **Backend:** Node.js, Express 4, `mysql2/promise`, `multer`, `dotenv`
- **Database:** MySQL / MariaDB (`gallory_naic`, schema in `database/schema.sql`)
- **Frontend:** Vanilla HTML/CSS/JS (dark theme default, light/dark toggle), served minified on the fly via `esbuild`
- **Packaging:** Installable PWA (`public/sw.js`, `public/manifest.json`), Electron desktop app (`electron/`), Capacitor Android project (`android/`)

## Quick Start

### 1. Prerequisites
- Node.js 18+
- MySQL or MariaDB (local setup uses XAMPP MariaDB on port `3307`)

### 2. Configure environment
Copy `.env.example` to `.env` and set your database credentials:

```env
PORT=3000
DB_HOST=127.0.0.1
DB_PORT=3307
DB_USER=root
DB_PASSWORD=
DB_NAME=gallory_naic
```

### 3. Install & run
```bash
npm install
npm start
```

On startup, `src/db.js` automatically creates the `gallory_naic` database, runs `database/schema.sql`, applies idempotent column migrations, and seeds initial menu items and default accounts.

- Local URL: `http://localhost:3000`
- LAN URL (Android / other devices): printed on startup (binds `0.0.0.0:3000`)

### 4. Useful scripts
```bash
npm start          # Start Express + MySQL server
npm run check      # Verify JS syntax, esbuild minification, JSON, DOM IDs, exports, links, and routes
npm run desktop    # Launch Electron desktop app (embeds server.js)
npm run cap:sync   # Rebuild www/ from public/ and sync Android Capacitor project
npm run cap:android# Open android/ in Android Studio
npm run build:mac  # Build macOS Electron app into dist/
npm run build:win  # Build Windows Electron app into dist/
npm run build:linux# Build Linux Electron app into dist/
```

## Folder Structure

```text
Digital loyalty/
├── server.js               # Thin Express entrypoint (mounts middleware, routes, assets)
├── package.json            # Dependencies, scripts, Electron Builder config
├── capacitor.config.json   # Capacitor Android config (points to LAN server URL)
├── .env / .env.example     # Runtime config (.env is gitignored)
├── Gallory.html            # Original client reference file (leave untouched)
├── database/
│   └── schema.sql          # MySQL schema (10 tables)
├── public/                 # Browser-facing frontend files (readable source; minified on serve)
│   ├── index.html          # Landing page (hero, carousel, best sellers, menu, loyalty preview, footer)
│   ├── login.html          # Unified Gmail-only Sign in & Create account (static on desktop)
│   ├── customer.html       # Loyalty card, self-redeem snapshot, order ahead, my orders
│   ├── admin.html          # Check-in, POS register, priority pre-orders queue, approvals
│   ├── superadmin.html     # Sales analytics, reconciliation, members, menu CRUD, approvals, audit log
│   ├── styles.css          # Editorial light/dark design system
│   ├── app.js              # Shared API client, theme/header helpers, telemetry, CSV export
│   ├── manifest.json       # PWA manifest
│   ├── sw.js               # Service worker (bump CACHE_NAME after frontend edits)
│   ├── js/                 # Per-page scripts: index, login, customer, admin, superadmin
│   └── images/             # Logo, icons, hero/, carousel/, menu/, cards/ (private), proofs/ (private)
├── src/                    # Modular backend (never served over HTTP — 404)
│   ├── config.js           # Env vars, paths (ROOT_DIR, PUBLIC_DIR, SCHEMA_PATH), multer uploaders, seeds
│   ├── db.js               # MySQL pool wrapper, migrations, customer key/voucher/chair helpers
│   ├── helpers.js          # Pure utils (member codes, stamp math, scrypt hashing, row formatters)
│   ├── middleware.js       # Session loader, requireRole, rate limiters, CORS, security headers
│   ├── salesService.js     # executeCompleteSale() transactional sale + stamp recording
│   ├── telemetry.js        # Per-device visitor tracking (bot-filtered)
│   ├── assets.js           # Static allowlist, role-gated HTML/JS, private uploads, esbuild cache
│   └── routes/
│       ├── public.js       # /api/health, /telemetry, /gallery, /seats, /menu, /bestsellers
│       ├── auth.js         # /api/auth/me, /login, /register, /logout
│       ├── customer.js     # /api/customer/me, /redeem, /api/preorders
│       ├── admin.js        # /api/admin/users, /bootstrap, /customers/*, /preorders/:id, /sales
│       └── superadmin.js   # /api/superadmin/menu CRUD, /dashboard, /seed, /data
├── scripts/
│   ├── check.js            # Static project validator (`npm run check`)
│   └── prepare-web.js      # Copies public/ -> www/ (excludes images/proofs & images/cards)
├── electron/               # Electron main & preload scripts
├── android/                # Generated Capacitor Android project (requires Android Studio to build APK)
├── www/                    # Generated Capacitor web bundle
└── dist/                   # Generated Electron builds
```

## Roles & Authentication

- **Unified login (`/login.html`):** Single `@gmail.com`-only Email + Password form auto-routes users by role. Non-`@gmail.com` emails are rejected on both client and server (`400`).
- **Registration & approval:** New Customer and Admin registrations start as `pending`.
  - **Admin** can approve/decline `customer` accounts.
  - **Super Admin** can approve/decline `customer` and `admin` accounts.
  - Rejecting a user immediately deletes their active sessions.
- **Role access:**
  - `customer` → Landing page + `customer.html`
  - `admin` → `admin.html` (POS, pre-orders, customer approvals)
  - `superadmin` → `superadmin.html` + `admin.html` (sales analytics, menu CRUD, approvals, audit log)

> **Local dev seed accounts** (defined in `src/config.js` — **change all passwords before deploying publicly**):
> - `superadmin@gmail.com` / `super123`
> - `gallorytattooandcoffee@gmail.com` / `owner123`
> - `admin@gmail.com` / `admin123`
> - `customer@gmail.com` / `customer123`

## Core Business Rules

- **10-stamp loyalty card:**
  - **Drinks only** earn stamps (`1 cup = 1 stamp`, controlled by `menu_items.earns_stamp`). Walk-ins earn `0` stamps.
  - **5th stamp:** unlocks `1 Free Waffle` (1-time claim per card; does not reset the card).
  - **10th stamp:** unlocks `1 Free Drink` (1-time claim; card holds at `10/10` until claimed or rolled over). Claiming saves a `900×520` PNG snapshot to `public/images/cards/` & `stamp_card_archives`, resets the card to `0/10`, increments `card_number`, and clears any unclaimed reward from the previous card.
  - **Member codes:** Cryptographically random `GLR-XXXX-XXXX` (32-char unambiguous alphabet, no `0/O/1/I`), checked for uniqueness across `customers` and `stamp_card_archives`.
  - **No manual stamps:** `POST /api/admin/customers/adjust` returns `403`. Past manual adjustments remain viewable read-only in Super Admin → **Audit log** and are excluded from reconciliation math.
- **Pending pre-order voucher holds:**
  - Vouchers attached to active pre-orders (`status IN ('pending', 'preparing', 'ready')`) are held so customers cannot attach the same voucher to a second pre-order or self-redeem it. Cancelling the pre-order automatically releases the hold.
- **Order ahead & seating:**
  - Supports `Pick-up` and `Dine-in` with custom `<input type="time">` selection.
  - `Dine-in` automatically reserves chairs from `C-01`..`C-24` (`TOTAL_CHAIRS = 24`) for the current day and releases them when completed or cancelled.
  - Payment options: `Pay upon pick-up` or `GCash` (requires image proof saved to `public/images/proofs/`).
- **Admin POS pre-order queue & prep alerts (`public/js/admin.js`):**
  - Automatically sorted: `pending` due within lead window (default **20 mins**) → `preparing` → later `pending` → `ready` → `completed`/`cancelled` (earliest due time first).
  - Fires a top alert banner (visible on all tabs), 2-tone Web Audio chime, in-app toast, tab title counter, and optional Browser Desktop Notification when a `pending` order enters the prep window or a new order arrives.
- **Drink sales vs. stamp reconciliation (`public/js/superadmin.js`):**
  - Verifies `Stamps given (member drinks) + No stamp (walk-in drinks) = Total drinks ordered`.
  - Tracks `Rewards redeemed` (`Free Waffle` count, `Free Drink` count, and `stampsUsed = drinksRedeemed * 10`).
- **Footer telemetry:**
  - Strictly 3 rows: `Local time`, `Active visitors` (seen within 60s), and `Total visitors` (tracked per unique device via `HttpOnly` `gallory_did` cookie + SHA-256 of `IP|UA|Accept-Language`, bot-filtered).

## Database Schema (`database/schema.sql`)

| Table | Purpose |
| :--- | :--- |
| `users` | Accounts (`email`, `password_salt`, `password_hash`, `role`, `status`, `customer_key`) |
| `customers` | Loyalty card state (`member_code`, `stamps`, `card_number`, `free_waffles`, `free_drinks`, `waffle_claimed`, `lifetime_drinks`) |
| `customer_history` | Chronological log of purchases, redemptions, and legacy manual adjustments |
| `stamp_card_archives` | Saved PNG card snapshots and `claim_code` records |
| `menu_items` | Active/inactive menu items, prices, `earns_stamp`, `image_url` |
| `preorders` | Customer advance orders, reserved chairs, GCash proof URL, requested vouchers |
| `sales` | Completed POS, pre-order, and voucher-redemption transactions |
| `sale_items` | Normalized line items per sale (used for best sellers & category breakdown) |
| `sessions` | Server-side session tokens (7-day expiry) |
| `visitors` | Per-device visitor records for telemetry |

## API Overview

- **Public (`src/routes/public.js`):** `GET /api/health`, `/api/telemetry`, `/api/gallery`, `/api/seats`, `/api/menu`, `/api/bestsellers`
- **Auth (`src/routes/auth.js`):** `GET /api/auth/me`, `POST /api/auth/login`, `/api/auth/register`, `/api/auth/logout`
- **Customer (`src/routes/customer.js`):** `GET /api/customer/me`, `POST /api/customer/redeem`, `POST /api/preorders`
- **Admin (`src/routes/admin.js`):** `GET /api/admin/users`, `PATCH /api/admin/users/:id/status`, `GET /api/admin/bootstrap`, `POST /api/admin/customers/redeem`, `PATCH /api/admin/preorders/:id`, `POST /api/admin/sales` (`POST /api/admin/customers/adjust` disabled → `403`)
- **Super Admin (`src/routes/superadmin.js`):** `GET/POST /api/superadmin/menu`, `PUT/DELETE /api/superadmin/menu/:id`, `GET /api/superadmin/dashboard?range=today|7d|30d|all`, `POST /api/superadmin/seed`, `DELETE /api/superadmin/data`

## Security Model

- **Static allowlist (`src/assets.js`):** Only explicit files in `PUBLIC_FILES` and `public/images/` are served. `server.js`, `src/`, `database/`, `scripts/`, `package.json`, `.env`, `node_modules/`, and `README.md` all return `404`.
- **Role-gated portals & scripts:** `customer.html`, `admin.html`, `superadmin.html` redirect to `/login` (`302`) when unauthenticated or wrong role; their corresponding `js/*.js` files return `401`.
- **Private uploads:** `/images/proofs/*` requires `admin`/`superadmin`; `/images/cards/*` enforces ownership (`card-<customerKey>-*`) for customers and allows staff. Both send `Cache-Control: no-store`.
- **Minification & source hardening:** HTML/CSS/JS are minified on serve via `esbuild` (mtime-cached, comments/console/debugger/sourcemaps stripped). `public/app.js` also blocks right-click and common inspect shortcuts as a casual deterrent. *(Note: browsers must still download minified HTML/CSS/JS to render pages; true security is enforced server-side.)*
- **Auth & sessions:** `crypto.scryptSync` + `crypto.timingSafeEqual`, 32-byte random session tokens, `HttpOnly`, `SameSite=Lax`, auto-`Secure` behind HTTPS, 7-day server-side expiry, max password length `128`.
- **Account isolation:** `allocateUniqueCustomerKey()` appends a random suffix if two customers share the same full name, preventing loyalty card collisions.
- **Rate limiting:** In-memory sliding-window limits on `/api/auth/login` (20/15m per IP+email), `/api/auth/register` (10/hr per IP), and `/api/preorders` (25/15m per IP).
- **Uploads & input:** Strict `image/jpeg`, `image/png`, `image/webp` filter (no SVG), `5 MB` cap, PNG magic-byte validation on card snapshots, orphaned proof cleanup on failed pre-orders, item qty capped at `99`, parameterized SQL queries, HTML escaping + CSV formula-injection prefixing in `public/app.js`.
- **Headers:** `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `X-Powered-By` disabled.

## Maintenance Workflow

1. Edit readable source files in `src/` or `public/` (never edit `www/` or `android/app/src/main/assets/public/` directly).
2. If you edit any file in `public/`, bump `CACHE_NAME` in `public/sw.js` so browsers refresh cached assets.
3. Run `npm run check` to catch syntax, DOM ID, export, link, or route issues.
4. Restart `node server.js` after editing `src/` or `server.js` (changes in `public/` are picked up automatically via `mtimeMs`).
5. Run `npm run cap:sync` after frontend changes to keep `www/` and `android/` in sync (note: `images/proofs` and `images/cards` are automatically excluded from `www/` and Electron builds).
