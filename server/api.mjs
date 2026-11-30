import { isDay, shiftDay, today } from './dates.mjs';
import { ensureDemo } from './demo.mjs';
import { id, InputError, str } from './input.mjs';
import { importQueries, importQuotes } from './imports.mjs';
import { fiscalInfo, handleInvoice, invoiceSummaries } from './invoices.mjs';

const supplierStatuses = new Set(['active', 'inactive']);
const saleStatuses = new Set(['received', 'paid', 'ordered', 'shipped', 'delivered', 'cancelled']);
const noStore = { 'Cache-Control': 'private, no-store' };

function integer(value, label, { min = 0, max = 999999999, optional = false } = {}) {
  if (value == null && optional) return null;
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new InputError('Confira o valor de ' + label + '.');
  }
  return value;
}

function checkedStatus(value, allowed) {
  if (!allowed.has(value)) throw new InputError('Situação inválida.');
  return value;
}

function pastDay(value, label) {
  if (!isDay(value) || value > today()) throw new InputError('Confira a data de ' + label + '.');
  return value;
}

function reportRange(search) {
  const end = pastDay(search.get('to') || today(), 'fim');
  const start = pastDay(search.get('from') || shiftDay(end, -6), 'início');
  if (start > end || start < shiftDay(end, -365)) throw new InputError('Selecione um período de até 366 dias.');
  return { start, end };
}

function query(db, sql, ...args) {
  return db.prepare(sql).bind(...args);
}

async function snapshot(db, owner, range) {
  const results = await db.batch([
    query(db, `SELECT id, name, document, contact, email, phone, website, lead_days AS leadDays, status
      FROM suppliers WHERE owner = ? ORDER BY name COLLATE NOCASE`, owner),
    query(db, `SELECT id, name, sku, category, sale_price AS salePrice, status
      FROM products WHERE owner = ? ORDER BY name COLLATE NOCASE`, owner),
    query(db, `SELECT o.product_id AS productId, o.supplier_id AS supplierId, p.amount, p.stock,
      p.observed_day AS day, p.created_at AS recordedAt
      FROM offers o
      LEFT JOIN prices p ON p.entry = (
        SELECT entry FROM prices WHERE owner = o.owner AND product_id = o.product_id AND supplier_id = o.supplier_id
        ORDER BY observed_day DESC, entry DESC LIMIT 1
      )
      WHERE o.owner = ? ORDER BY o.product_id, p.amount, o.supplier_id`, owner),
    query(db, `WITH ranked AS (
        SELECT *, ROW_NUMBER() OVER (
          PARTITION BY product_id, supplier_id, observed_day ORDER BY entry DESC
        ) AS sequence
        FROM prices WHERE owner = ? AND observed_day BETWEEN ? AND ?
      ), compared AS (
        SELECT r.*, COALESCE(
          (SELECT p.entry FROM prices p WHERE p.owner = r.owner AND p.product_id = r.product_id
            AND p.supplier_id = r.supplier_id AND p.observed_day < r.observed_day
            ORDER BY p.observed_day DESC, p.entry DESC LIMIT 1),
          (SELECT p.entry FROM prices p WHERE p.owner = r.owner AND p.product_id = r.product_id
            AND p.supplier_id = r.supplier_id AND p.observed_day = r.observed_day AND p.entry < r.entry
            ORDER BY p.entry ASC LIMIT 1)
        ) AS prior
        FROM ranked r WHERE r.sequence = 1
      )
      SELECT r.entry, r.product_id AS productId, r.supplier_id AS supplierId, r.observed_day AS day,
        r.created_at AS recordedAt, r.amount, r.stock, p.amount AS previous, p.observed_day AS previousDay
      FROM compared r LEFT JOIN prices p ON p.entry = r.prior
      ORDER BY r.observed_day DESC, r.entry DESC`, owner, range.start, range.end),
    query(db, `SELECT id, number, customer, product_id AS productId, supplier_id AS supplierId, quantity,
      unit_price AS unitPrice, unit_cost AS unitCost, freight, fees, status, tracking, sold_day AS day
      FROM sales WHERE owner = ? ORDER BY sold_day DESC, created_at DESC, number DESC`, owner),
    invoiceSummaries(db, owner),
    ...importQueries(db, owner, range.end),
  ]);
  const [suppliers, products, offers, changes, sales, invoices, imports, dayImports, supplierCodes, missingQuotes] =
    results.map(result => result.results);
  return { suppliers, products, offers, changes, sales, invoices, imports, dayImports, supplierCodes, missingQuotes, range };
}

