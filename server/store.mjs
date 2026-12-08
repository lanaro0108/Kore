import { today } from './dates.mjs';
import { id, InputError } from './input.mjs';
import { getCustomerSession, handleStoreCustomerApi } from './customers.mjs';
import { downloadOrderInvoiceForCustomer } from './invoices.mjs';
import { expireStaleReservations } from './stock.mjs';

const publicHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const privateHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const maxPageSize = 24;
const maxGalleryImages = 5;
const imageKeyPattern = /^products\/[a-f0-9]{16}\/[0-9a-f-]{36}\.(?:jpg|png|webp)$/;
const imagePath = key => '/api/store/images/' + key;

function completeSheetMissing(offer = 'o', price = 'pr') {
  return `NOT EXISTS (SELECT 1 FROM sheet_imports si WHERE si.owner = ${offer}.owner
    AND si.supplier_id = ${offer}.supplier_id AND si.complete = 1 AND si.observed_day = ${price}.observed_day
    AND si.created_at >= ${price}.created_at AND NOT EXISTS (SELECT 1 FROM prices imported
      WHERE imported.owner = ${offer}.owner AND imported.product_id = ${offer}.product_id
      AND imported.supplier_id = ${offer}.supplier_id
      AND substr(imported.request_id, 1, length(si.id) + 1) = si.id || '-'))`;
}

function statement(db, sql, ...values) {
  return db.prepare(sql).bind(...values);
}

function storeOwner(env, demo = false) {
  const value = env.KORE_STORE_OWNER;
  if (typeof value !== 'string' || value.length > 500) return null;
  try {
    const owner = JSON.parse(value);
    if (Array.isArray(owner) && owner.length === 2 && typeof owner[0] === 'string' && owner[0].trim() &&
      owner[1] === (demo ? 'demo-motos' : 'live')) return value;
  } catch { /* Invalid configuration must fail closed. */ }
  return null;
}

export function safePhone(value) {
  const phone = String(value || '').replace(/\D/g, '');
  return phone.length >= 10 && phone.length <= 15 ? phone : '';
}

function searchPattern(value) {
  return '%' + value.replace(/[\\%_]/g, character => '\\' + character) + '%';
}

function publicProduct(row) {
  const availableOwn = Math.max(0, (row.ownStock || 0) - (row.reservedStock || 0));
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    sku: row.sku,
    category: row.category,
    manufacturer: row.manufacturer,
    manufacturerCode: row.manufacturerCode,
    descriptionShort: row.descriptionShort,
    description: row.description,
    salePrice: row.salePrice,
    imageUrl: row.imageKey ? imagePath(row.imageKey) : '',
    availability: availableOwn > 0 ? 'own' : row.supplierAvailable ? 'supplier' : 'confirm',
    availabilityDay: availableOwn > 0 ? '' : row.availabilityDay || '',
    hasOwnStock: availableOwn > 0,
    allowSupplierCheckout: Boolean(row.allowSupplierCheckout),
    soldCount: row.soldCount || 0,
  };
}

function productSelect() {
  return `SELECT p.id, p.name, p.sku, p.category, p.sale_price AS salePrice, p.description_short AS descriptionShort,
    p.description, p.manufacturer, p.manufacturer_code AS manufacturerCode, p.slug, COALESCE(p.image_key, (SELECT gallery.image_key FROM product_gallery_images gallery
      WHERE gallery.owner = p.owner AND gallery.product_id = p.id ORDER BY gallery.created_at, gallery.image_key LIMIT 1)) AS imageKey,
    p.own_stock AS ownStock, p.reserved_stock AS reservedStock, p.allow_supplier_checkout AS allowSupplierCheckout,
    COALESCE((SELECT SUM(oi.quantity) FROM order_items oi JOIN orders o ON o.owner = oi.owner AND o.id = oi.order_id
      WHERE oi.owner = p.owner AND oi.product_id = p.id AND o.payment_status = 'paid'), 0) AS soldCount,
    COALESCE((SELECT MAX(pr.observed_day) FROM offers o JOIN prices pr ON pr.entry = (
      SELECT latest.entry FROM prices latest WHERE latest.owner = o.owner AND latest.product_id = o.product_id
        AND latest.supplier_id = o.supplier_id ORDER BY latest.observed_day DESC, latest.entry DESC LIMIT 1)
      WHERE o.owner = p.owner AND o.product_id = p.id AND pr.stock > 0 AND pr.observed_day >= ?
      AND ${completeSheetMissing('o', 'pr')}), '') AS availabilityDay,
    EXISTS(SELECT 1 FROM offers o JOIN prices pr ON pr.entry = (
      SELECT latest.entry FROM prices latest WHERE latest.owner = o.owner AND latest.product_id = o.product_id
        AND latest.supplier_id = o.supplier_id ORDER BY latest.observed_day DESC, latest.entry DESC LIMIT 1)
      WHERE o.owner = p.owner AND o.product_id = p.id AND pr.stock > 0 AND pr.observed_day >= ?
      AND ${completeSheetMissing('o', 'pr')}) AS supplierAvailable
    FROM products p`;
}

