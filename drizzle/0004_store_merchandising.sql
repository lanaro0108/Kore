CREATE TABLE product_gallery_images (
  owner TEXT NOT NULL,
  product_id TEXT NOT NULL,
  image_key TEXT NOT NULL,
  image_type TEXT NOT NULL CHECK (image_type IN ('image/jpeg', 'image/png', 'image/webp')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (owner, image_key),
  FOREIGN KEY (owner, product_id) REFERENCES products (owner, id)
);
CREATE INDEX product_gallery_by_product ON product_gallery_images (owner, product_id, created_at, image_key);

ALTER TABLE products ADD COLUMN store_featured INTEGER NOT NULL DEFAULT 0 CHECK (store_featured IN (0, 1));
CREATE INDEX products_public_featured ON products (owner, store_enabled, status, store_featured, created_at DESC);