async function priceHistory(db, owner, url) {
  const rows = await query(db, `SELECT entry, amount, stock, observed_day AS day, created_at AS recordedAt
    FROM prices WHERE owner = ? AND product_id = ? AND supplier_id = ?
    ORDER BY observed_day DESC, entry DESC`, owner, id(url.searchParams.get('product')), id(url.searchParams.get('supplier'))).all();
  return { entries: rows.results };
}

async function supplierMutation(db, owner, form, requestId, edit, now) {
  const details = [
    str(form.name, 'o nome do fornecedor', 120, true),
    str(form.document, 'CNPJ', 25),
    str(form.contact, 'Contato', 100),
    str(form.email, 'E-mail', 160),
    str(form.phone, 'Telefone', 40),
    str(form.website, 'Site', 250),
    integer(form.leadDays, 'prazo de entrega', { max: 365, optional: true }),
    checkedStatus(form.status, supplierStatuses),
  ];
  if (details[3] && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(details[3])) throw new InputError('Confira o e-mail informado.');
  if (edit) {
    const result = await query(db, `UPDATE suppliers SET name = ?, document = ?, contact = ?, email = ?,
      phone = ?, website = ?, lead_days = ?, status = ? WHERE owner = ? AND id = ?`, ...details, owner, id(form.id)).run();
    if (!result.meta.changes) throw new InputError('Fornecedor não encontrado.', 404);
  } else {
    await query(db, `INSERT INTO suppliers (owner, id, name, document, contact, email, phone,
      website, lead_days, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (owner, id) DO NOTHING`, owner, requestId, ...details, now).run();
  }
}

function priceStatements(db, owner, product, supplier, requestId, form, now) {
  const cost = integer(form.amount, 'preço de compra');
  const stock = integer(form.stock, 'estoque', { max: 9999999, optional: true });
  const day = pastDay(form.day, 'consulta');
  return [
    query(db, `INSERT INTO offers (owner, product_id, supplier_id) VALUES (?, ?, ?)
      ON CONFLICT (owner, product_id, supplier_id) DO NOTHING`, owner, product, supplier),
    query(db, `INSERT INTO prices (owner, request_id, product_id, supplier_id, amount, stock, observed_day, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (owner, request_id) DO NOTHING`,
      owner, requestId, product, supplier, cost, stock, day, now),
  ];
}

async function productMutation(db, owner, form, requestId, edit, now) {
  const details = [
    str(form.name, 'o nome do produto', 120, true),
    str(form.sku, 'o SKU', 55, true),
    str(form.category, 'Categoria', 70),
    integer(form.salePrice, 'preço de venda'),
    checkedStatus(form.status, supplierStatuses),
  ];
  if (edit) {
    const result = await query(db, `UPDATE products SET name = ?, sku = ?, category = ?, sale_price = ?, status = ?
      WHERE owner = ? AND id = ?`, ...details, owner, id(form.id)).run();
    if (!result.meta.changes) throw new InputError('Produto não encontrado.', 404);
  } else {
    const statements = [
      query(db, `INSERT INTO products (owner, id, name, sku, category, sale_price, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (owner, id) DO NOTHING`,
        owner, requestId, ...details, now),
    ];
    if (form.supplierId) statements.push(...priceStatements(db, owner, requestId, id(form.supplierId), requestId, form, now));
    await db.batch(statements);
  }
}

async function newSale(db, owner, form, requestId, now) {
  const product = id(form.productId);
  const supplier = id(form.supplierId);
  const offer = await query(db, `SELECT 1 FROM offers WHERE owner = ? AND product_id = ? AND supplier_id = ?`,
    owner, product, supplier).first();
  if (!offer) throw new InputError('Cadastre um preço desse fornecedor para o produto.');
  const number = str(form.number, 'Número do pedido', 60) || 'KR-' + requestId.replaceAll('-', '').slice(0, 10).toUpperCase();
  await query(db, `INSERT INTO sales (owner, id, number, customer, product_id, supplier_id, quantity, unit_price,
    unit_cost, freight, fees, status, tracking, sold_day, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (owner, id) DO NOTHING`, owner, requestId, number, str(form.customer, 'o nome do cliente', 120, true),
    product, supplier, integer(form.quantity, 'quantidade', { min: 1, max: 10000 }),
    integer(form.unitPrice, 'preço unitário'), integer(form.unitCost, 'custo unitário'),
    integer(form.freight, 'frete'), integer(form.fees, 'taxas'),
    checkedStatus(form.status, saleStatuses), str(form.tracking, 'Código de rastreio', 100),
    pastDay(form.day, 'venda'), now).run();
}

