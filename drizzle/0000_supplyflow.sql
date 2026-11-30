CREATE TABLE workspaces (
  owner TEXT PRIMARY KEY,
  initialized_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE suppliers (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  document TEXT NOT NULL DEFAULT '',
  contact TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  lead_days INTEGER,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (owner, id)
);
--> statement-breakpoint
CREATE TABLE products (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  sku TEXT NOT NULL COLLATE NOCASE,
  category TEXT NOT NULL DEFAULT '',
  sale_price INTEGER NOT NULL CHECK (sale_price >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (owner, id),
  UNIQUE (owner, sku)
);
--> statement-breakpoint
CREATE TABLE offers (
  owner TEXT NOT NULL,
  product_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  PRIMARY KEY (owner, product_id, supplier_id),
  FOREIGN KEY (owner, product_id) REFERENCES products (owner, id),
  FOREIGN KEY (owner, supplier_id) REFERENCES suppliers (owner, id)
);
--> statement-breakpoint
CREATE TABLE prices (
  entry INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  request_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  stock INTEGER CHECK (stock >= 0),
  observed_day TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (owner, request_id),
  FOREIGN KEY (owner, product_id, supplier_id) REFERENCES offers (owner, product_id, supplier_id)
);
--> statement-breakpoint
CREATE INDEX prices_offer_day ON prices (owner, product_id, supplier_id, observed_day DESC, entry DESC);
--> statement-breakpoint
CREATE INDEX prices_day ON prices (owner, observed_day DESC);
--> statement-breakpoint
CREATE TABLE sales (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  number TEXT NOT NULL,
  customer TEXT NOT NULL,
  product_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  unit_cost INTEGER NOT NULL CHECK (unit_cost >= 0),
  freight INTEGER NOT NULL CHECK (freight >= 0),
  fees INTEGER NOT NULL CHECK (fees >= 0),
  status TEXT NOT NULL CHECK (status IN ('received', 'paid', 'ordered', 'shipped', 'delivered', 'cancelled')),
  tracking TEXT NOT NULL DEFAULT '',
  sold_day TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (owner, id),
  UNIQUE (owner, number),
  FOREIGN KEY (owner, product_id, supplier_id) REFERENCES offers (owner, product_id, supplier_id)
);
--> statement-breakpoint
CREATE INDEX sales_day ON sales (owner, sold_day DESC);