function productParameters(freshDay) {
  return [freshDay, freshDay];
}

function filters(url, owner) {
  const clauses = ['p.owner = ?', "p.status = 'active'", 'p.store_enabled = 1'];
  const values = [owner];
  const q = (url.searchParams.get('q') || '').trim().slice(0, 100);
  const category = (url.searchParams.get('category') || '').trim().slice(0, 70);
  const brand = (url.searchParams.get('brand') || '').trim().slice(0, 100);
  const make = (url.searchParams.get('make') || '').trim().slice(0, 100);
  const model = (url.searchParams.get('model') || '').trim().slice(0, 100);
  const version = (url.searchParams.get('version') || '').trim().slice(0, 100);
  const yearText = url.searchParams.get('year') || '';
  const availability = url.searchParams.get('availability') || '';
  const minText = url.searchParams.get('minPrice') || '';
  const maxText = url.searchParams.get('maxPrice') || '';
  const minPrice = minText === '' ? null : Number(minText);
  const maxPrice = maxText === '' ? null : Number(maxText);
  if ((minPrice != null && (!Number.isSafeInteger(minPrice) || minPrice < 0 || minPrice > 999999999)) ||
    (maxPrice != null && (!Number.isSafeInteger(maxPrice) || maxPrice < 0 || maxPrice > 999999999)) ||
    (minPrice != null && maxPrice != null && minPrice > maxPrice)) throw new InputError('Confira a faixa de preço.');
  if (!['', 'own', 'supplier', 'confirm'].includes(availability)) throw new InputError('Confira o filtro de disponibilidade.');
  if (q) {
    const pattern = searchPattern(q);
    if (new TextEncoder().encode(pattern).byteLength > 50) throw new InputError('Use um termo de busca com até 48 bytes.');
    clauses.push(`(p.name LIKE ? ESCAPE '\\' COLLATE NOCASE OR p.sku LIKE ? ESCAPE '\\' COLLATE NOCASE
      OR p.manufacturer_code LIKE ? ESCAPE '\\' COLLATE NOCASE
      OR EXISTS (SELECT 1 FROM product_oems oem WHERE oem.owner = p.owner AND oem.product_id = p.id AND oem.code LIKE ? ESCAPE '\\' COLLATE NOCASE))`);
    values.push(pattern, pattern, pattern, pattern);
  }
  if (url.searchParams.get('featured') === '1') clauses.push('p.store_featured = 1');
  if (category) { clauses.push('p.category = ?'); values.push(category); }
  if (brand) { clauses.push('p.manufacturer = ?'); values.push(brand); }
  if (minPrice != null) { clauses.push('p.sale_price >= ?'); values.push(minPrice); }
  if (maxPrice != null) { clauses.push('p.sale_price <= ?'); values.push(maxPrice); }
  if (availability) {
    const supplierAvailable = `EXISTS (SELECT 1 FROM offers o JOIN prices pr ON pr.entry = (
      SELECT latest.entry FROM prices latest WHERE latest.owner = o.owner AND latest.product_id = o.product_id
        AND latest.supplier_id = o.supplier_id ORDER BY latest.observed_day DESC, latest.entry DESC LIMIT 1)
      WHERE o.owner = p.owner AND o.product_id = p.id AND pr.stock > 0 AND pr.observed_day >= ?
      AND ${completeSheetMissing('o', 'pr')})`;
    if (availability === 'own') clauses.push('(p.own_stock - p.reserved_stock) > 0');
    else if (availability === 'supplier') { clauses.push('(p.own_stock - p.reserved_stock) <= 0 AND ' + supplierAvailable); values.push(today()); }
    else { clauses.push('(p.own_stock - p.reserved_stock) <= 0 AND NOT ' + supplierAvailable); values.push(today()); }
  }
  const hasBikeFilter = make || model || version || yearText;
  if (hasBikeFilter) {
    const fitment = ['f.owner = p.owner', 'f.product_id = p.id', 'm.owner = f.owner', 'm.id = f.motorcycle_id'];
    if (make) { fitment.push('m.make = ?'); values.push(make); }
    if (model) { fitment.push('m.model = ?'); values.push(model); }
    if (version) { fitment.push('m.version = ?'); values.push(version); }
    if (yearText) {
      if (!/^\d{4}$/.test(yearText) || Number(yearText) < 1885 || Number(yearText) > 2100) {
        throw new InputError('Confira o ano da motocicleta.');
      }
      fitment.push('f.year_from <= ? AND f.year_to >= ?');
      values.push(Number(yearText), Number(yearText));
    }
    clauses.push('EXISTS (SELECT 1 FROM product_fitments f JOIN motorcycles m ON m.owner = f.owner AND m.id = f.motorcycle_id WHERE ' + fitment.join(' AND ') + ')');
  }
  return { where: clauses.join(' AND '), values };
}