async function mutate(db, owner, body) {
  if (!body || typeof body !== 'object' || !body.data || typeof body.data !== 'object') {
    throw new InputError('Dados do formulário inválidos.');
  }
  const requestId = id(body.requestId);
  const form = body.data;
  const now = new Date().toISOString();

  switch (body.action) {
    case 'supplier.create':
    case 'supplier.update':
      return supplierMutation(db, owner, form, requestId, body.action === 'supplier.update', now);
    case 'product.create':
    case 'product.update':
      return productMutation(db, owner, form, requestId, body.action === 'product.update', now);
    case 'price.record':
      return db.batch(priceStatements(db, owner, id(form.productId), id(form.supplierId), requestId, form, now));
    case 'sale.create':
      return newSale(db, owner, form, requestId, now);
    case 'sale.update': {
      const result = await query(db, 'UPDATE sales SET status = ?, tracking = ? WHERE owner = ? AND id = ?',
        checkedStatus(form.status, saleStatuses), str(form.tracking, 'Código de rastreio', 100), owner, id(form.id)).run();
      if (!result.meta.changes) throw new InputError('Pedido não encontrado.', 404);
      return;
    }
    default:
      throw new InputError('Operação inválida.');
  }
}

export async function handleApi(request, env) {
  const db = env.DB;
  const identity = request.headers.get('oai-authenticated-user-id');
  if (!identity) return Response.json({ error: 'Entre com sua conta para abrir o painel.' }, { status: 401, headers: noStore });
  if (!db) return Response.json({ error: 'O banco está indisponível. Tente novamente.' }, { status: 503, headers: noStore });

  const url = new URL(request.url);
  try {
    const mode = url.searchParams.get('mode') || 'live';
    const keys = { live: 'live', demo: 'demo-motos', 'demo-legacy': 'demo' };
    if (!Object.hasOwn(keys, mode)) throw new InputError('Ambiente inválido.');
    const owner = JSON.stringify([identity, keys[mode]]);
    if (mode === 'demo') await ensureDemo(db, owner);
    if (url.pathname === '/api/invoices') return await handleInvoice(request, env, owner, mode);
    if (url.pathname === '/api/imports') return Response.json(await importQuotes(request, db, owner), { headers: noStore });
    if (request.method === 'GET') {
      if (url.pathname === '/api/history') return Response.json(await priceHistory(db, owner, url), { headers: noStore });
      const range = reportRange(url.searchParams);
      const [data, legacy] = await Promise.all([
        snapshot(db, owner, range),
        query(db, 'SELECT 1 FROM workspaces WHERE owner = ?', JSON.stringify([identity, 'demo'])).first(),
      ]);
      return Response.json({ ...data, legacyDemo: Boolean(legacy), fiscal: fiscalInfo(env, mode) }, { headers: noStore });
    }
    if (request.method === 'POST' && url.pathname === '/api/workspace') {
      if (request.headers.get('sec-fetch-site') === 'cross-site' ||
        !request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
        throw new InputError('Requisição inválida.', 415);
      }
      const raw = await request.text();
      if (raw.length > 16384) throw new InputError('O formulário excedeu o tamanho permitido.', 413);
      let body;
      try { body = JSON.parse(raw); } catch { throw new InputError('Dados do formulário inválidos.'); }
      await mutate(db, owner, body);
      return Response.json({ ok: true }, { headers: noStore });
    }
    throw new InputError('Método indisponível.', 405);
  } catch (error) {
    let safeError = error instanceof InputError ? error : null;
    if (String(error.message).includes('UNIQUE constraint failed: products.owner, products.sku')) {
      safeError = new InputError('Já existe um produto com esse SKU.', 409);
    }
    if (String(error.message).includes('UNIQUE constraint failed: sales.owner, sales.number')) {
      safeError = new InputError('Já existe um pedido com esse número.', 409);
    }
    if (String(error.message).includes('FOREIGN KEY constraint failed')) {
      safeError = new InputError('Confira o produto e o fornecedor selecionados.', 409);
    }
    if (String(error.message).includes('NOT NULL constraint failed: supplier_codes.product_id')) {
      safeError = new InputError('Uma associação da planilha mudou. Atualize a lista de peças e tente novamente.', 409);
    }
    if (!safeError) console.error('SupplyFlow API', error.name, error.code || 'storage_error');
    return Response.json({ error: safeError?.message ?? 'Não foi possível concluir. Tente novamente.' },
      { status: safeError?.status ?? 500, headers: noStore });
  }
}
