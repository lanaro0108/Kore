CREATE TABLE orders (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  number TEXT NOT NULL,
  idempotency_key TEXT,
  customer_id TEXT,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL DEFAULT '',
  customer_cpf TEXT NOT NULL DEFAULT '',
  customer_phone TEXT NOT NULL DEFAULT '',
  shipping_address_json TEXT NOT NULL DEFAULT '{}',
  channel TEXT NOT NULL DEFAULT 'storefront' CHECK (channel IN ('storefront', 'admin', 'whatsapp')),
  order_status TEXT NOT NULL CHECK (order_status IN ('pending_payment', 'awaiting_confirmation', 'confirmed', 'preparing', 'shipped', 'delivered', 'cancelled', 'refunded')),
  payment_status TEXT NOT NULL CHECK (payment_status IN ('pending', 'authorized', 'paid', 'partially_refunded', 'refunded', 'failed', 'expired', 'cancelled')),
  fiscal_status TEXT NOT NULL DEFAULT 'none' CHECK (fiscal_status IN ('none', 'draft', 'sending', 'processing', 'authorized', 'rejected', 'cancelled', 'denied')),
  shipping_status TEXT NOT NULL DEFAULT 'pending' CHECK (shipping_status IN ('pending', 'quoted', 'label_created', 'posted', 'in_transit', 'delivered', 'returned', 'cancelled')),
  return_status TEXT NOT NULL DEFAULT 'none' CHECK (return_status IN ('none', 'requested', 'approved', 'received', 'refunded', 'rejected')),
  subtotal INTEGER NOT NULL CHECK (subtotal >= 0),
  discount INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0),
  freight INTEGER NOT NULL DEFAULT 0 CHECK (freight >= 0),
  fees INTEGER NOT NULL DEFAULT 0 CHECK (fees >= 0),
  total INTEGER NOT NULL CHECK (total >= 0),
  payment_method TEXT NOT NULL DEFAULT 'pix',
  shipping_method TEXT NOT NULL DEFAULT 'manual',
  shipping_carrier TEXT NOT NULL DEFAULT '',
  shipping_service TEXT NOT NULL DEFAULT '',
  shipping_days INTEGER,
  requires_supplier_confirmation INTEGER NOT NULL DEFAULT 0 CHECK (requires_supplier_confirmation IN (0, 1)),
  notes TEXT NOT NULL DEFAULT '',
  internal_notes TEXT NOT NULL DEFAULT '',
  ordered_day TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner, id),
  UNIQUE (owner, number),
  FOREIGN KEY (owner, customer_id) REFERENCES customers (owner, id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX orders_idempotency ON orders (owner, idempotency_key) WHERE idempotency_key IS NOT NULL;
--> statement-breakpoint
CREATE INDEX orders_day ON orders (owner, ordered_day DESC, created_at DESC);
--> statement-breakpoint
CREATE INDEX orders_customer ON orders (owner, customer_id, created_at DESC);
--> statement-breakpoint
CREATE TABLE order_items (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  sku TEXT NOT NULL,
  product_name TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  unit_cost INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  discount INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0),
  tax_amount INTEGER NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  total INTEGER NOT NULL CHECK (total >= 0),
  fulfillment_source TEXT NOT NULL DEFAULT 'own_stock' CHECK (fulfillment_source IN ('own_stock', 'supplier', 'confirm')),
  supplier_id TEXT,
  supplier_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (supplier_confirmed IN (0, 1)),
  created_at TEXT NOT NULL,
  PRIMARY KEY (owner, id),
  FOREIGN KEY (owner, order_id) REFERENCES orders (owner, id),
  FOREIGN KEY (owner, product_id) REFERENCES products (owner, id),
  FOREIGN KEY (owner, supplier_id) REFERENCES suppliers (owner, id)
);
--> statement-breakpoint
CREATE INDEX order_items_by_order ON order_items (owner, order_id);
--> statement-breakpoint
CREATE TABLE order_status_history (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  order_id TEXT NOT NULL,
  domain TEXT NOT NULL CHECK (domain IN ('order', 'payment', 'fiscal', 'shipping', 'return')),
  from_status TEXT NOT NULL DEFAULT '',
  to_status TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  actor_type TEXT NOT NULL DEFAULT 'system',
  actor_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (owner, order_id) REFERENCES orders (owner, id)
);
--> statement-breakpoint
CREATE INDEX order_status_history_order ON order_status_history (owner, order_id, created_at DESC);
--> statement-breakpoint
CREATE TABLE payments (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_payment_id TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT,
  method TEXT NOT NULL CHECK (method IN ('pix', 'credit_card', 'debit_card', 'boleto', 'manual')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'processing', 'paid', 'failed', 'expired', 'cancelled', 'partially_refunded', 'refunded')),
  amount INTEGER NOT NULL CHECK (amount >= 0),
  fee_amount INTEGER NOT NULL DEFAULT 0 CHECK (fee_amount >= 0),
  net_amount INTEGER NOT NULL DEFAULT 0,
  installments INTEGER NOT NULL DEFAULT 1 CHECK (installments >= 1),
  pix_qr_code TEXT NOT NULL DEFAULT '',
  pix_qr_code_base64 TEXT NOT NULL DEFAULT '',
  pix_copy_paste TEXT NOT NULL DEFAULT '',
  checkout_url TEXT NOT NULL DEFAULT '',
  card_brand TEXT NOT NULL DEFAULT '',
  card_last4 TEXT NOT NULL DEFAULT '',
  expires_at TEXT,
  paid_at TEXT,
  raw_metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner, id),
  FOREIGN KEY (owner, order_id) REFERENCES orders (owner, id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX payments_provider_ref ON payments (provider, provider_payment_id) WHERE provider_payment_id <> '';
--> statement-breakpoint
CREATE INDEX payments_order ON payments (owner, order_id, created_at DESC);
--> statement-breakpoint
CREATE INDEX payments_status ON payments (owner, status, expires_at);
--> statement-breakpoint
CREATE TABLE payment_events (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  payment_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  provider_event_id TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  FOREIGN KEY (owner, payment_id) REFERENCES payments (owner, id),
  FOREIGN KEY (owner, order_id) REFERENCES orders (owner, id)
);
--> statement-breakpoint
CREATE TABLE webhook_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  external_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  signature_valid INTEGER NOT NULL CHECK (signature_valid IN (0, 1)),
  status TEXT NOT NULL CHECK (status IN ('received', 'processed', 'ignored', 'failed')),
  payload_json TEXT NOT NULL,
  error_message TEXT NOT NULL DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 1,
  received_at TEXT NOT NULL,
  processed_at TEXT,
  UNIQUE (provider, external_event_id)
);
--> statement-breakpoint
CREATE TABLE refunds (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  payment_id TEXT NOT NULL,
  provider_refund_id TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL CHECK (amount > 0),
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'failed')),
  requested_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner, id),
  FOREIGN KEY (owner, order_id) REFERENCES orders (owner, id),
  FOREIGN KEY (owner, payment_id) REFERENCES payments (owner, id)
);
--> statement-breakpoint
CREATE TABLE reconciliations (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  payment_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  expected_amount INTEGER NOT NULL,
  provider_amount INTEGER NOT NULL,
  provider_fee INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('matched', 'divergent', 'resolved', 'missing_provider')),
  notes TEXT NOT NULL DEFAULT '',
  checked_at TEXT NOT NULL,
  resolved_by TEXT NOT NULL DEFAULT '',
  resolved_at TEXT,
  PRIMARY KEY (owner, id),
  FOREIGN KEY (owner, payment_id) REFERENCES payments (owner, id),
  FOREIGN KEY (owner, order_id) REFERENCES orders (owner, id)
);
--> statement-breakpoint
CREATE TABLE shipments (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  supplier_id TEXT,
  carrier TEXT NOT NULL DEFAULT '',
  service TEXT NOT NULL DEFAULT '',
  method TEXT NOT NULL DEFAULT 'manual' CHECK (method IN ('carrier', 'manual', 'pickup')),
  tracking_code TEXT NOT NULL DEFAULT '',
  label_url TEXT NOT NULL DEFAULT '',
  external_id TEXT NOT NULL DEFAULT '',
  freight_cost INTEGER NOT NULL DEFAULT 0 CHECK (freight_cost >= 0),
  estimated_days INTEGER,
  status TEXT NOT NULL CHECK (status IN ('pending', 'label_created', 'posted', 'in_transit', 'delivered', 'returned', 'cancelled')),
  shipped_at TEXT,
  delivered_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner, id),
  FOREIGN KEY (owner, order_id) REFERENCES orders (owner, id),
  FOREIGN KEY (owner, supplier_id) REFERENCES suppliers (owner, id)
);
--> statement-breakpoint
CREATE INDEX shipments_order ON shipments (owner, order_id);
--> statement-breakpoint
CREATE TABLE shipment_events (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  shipment_id TEXT NOT NULL,
  status TEXT NOT NULL,
  description TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (owner, shipment_id) REFERENCES shipments (owner, id)
);
--> statement-breakpoint
CREATE INDEX shipment_events_shipment ON shipment_events (owner, shipment_id, occurred_at DESC);
--> statement-breakpoint
CREATE TABLE order_returns (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  customer_id TEXT,
  reason TEXT NOT NULL,
  items_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL CHECK (status IN ('requested', 'approved', 'received', 'refunded', 'rejected')),
  resolution_notes TEXT NOT NULL DEFAULT '',
  refund_amount INTEGER NOT NULL DEFAULT 0 CHECK (refund_amount >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner, id),
  FOREIGN KEY (owner, order_id) REFERENCES orders (owner, id)
);
--> statement-breakpoint
CREATE TABLE order_invoices (
  owner TEXT NOT NULL,
  order_id TEXT NOT NULL,
  environment TEXT NOT NULL CHECK (environment IN ('homologacao', 'producao')),
  reference TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('draft', 'sending', 'processing', 'authorized', 'rejected', 'cancelled', 'denied')),
  draft TEXT NOT NULL,
  issuer TEXT,
  number TEXT,
  access_key TEXT,
  xml_path TEXT,
  danfe_path TEXT,
  message TEXT,
  revision INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner, order_id, environment),
  FOREIGN KEY (owner, order_id) REFERENCES orders (owner, id)
);
--> statement-breakpoint
CREATE TABLE fiscal_events (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  order_id TEXT,
  sale_id TEXT,
  environment TEXT NOT NULL,
  event_type TEXT NOT NULL,
  status TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX fiscal_events_order ON fiscal_events (owner, order_id, created_at DESC);
--> statement-breakpoint
CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'whatsapp')),
  template TEXT NOT NULL,
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  body_preview TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'failed', 'skipped_sandbox')),
  attempts INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT UNIQUE,
  error_message TEXT NOT NULL DEFAULT '',
  reference_type TEXT NOT NULL DEFAULT '',
  reference_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  sent_at TEXT
);
--> statement-breakpoint
CREATE TABLE pricing_rules (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  tax_rate_bps INTEGER NOT NULL DEFAULT 600 CHECK (tax_rate_bps >= 0 AND tax_rate_bps <= 9999),
  payment_fee_bps INTEGER NOT NULL DEFAULT 499 CHECK (payment_fee_bps >= 0 AND payment_fee_bps <= 9999),
  ops_cost_bps INTEGER NOT NULL DEFAULT 500 CHECK (ops_cost_bps >= 0 AND ops_cost_bps <= 9999),
  target_margin_bps INTEGER NOT NULL DEFAULT 2500 CHECK (target_margin_bps >= 0 AND target_margin_bps <= 9000),
  min_margin_bps INTEGER NOT NULL DEFAULT 1500 CHECK (min_margin_bps >= 0 AND min_margin_bps <= 9000),
  auto_apply INTEGER NOT NULL DEFAULT 0 CHECK (auto_apply IN (0, 1)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner, id)
);
--> statement-breakpoint
INSERT OR IGNORE INTO orders (
  owner, id, number, idempotency_key, customer_id, customer_name, channel,
  order_status, payment_status, fiscal_status, shipping_status, return_status,
  subtotal, discount, freight, fees, total, payment_method, shipping_method,
  notes, internal_notes, ordered_day, created_at, updated_at
)
SELECT
  s.owner,
  s.id,
  s.number,
  NULL,
  NULL,
  s.customer,
  'admin',
  CASE s.status
    WHEN 'received' THEN 'pending_payment'
    WHEN 'paid' THEN 'confirmed'
    WHEN 'ordered' THEN 'preparing'
    WHEN 'shipped' THEN 'shipped'
    WHEN 'delivered' THEN 'delivered'
    WHEN 'cancelled' THEN 'cancelled'
    ELSE 'pending_payment'
  END,
  CASE s.status
    WHEN 'received' THEN 'pending'
    WHEN 'cancelled' THEN 'cancelled'
    ELSE 'paid'
  END,
  COALESCE((SELECT i.status FROM invoices i WHERE i.owner = s.owner AND i.sale_id = s.id ORDER BY i.updated_at DESC LIMIT 1), 'none'),
  CASE s.status
    WHEN 'shipped' THEN 'in_transit'
    WHEN 'delivered' THEN 'delivered'
    WHEN 'cancelled' THEN 'cancelled'
    ELSE 'pending'
  END,
  'none',
  s.unit_price * s.quantity,
  0,
  s.freight,
  s.fees,
  s.unit_price * s.quantity + s.freight,
  'manual',
  'manual',
  '',
  'Migrado do registro de venda legado',
  s.sold_day,
  s.created_at,
  s.created_at