function safePage(url) {
  const value = Number(url.searchParams.get('page') || 1);
  if (!Number.isSafeInteger(value) || value < 1 || value > 10000) throw new InputError('Confira a página do catálogo.');
  return value;
}

async function categories(db, owner) {
  const result = await statement(db, `SELECT DISTINCT category FROM products WHERE owner = ? AND status = 'active'
    AND store_enabled = 1 AND category <> '' ORDER BY category COLLATE NOCASE LIMIT 100`, owner).all();
  return result.results.map(row => row.category);
}

export async function storeMotorcycles(db, owner) {
  const result = await statement(db, `SELECT DISTINCT m.make, m.model, m.version, f.year_from AS yearFrom, f.year_to AS yearTo
    FROM motorcycles m JOIN product_fitments f ON f.owner = m.owner AND f.motorcycle_id = m.id
    JOIN products p ON p.owner = f.owner AND p.id = f.product_id
    WHERE p.owner = ? AND p.status = 'active' AND p.store_enabled = 1
    ORDER BY m.make COLLATE NOCASE, m.model COLLATE NOCASE, m.version COLLATE NOCASE, f.year_from`, owner).all();
  return result.results;
}

async function catalog(db, owner, url, env) {
  await expireStaleReservations(db, owner);
  const { where, values } = filters(url, owner);
  const page = safePage(url);
  const fresh = today();
  const start = (page - 1) * maxPageSize;
  const sortParam = url.searchParams.get('sort') || '';
  const order = sortParam === 'newest'
    ? 'p.created_at DESC, p.id DESC'
    : sortParam === 'price_asc'
      ? 'p.sale_price ASC, p.name COLLATE NOCASE'
      : sortParam === 'price_desc'
        ? 'p.sale_price DESC, p.name COLLATE NOCASE'
        : sortParam === 'bestsellers'
          ? 'soldCount DESC, p.store_featured DESC, p.name COLLATE NOCASE'
          : 'p.name COLLATE NOCASE, p.id';
  const [count, rows, cats, brands] = await db.batch([
    statement(db, `SELECT COUNT(*) AS total FROM products p WHERE ${where}`, ...values),
    statement(db, `${productSelect()} WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`,
      ...productParameters(fresh), ...values, maxPageSize, start),
    statement(db, `SELECT DISTINCT category FROM products WHERE owner = ? AND status = 'active'
      AND store_enabled = 1 AND category <> '' ORDER BY category COLLATE NOCASE LIMIT 100`, owner),
    statement(db, `SELECT DISTINCT manufacturer FROM products WHERE owner = ? AND status = 'active'
      AND store_enabled = 1 AND manufacturer <> '' ORDER BY manufacturer COLLATE NOCASE LIMIT 100`, owner),
  ]);
  const total = count.results[0]?.total || 0;
  const productIds = rows.results.map(row => row.id);
  let oems = [];
  if (productIds.length) {
    const placeholders = productIds.map(() => '?').join(',');
    oems = (await statement(db, `SELECT product_id AS productId, code FROM product_oems
      WHERE owner = ? AND product_id IN (${placeholders}) ORDER BY code COLLATE NOCASE`, owner, ...productIds).all()).results;
  }
  const codes = new Map();
  for (const item of oems) codes.set(item.productId, [...(codes.get(item.productId) || []), item.code]);
  return {
    items: rows.results.map(row => ({ ...publicProduct(row), oemCodes: codes.get(row.id) || [] })),
    page, pageSize: maxPageSize, total, totalPages: Math.max(1, Math.ceil(total / maxPageSize)),
    categories: cats.results.map(row => row.category),
    brands: brands.results.map(row => row.manufacturer),
    whatsappPhone: safePhone(env.KORE_WHATSAPP_PHONE),
  };
}

