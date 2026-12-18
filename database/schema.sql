CREATE DATABASE IF NOT EXISTS gallory_naic
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE gallory_naic;

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(190) NOT NULL UNIQUE,
  password_salt VARCHAR(64) NOT NULL,
  password_hash VARCHAR(128) NOT NULL,
  role ENUM('customer', 'admin', 'superadmin') NOT NULL DEFAULT 'customer',
  status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
  customer_key VARCHAR(128) NULL,
  approved_by VARCHAR(120) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_users_status (status),
  INDEX idx_users_role (role)
);

CREATE TABLE IF NOT EXISTS menu_items (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  category ENUM('Drinks', 'Waffles', 'Mains', 'Snacks') NOT NULL,
  price INT NOT NULL,
  earns_stamp TINYINT(1) NOT NULL DEFAULT 0,
  description VARCHAR(255) NOT NULL DEFAULT '',
  image_url VARCHAR(255) NOT NULL DEFAULT '',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  sort_order INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS customers (
  customer_key VARCHAR(128) NOT NULL PRIMARY KEY,
  display_name VARCHAR(120) NOT NULL,
  member_code VARCHAR(16) NOT NULL UNIQUE,
  stamps INT NOT NULL DEFAULT 0,
  card_number INT NOT NULL DEFAULT 1,
  waffle_claimed TINYINT(1) NOT NULL DEFAULT 0,
  free_waffles INT NOT NULL DEFAULT 0,
  free_drinks INT NOT NULL DEFAULT 0,
  lifetime_drinks INT NOT NULL DEFAULT 0,
  total_spent INT NOT NULL DEFAULT 0,
  order_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS customer_history (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  customer_key VARCHAR(128) NOT NULL,
  entry_type VARCHAR(32) NOT NULL,
  label VARCHAR(500) NOT NULL,
  qty INT NOT NULL DEFAULT 0,
  total INT NOT NULL DEFAULT 0,
  created_by VARCHAR(120) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_hist_customer (customer_key, created_at),
  CONSTRAINT fk_hist_customer FOREIGN KEY (customer_key)
    REFERENCES customers(customer_key) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS preorders (
  id VARCHAR(32) NOT NULL PRIMARY KEY,
  customer_key VARCHAR(128) NOT NULL,
  customer_name VARCHAR(120) NOT NULL,
  items_json JSON NOT NULL,
  drink_count INT NOT NULL DEFAULT 0,
  food_count INT NOT NULL DEFAULT 0,
  subtotal INT NOT NULL DEFAULT 0,
  pickup_time VARCHAR(64) NOT NULL DEFAULT 'In 20 mins',
  order_type ENUM('pickup', 'dinein') NOT NULL DEFAULT 'pickup',
  guest_count INT NOT NULL DEFAULT 1,
  reserved_chairs VARCHAR(255) NOT NULL DEFAULT '',
  payment_method ENUM('pickup', 'gcash') NOT NULL DEFAULT 'pickup',
  payment_status ENUM('unpaid', 'pending_verification', 'paid') NOT NULL DEFAULT 'unpaid',
  payment_proof_url VARCHAR(255) NOT NULL DEFAULT '',
  gcash_ref VARCHAR(64) NOT NULL DEFAULT '',
  note VARCHAR(255) NOT NULL DEFAULT '',
  request_waffle TINYINT(1) NOT NULL DEFAULT 0,
  request_drink TINYINT(1) NOT NULL DEFAULT 0,
  status ENUM('pending', 'preparing', 'ready', 'completed', 'cancelled') NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_po_customer (customer_key, created_at),
  INDEX idx_po_status (status, created_at),
  CONSTRAINT fk_po_customer FOREIGN KEY (customer_key)
    REFERENCES customers(customer_key) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS sales (
  id VARCHAR(32) NOT NULL PRIMARY KEY,
  source ENUM('pos', 'preorder', 'voucher') NOT NULL,
  preorder_id VARCHAR(32) NULL,
  customer_key VARCHAR(128) NULL,
  customer_name VARCHAR(120) NOT NULL,
  items_json JSON NOT NULL,
  drink_count INT NOT NULL DEFAULT 0,
  food_count INT NOT NULL DEFAULT 0,
  subtotal INT NOT NULL DEFAULT 0,
  total INT NOT NULL DEFAULT 0,
  payment_method VARCHAR(32) NOT NULL DEFAULT 'Cash',
  stamps_added INT NOT NULL DEFAULT 0,
  waffles_earned INT NOT NULL DEFAULT 0,
  drinks_earned INT NOT NULL DEFAULT 0,
  vouchers_redeemed_json JSON NOT NULL,
  card_update VARCHAR(255) NOT NULL DEFAULT '',
  cashier VARCHAR(120) NOT NULL DEFAULT 'Admin',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_sales_created (created_at),
  INDEX idx_sales_customer (customer_key),
  CONSTRAINT fk_sales_customer FOREIGN KEY (customer_key)
    REFERENCES customers(customer_key) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS sale_items (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  sale_id VARCHAR(32) NOT NULL,
  item_id VARCHAR(64) NOT NULL,
  item_name VARCHAR(120) NOT NULL,
  category VARCHAR(32) NOT NULL,
  qty INT NOT NULL,
  unit_price INT NOT NULL,
  line_total INT NOT NULL,
  earns_stamp TINYINT(1) NOT NULL DEFAULT 0,
  INDEX idx_si_sale (sale_id),
  CONSTRAINT fk_si_sale FOREIGN KEY (sale_id)
    REFERENCES sales(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS sessions (
  token VARCHAR(64) NOT NULL PRIMARY KEY,
  user_id INT NULL,
  role ENUM('customer', 'admin', 'superadmin') NOT NULL,
  email VARCHAR(190) NULL,
  customer_key VARCHAR(128) NULL,
  display_name VARCHAR(120) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_sessions_created (created_at)
);

CREATE TABLE IF NOT EXISTS visitors (
  visitor_id VARCHAR(64) NOT NULL PRIMARY KEY,
  device_hash VARCHAR(64) NULL UNIQUE,
  device_type ENUM('mobile', 'tablet', 'desktop') NOT NULL DEFAULT 'desktop',
  ip_address VARCHAR(64) NOT NULL DEFAULT '',
  user_agent VARCHAR(255) NOT NULL DEFAULT '',
  visit_count INT NOT NULL DEFAULT 1,
  first_seen TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_visitors_last (last_seen),
  INDEX idx_visitors_first (first_seen)
);

CREATE TABLE IF NOT EXISTS stamp_card_archives (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  customer_key VARCHAR(128) NOT NULL,
  member_code VARCHAR(16) NOT NULL,
  card_number INT NOT NULL DEFAULT 1,
  stamps_filled INT NOT NULL DEFAULT 10,
  reward_claimed VARCHAR(64) NOT NULL,
  claim_code VARCHAR(32) NOT NULL,
  image_url VARCHAR(255) NOT NULL DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_arch_customer (customer_key, created_at),
  CONSTRAINT fk_arch_customer FOREIGN KEY (customer_key)
    REFERENCES customers(customer_key) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS piercing_calendar (
  slot_date DATE NOT NULL PRIMARY KEY,
  status ENUM('open', 'closed', 'store_closed') NOT NULL DEFAULT 'open',
  hours_label VARCHAR(80) NOT NULL DEFAULT '',
  note VARCHAR(255) NOT NULL DEFAULT '',
  updated_by VARCHAR(120) NOT NULL DEFAULT '',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS piercing_requests (
  id VARCHAR(32) NOT NULL PRIMARY KEY,
  user_id INT NOT NULL,
  customer_key VARCHAR(128) NULL,
  customer_name VARCHAR(120) NOT NULL,
  customer_email VARCHAR(190) NOT NULL DEFAULT '',
  slot_date DATE NOT NULL,
  preferred_time VARCHAR(32) NOT NULL,
  placement VARCHAR(120) NOT NULL,
  note VARCHAR(255) NOT NULL DEFAULT '',
  status ENUM('pending', 'approved', 'declined', 'cancelled') NOT NULL DEFAULT 'pending',
  admin_note VARCHAR(255) NOT NULL DEFAULT '',
  reviewed_by VARCHAR(120) NOT NULL DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_piercing_date (slot_date),
  INDEX idx_piercing_user (user_id),
  INDEX idx_piercing_status (status)
);
