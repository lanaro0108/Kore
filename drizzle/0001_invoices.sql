CREATE TABLE invoices (
  owner TEXT NOT NULL,
  sale_id TEXT NOT NULL,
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
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner, sale_id, environment),
  FOREIGN KEY (owner, sale_id) REFERENCES sales (owner, id)
);