async function productDetails(db, owner, slug, env) {
  const fresh = today();
  const row = await statement(db, `${productSelect()} WHERE p.owner = ? AND p.status = 'active'
    AND p.store_enabled = 1 AND p.slug = ? LIMIT 1`, fresh, fresh, owner, slug).first();
  if (!row) return null;
  const [oems, fitments, related, gallery] = await db.batch([
    statement(db, 'SELECT code FROM product_oems WHERE owner = ? AND product_id = ? ORDER BY code COLLATE NOCASE', owner, row.id),
    statement(db, `SELECT m.make, m.model, m.version, f.year_from AS yearFrom, f.year_to AS yearTo, f.notes
      FROM product_fitments f JOIN motorcycles m ON m.owner = f.owner AND m.id = f.motorcycle_id
      WHERE f.owner = ? AND f.product_id = ? ORDER BY m.make COLLATE NOCASE, m.model COLLATE NOCASE, f.year_from`, owner, row.id),
    statement(db, `${productSelect()} WHERE p.owner = ? AND p.status = 'active' AND p.store_enabled = 1
      AND p.category = ? AND p.id <> ? ORDER BY p.name COLLATE NOCASE LIMIT 4`, fresh, fresh, owner, row.category, row.id),
    statement(db, `SELECT image_key AS imageKey FROM product_gallery_images
      WHERE owner = ? AND product_id = ? ORDER BY created_at, image_key`, owner, row.id),
  ]);
  return {
    ...publicProduct(row),
    imageUrls: [...new Set([row.imageKey, ...gallery.results.map(image => image.imageKey)].filter(Boolean))].map(imagePath),
    oemCodes: oems.results.map(item => item.code),
    fitments: fitments.results,
    categories: await categories(db, owner),
    related: related.results.map(publicProduct),
    whatsappPhone: safePhone(env.KORE_WHATSAPP_PHONE),
  };
}

export async function handleStoreApi(request, env, { demo = false } = {}) {
  const db = env.DB;
  const owner = storeOwner(env, demo);
  if (!db || !owner) return Response.json({ error: 'A loja ainda não está configurada.' }, { status: 503, headers: privateHeaders });
  const url = new URL(request.url);
  try {
    const invMatch = url.pathname.match(/^\/api\/store\/account\/invoices\/([^/]+)$/);
    if (invMatch && request.method === 'GET') {
      const session = await getCustomerSession(request, db, env, owner);
      if (!session) throw new InputError('Entre na sua conta para baixar documentos fiscais.', 401);
      const file = url.searchParams.get('file') || 'danfe';
      return await downloadOrderInvoiceForCustomer(db, env, owner, decodeURIComponent(invMatch[1]), session.customerId, file);
    }
    if (
      url.pathname.startsWith('/api/store/auth/') ||
      url.pathname === '/api/store/cart' ||
      url.pathname === '/api/store/payment-methods' ||
      url.pathname.startsWith('/api/store/shipping/') ||
      url.pathname === '/api/store/checkout' ||
      url.pathname.startsWith('/api/store/account/')
    ) {
      return await handleStoreCustomerApi(request, env, owner, { demo });
    }
    if (request.method !== 'GET') return Response.json({ error: 'Método indisponível.' }, { status: 405, headers: publicHeaders });
    if (url.pathname === '/api/store/catalog') return Response.json(await catalog(db, owner, url, env), { headers: publicHeaders });
    if (url.pathname === '/api/store/motorcycles') {
      const [items, cats] = await Promise.all([storeMotorcycles(db, owner), categories(db, owner)]);
      return Response.json({ items, categories: cats }, { headers: publicHeaders });
    }
    const imagePrefix = '/api/store/images/';
    if (url.pathname.startsWith(imagePrefix)) return await serveStoreImage(env, owner, url.pathname.slice(imagePrefix.length));
    const prefix = '/api/store/products/';
    if (url.pathname.startsWith(prefix)) {
      let slug;
      try { slug = decodeURIComponent(url.pathname.slice(prefix.length)); } catch { return Response.json({ error: 'Produto não encontrado.' }, { status: 404, headers: publicHeaders }); }
      const product = await productDetails(db, owner, slug, env);
      return product ? Response.json(product, { headers: publicHeaders }) : Response.json({ error: 'Produto não encontrado.' }, { status: 404, headers: publicHeaders });
    }
    return Response.json({ error: 'Página não encontrada.' }, { status: 404, headers: publicHeaders });
  } catch (error) {
    if (error instanceof InputError) return Response.json({ error: error.message }, { status: error.status, headers: publicHeaders });
    console.error('KORE store API', error.name, error.code || 'storage_error');
    return Response.json({ error: 'Não foi possível carregar o catálogo.' }, { status: 500, headers: privateHeaders });
  }
}

