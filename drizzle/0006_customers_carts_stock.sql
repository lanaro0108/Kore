ALTER TABLE products ADD COLUMN reserved_stock INTEGER NOT NULL DEFAULT 0 CHECK (reserved_stock >= 0);
ALTER TABLE products ADD COLUMN min_stock INTEGER NOT NULL DEFAULT 0 CHECK (min_stock >= 0);
ALTER TABLE products ADD COLUMN weight_grams INTEGER NOT NULL DEFAULT 500 CHECK (weight_grams >= 0);
ALTER TABLE products ADD COLUMN length_cm INTEGER NOT NULL DEFAULT 20 CHECK (length_cm >= 0);
ALTER TABLE products ADD COLUMN width_cm INTEGER NOT NULL DEFAULT 15 CHECK (width_cm >= 0);
ALTER TABLE products ADD COLUMN height_cm INTEGER NOT NULL DEFAULT 10 CHECK (height_cm >= 0);
ALTER TABLE products ADD COLUMN ncm TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN cfop_default TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN origin_code TEXT NOT NULL DEFAULT '0';
ALTER TABLE products ADD COLUMN allow_supplier_checkout INTEGER NOT NULL DEFAULT 0 CHECK (allow_supplier_checkout IN (0, 1));
--> statement-breakpoint
CREATE TABLE customers (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE,
  email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1)),
  cpf TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'anonymized', 'suspended')),
  marketing_consent INTEGER NOT NULL DEFAULT 0 CHECK (marketing_consent IN (0, 1)),
  whatsapp_consent INTEGER NOT NULL DEFAULT 0 CHECK (whatsapp_consent IN (0, 1)),
  privacy_accepted_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner, id),
  UNIQUE (owner, email)
);
--> statement-breakpoint
CREATE INDEX customers_email_lookup ON customers (owner, email COLLATE NOCASE, status);
--> statement-breakpoint
CREATE TABLE customer_sessions (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  csrf_token TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  ip_hash TEXT NOT NULL DEFAULT '',
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  FOREIGN KEY (owner, customer_id) REFERENCES customers (owner, id)
);
--> statement-breakpoint
CREATE INDEX customer_sessions_customer ON customer_sessions (owner, customer_id, revoked_at);
--> statement-breakpoint
CREATE TABLE customer_tokens (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (owner, customer_id) REFERENCES customers (owner, id)
);
--> statement-breakpoint
CREATE TABLE customer_addresses (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  recipient_name TEXT NOT NULL,
  zipcode TEXT NOT NULL,
  street TEXT NOT NULL,
  number TEXT NOT NULL,
  complement TEXT NOT NULL DEFAULT '',
  district TEXT NOT NULL,
  city TEXT NOT NULL,
  state TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner, id),
  FOREIGN KEY (owner, customer_id) REFERENCES customers (owner, id)
);
--> statement-breakpoint
CREATE INDEX customer_addresses_by_customer ON customer_addresses (owner, customer_id, is_default DESC);
--> statement-breakpoint
CREATE TABLE customer_consents (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  consent_type TEXT NOT NULL,
  granted INTEGER NOT NULL CHECK (granted IN (0, 1)),
  policy_version TEXT NOT NULL DEFAULT '1.0',
  ip_hash TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (owner, customer_id) REFERENCES customers (owner, id)
);
--> statement-breakpoint
CREATE TABLE carts (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  customer_id TEXT,
  guest_token_hash TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'converted', 'abandoned')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner, id),
  FOREIGN KEY (owner, customer_id) REFERENCES customers (owner, id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX carts_guest_token ON carts (owner, guest_token_hash) WHERE guest_token_hash IS NOT NULL AND status = 'active';
--> statement-breakpoint
CREATE INDEX carts_customer ON carts (owner, customer_id, status);
--> statement-breakpoint
CREATE TABLE cart_items (
  owner TEXT NOT NULL,
  cart_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_snapshot INTEGER NOT NULL CHECK (unit_price_snapshot >= 0),
  added_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner, cart_id, product_id),
  FOREIGN KEY (owner, cart_id) REFERENCES carts (owner, id),
  FOREIGN KEY (owner, product_id) REFERENCES products (owner, id)
);
--> statement-breakpoint
CREATE TABLE stock_movements (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  product_id TEXT NOT NULL,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('in', 'out', 'adjustment', 'reserve', 'release', 'commit')),
  quantity INTEGER NOT NULL,
  previous_stock INTEGER NOT NULL,
  new_stock INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  reference_type TEXT NOT NULL DEFAULT '',
  reference_id TEXT NOT NULL DEFAULT '',
  actor_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (owner, product_id) REFERENCES products (owner, id)
);
--> statement-breakpoint
CREATE INDEX stock_movements_product ON stock_movements (owner, product_id, created_at DESC);
--> statement-breakpoint
CREATE TABLE stock_reservations (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  status TEXT NOT NULL CHECK (status IN ('active', 'committed', 'released', 'expired')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner, id),
  FOREIGN KEY (owner, product_id) REFERENCES products (owner, id)
);
--> statement-breakpoint
CREATE INDEX stock_reservations_active ON stock_reservations (owner, status, expires_at);
--> statement-breakpoint
CREATE INDEX stock_reservations_order ON stock_reservations (owner, order_id);
