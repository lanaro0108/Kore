CREATE TABLE sheet_imports (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  observed_day TEXT NOT NULL,
  digest TEXT NOT NULL,
  file_name TEXT NOT NULL,
  complete INTEGER NOT NULL CHECK (complete IN (0, 1)),
  count INTEGER NOT NULL CHECK (count > 0),
  created_at TEXT NOT NULL,
  PRIMARY KEY (owner, id),
  UNIQUE (owner, supplier_id, observed_day, digest),
  FOREIGN KEY (owner, supplier_id) REFERENCES suppliers (owner, id)
);
--> statement-breakpoint
CREATE INDEX sheet_imports_by_day ON sheet_imports (owner, observed_day DESC, supplier_id);
--> statement-breakpoint
CREATE TABLE supplier_codes (
  owner TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  code TEXT NOT NULL,
  product_id TEXT NOT NULL,
  PRIMARY KEY (owner, supplier_id, code),
  FOREIGN KEY (owner, product_id, supplier_id) REFERENCES offers (owner, product_id, supplier_id)
);
