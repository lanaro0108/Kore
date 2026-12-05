ALTER TABLE products ADD COLUMN description_short TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN manufacturer TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN manufacturer_code TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN slug TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN image_key TEXT;
ALTER TABLE products ADD COLUMN image_type TEXT;
ALTER TABLE products ADD COLUMN own_stock INTEGER NOT NULL DEFAULT 0 CHECK (own_stock >= 0);
ALTER TABLE products ADD COLUMN store_enabled INTEGER NOT NULL DEFAULT 0 CHECK (store_enabled IN (0, 1));

CREATE UNIQUE INDEX products_owner_slug ON products (owner, slug) WHERE slug <> '';
CREATE INDEX products_public_category ON products (owner, store_enabled, status, category, name COLLATE NOCASE);

CREATE TABLE product_oems (
  owner TEXT NOT NULL,
  product_id TEXT NOT NULL,
  code TEXT NOT NULL COLLATE NOCASE,
  PRIMARY KEY (owner, product_id, code),
  FOREIGN KEY (owner, product_id) REFERENCES products (owner, id)
);
CREATE INDEX product_oems_by_code ON product_oems (owner, code COLLATE NOCASE);

CREATE TABLE motorcycles (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  make TEXT NOT NULL,
  model TEXT NOT NULL,
  version TEXT NOT NULL,
  PRIMARY KEY (owner, id),
  UNIQUE (owner, make, model, version)
);

CREATE TABLE product_fitments (
  owner TEXT NOT NULL,
  product_id TEXT NOT NULL,
  motorcycle_id TEXT NOT NULL,
  year_from INTEGER NOT NULL CHECK (year_from BETWEEN 1885 AND 2100),
  year_to INTEGER NOT NULL CHECK (year_to BETWEEN 1885 AND 2100),
  notes TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (owner, product_id, motorcycle_id, year_from, year_to),
  CHECK (year_from <= year_to),
  FOREIGN KEY (owner, product_id) REFERENCES products (owner, id),
  FOREIGN KEY (owner, motorcycle_id) REFERENCES motorcycles (owner, id)
);
CREATE INDEX product_fitments_motorcycle ON product_fitments (owner, motorcycle_id, year_from, year_to);

CREATE TABLE supplier_import_mappings (
  owner TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  code_column TEXT NOT NULL,
  price_column TEXT NOT NULL,
  stock_column TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner, supplier_id),
  FOREIGN KEY (owner, supplier_id) REFERENCES suppliers (owner, id)
);