async function serveStoreImage(env, owner, key) {
  if (!imageKeyPattern.test(key)) return new Response(null, { status: 404, headers: publicHeaders });
  const row = await statement(env.DB, `SELECT image_type AS imageType FROM products WHERE owner = ? AND image_key = ?
    AND status = 'active' AND store_enabled = 1
    UNION ALL
    SELECT gallery.image_type AS imageType FROM product_gallery_images gallery JOIN products p
      ON p.owner = gallery.owner AND p.id = gallery.product_id
      WHERE gallery.owner = ? AND gallery.image_key = ? AND p.status = 'active' AND p.store_enabled = 1
    LIMIT 1`, owner, key, owner, key).first();
  return imageResponse(env.PRODUCT_IMAGES, row?.imageType, key, publicHeaders);
}

async function imageResponse(bucket, type, key, headers) {
  if (!type || !bucket) return new Response(null, { status: 404, headers });
  const object = await bucket.get(key);
  if (!object?.body) return new Response(null, { status: 404, headers });
  return new Response(object.body, { headers: {
    ...headers, 'Content-Type': type, 'Content-Disposition': 'inline', 'Cross-Origin-Resource-Policy': 'same-site',
  } });
}

async function deleteImageObject(bucket, key) {
  if (!key) return;
  try { await bucket.delete(key); }
  catch (error) { console.error('KORE image cleanup', error.name); }
}

function detectedImage(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return ['image/jpeg', 'jpg'];
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return ['image/png', 'png'];
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return ['image/webp', 'webp'];
  return null;
}