FROM sales s;
--> statement-breakpoint
INSERT OR IGNORE INTO order_items (
  owner, id, order_id, product_id, sku, product_name, quantity,
  unit_price, unit_cost, discount, tax_amount, total,
  fulfillment_source, supplier_id, supplier_confirmed, created_at
)
SELECT
  s.owner,
  s.id || '-item-1',
  s.id,
  s.product_id,
  COALESCE((SELECT p.sku FROM products p WHERE p.owner = s.owner AND p.id = s.product_id), 'SKU'),
  COALESCE((SELECT p.name FROM products p WHERE p.owner = s.owner AND p.id = s.product_id), 'Produto'),
  s.quantity,
  s.unit_price,
  s.unit_cost,
  0,
  0,
  s.unit_price * s.quantity,
  'supplier',
  s.supplier_id,
  1,
  s.created_at
FROM sales s;
--> statement-breakpoint
INSERT OR IGNORE INTO shipments (
  owner, id, order_id, supplier_id, method, tracking_code, freight_cost, status, created_at, updated_at
)
SELECT
  s.owner,
  'ship-' || s.id,
  s.id,
  s.supplier_id,
  'manual',
  s.tracking,
  s.freight,
  CASE s.status
    WHEN 'shipped' THEN 'in_transit'
    WHEN 'delivered' THEN 'delivered'
    WHEN 'cancelled' THEN 'cancelled'
    ELSE 'pending'
  END,
  s.created_at,
  s.created_at
FROM sales s
WHERE s.tracking <> '' OR s.status IN ('shipped', 'delivered');