export async function handleAdminImage(request, env, owner) {
  const db = env.DB;
  const bucket = env.PRODUCT_IMAGES;
  const url = new URL(request.url);
  try {
    const productId = id(url.searchParams.get('product'));
    if (!db || !bucket) return Response.json({ error: 'Armazenamento de imagens não configurado.' }, { status: 503, headers: privateHeaders });
    const galleryKey = url.searchParams.get('image');
    if (galleryKey !== null && !imageKeyPattern.test(galleryKey)) throw new InputError('Imagem inválida.');
    const product = await statement(db, 'SELECT image_key AS imageKey, image_type AS imageType FROM products WHERE owner = ? AND id = ?', owner, productId).first();
    if (!product) return Response.json({ error: 'Produto não encontrado.' }, { status: 404, headers: privateHeaders });
    if (request.method === 'GET') {
      const image = galleryKey === null ? product : await statement(db, `SELECT image_key AS imageKey, image_type AS imageType
        FROM product_gallery_images WHERE owner = ? AND product_id = ? AND image_key = ?`, owner, productId, galleryKey).first();
      return await imageResponse(bucket, image?.imageType, image?.imageKey, privateHeaders);
    }
    const origin = request.headers.get('origin');
    if (request.headers.get('sec-fetch-site') === 'cross-site' || (origin && origin !== url.origin)) {
      throw new InputError('Requisição inválida.', 415);
    }
    if (request.method === 'DELETE') {
      const removed = galleryKey === null
        ? await statement(db, 'UPDATE products SET image_key = NULL, image_type = NULL WHERE owner = ? AND id = ? AND image_key IS ?',
          owner, productId, product.imageKey).run()
        : await statement(db, 'DELETE FROM product_gallery_images WHERE owner = ? AND product_id = ? AND image_key = ?',
          owner, productId, galleryKey).run();
      if (removed.meta.changes) await deleteImageObject(bucket, galleryKey || product.imageKey);
      else if (!galleryKey) throw new InputError('A imagem foi alterada. Atualize o produto e tente novamente.', 409);
      return Response.json({ ok: true }, { headers: privateHeaders });
    }
    if (request.method !== 'POST' || galleryKey !== null) {
      return Response.json({ error: 'Método indisponível.' }, { status: 405, headers: privateHeaders });
    }
    const gallery = url.searchParams.get('slot') === 'gallery';
    const declared = Number(request.headers.get('content-length'));
    if (!Number.isSafeInteger(declared) || declared < 1 || declared > 3 * 1024 * 1024) {
      throw new InputError('A imagem deve ter até 3 MB.', 413);
    }
    const buffer = new Uint8Array(await request.arrayBuffer());
    if (!buffer.length || buffer.length > 3 * 1024 * 1024) throw new InputError('A imagem deve ter até 3 MB.', 413);
    const image = detectedImage(buffer);
    if (!image || request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== image[0]) {
      throw new InputError('Use uma imagem JPEG, PNG ou WebP válida.');
    }
    const ownerHash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(owner))))
      .slice(0, 8).map(value => value.toString(16).padStart(2, '0')).join('');
    const key = 'products/' + ownerHash + '/' + crypto.randomUUID() + '.' + image[1];
    await bucket.put(key, buffer, { httpMetadata: { contentType: image[0] } });
    let saved;
    try {
      saved = gallery
        ? await statement(db, `INSERT INTO product_gallery_images (owner, product_id, image_key, image_type, created_at)
          SELECT ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM product_gallery_images WHERE owner = ? AND product_id = ?) < ?`,
          owner, productId, key, image[0], new Date().toISOString(), owner, productId, maxGalleryImages).run()
        : await statement(db, 'UPDATE products SET image_key = ?, image_type = ? WHERE owner = ? AND id = ? AND image_key IS ?',
          key, image[0], owner, productId, product.imageKey).run();
    } catch (error) {
      await deleteImageObject(bucket, key);
      throw error;
    }
    if (!saved.meta.changes) {
      await deleteImageObject(bucket, key);
      throw new InputError(gallery ? 'A galeria aceita até cinco fotos adicionais.' :
        'A imagem foi alterada. Atualize o produto e tente novamente.', 409);
    }
    if (!gallery) await deleteImageObject(bucket, product.imageKey);
    return Response.json({ ok: true, imageKey: key }, { headers: privateHeaders });
  } catch (error) {
    if (error instanceof InputError) return Response.json({ error: error.message }, { status: error.status, headers: privateHeaders });
    console.error('KORE image upload', error.name, error.code || 'storage_error');
    return Response.json({ error: 'Não foi possível salvar a imagem.' }, { status: 500, headers: privateHeaders });
  }
}

export async function sitemapXml(env, origin, method) {
  if (!env.DB || !storeOwner(env)) return new Response('Loja não configurada.', { status: 503, headers: privateHeaders });
  const owner = storeOwner(env);
  const rows = await statement(env.DB, `SELECT slug FROM products WHERE owner = ? AND status = 'active'
    AND store_enabled = 1 AND slug <> '' ORDER BY slug LIMIT 5000`, owner).all();
  const urls = [origin, ...rows.results.map(row => origin.replace(/\/$/, '') + '/produto/' + encodeURIComponent(row.slug))];
  const body = '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    urls.map(value => '<url><loc>' + value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') + '</loc></url>').join('') + '</urlset>';
  return new Response(method === 'HEAD' ? null : body, { headers: { ...publicHeaders, 'Content-Type': 'application/xml; charset=utf-8' } });
}

export function escapeHtml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function configuredOrigin(env) {
  try {
    const url = new URL(env.KORE_STORE_ORIGIN);
    if (url.protocol === 'https:' && url.href === url.origin + '/') return url.origin;
  } catch { /* A canonical domain is optional in development. */ }
  return '';
}

export function storeOrigin(env, url) {
  return configuredOrigin(env) || url.origin;
}

export function storeIndexable(env) {
  return env.KORE_STORE_INDEX === '1' && Boolean(configuredOrigin(env));
}
