import { maxQuotesPerFile, supplierCode } from '../shared/quotes.mjs';
import { isDay, today } from './dates.mjs';
import { id, InputError, str } from './input.mjs';

const summary = `id, supplier_id AS supplierId, observed_day AS day, file_name AS fileName,
  complete, count, created_at AS importedAt`;

export function importQueries(db, owner, day) {
  return [
    db.prepare(`SELECT ${summary} FROM sheet_imports WHERE owner = ? ORDER BY observed_day DESC, created_at DESC LIMIT 30`).bind(owner),
    db.prepare(`SELECT ${summary} FROM sheet_imports WHERE owner = ? AND observed_day = ? ORDER BY created_at DESC`).bind(owner, day),
    db.prepare('SELECT supplier_id AS supplierId, product_id AS productId, code FROM supplier_codes WHERE owner = ?').bind(owner),
    db.prepare(`WITH checked_sources AS (
        SELECT DISTINCT supplier_id FROM sheet_imports WHERE owner = ? AND observed_day = ? AND complete = 1
      )
      SELECT o.product_id AS productId, o.supplier_id AS supplierId, p.amount AS previous, p.observed_day AS previousDay
      FROM offers o JOIN checked_sources checked ON checked.supplier_id = o.supplier_id
      JOIN prices p ON p.entry = (
        SELECT entry FROM prices WHERE owner = o.owner AND product_id = o.product_id AND supplier_id = o.supplier_id
        AND observed_day < ? ORDER BY observed_day DESC, entry DESC LIMIT 1
      )
      WHERE o.owner = ? AND NOT EXISTS (
        SELECT 1 FROM prices c WHERE c.owner = o.owner AND c.product_id = o.product_id AND c.supplier_id = o.supplier_id
        AND c.observed_day = ?
      )
      ORDER BY o.supplier_id, o.product_id`).bind(owner, day, day, owner, day),
    db.prepare(`SELECT supplier_id AS supplierId, code_column AS code, price_column AS amount,
      stock_column AS stock FROM supplier_import_mappings WHERE owner = ?`).bind(owner),
  ];
}

function batchedValues(db, before, columns, rows, after) {
  const limit = Math.floor(95 / columns);
  const placeholders = '(' + Array(columns).fill('?').join(',') + ')';
  const statements = [];
  for (let start = 0; start < rows.length; start += limit) {
    const chunk = rows.slice(start, start + limit);
    statements.push(db.prepare(before + chunk.map(() => placeholders).join(',') + after).bind(...chunk.flat()));
  }
  return statements;
}

async function hash(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

function integer(value, limit, label, index) {
  if (!Number.isInteger(value) || value < 0 || value > limit) throw new InputError('Confira ' + label + ' na cotação ' + (index + 1) + '.');
  return value;
}

export async function importQuotes(request, db, owner) {
  if (request.method !== 'POST' || request.headers.get('sec-fetch-site') === 'cross-site' ||
    request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw new InputError('Método indisponível para importação.', 405);
  }
  const raw = await request.text();
  if (raw.length > 220000) throw new InputError('A lista de cotações é grande demais.', 413);
  let body;
  try { body = JSON.parse(raw); } catch { throw new InputError('Dados da importação inválidos.'); }
  if (!body || !Array.isArray(body.rows) || body.rows.length < 1 || body.rows.length > maxQuotesPerFile) {
    throw new InputError('Importe entre 1 e ' + maxQuotesPerFile + ' cotações por arquivo.');
  }
  const supplierId = id(body.supplierId);
  let mapping = null;
  if (body.columns && typeof body.columns === 'object') {
    const { code, amount, stock = '' } = body.columns;
    const columnIndex = value => value === '' || (typeof value === 'string' && /^\d{1,2}$/.test(value) && Number(value) < 100);
    if (!columnIndex(code) || !columnIndex(amount) || !columnIndex(stock) || code === '' || amount === '' ||
      code === amount || (stock !== '' && (stock === code || stock === amount))) {
      throw new InputError('Confira o mapeamento das colunas.');
    }
    mapping = { code, amount, stock };
  }
  const day = body.day;
  if (!isDay(day) || day > today()) throw new InputError('Confira a data da cotação.');
  const fileName = str(body.fileName, 'o nome da planilha', 180, true);
  const complete = body.complete === true ? 1 : 0;
  const keys = new Set();
  const pieces = new Set();
  const rows = body.rows.map((row, index) => {
    if (!row || typeof row !== 'object') throw new InputError('Cotação inválida.');
    const code = str(supplierCode(str(row.code, 'o código da peça', 90, true)), 'o código da peça', 90, true);
    const piece = id(row.productId);
    if (keys.has(code)) throw new InputError('O código ' + code + ' se repete na planilha.');
    if (pieces.has(piece)) throw new InputError('Associe cada peça a uma única cotação neste arquivo.');
    keys.add(code);
    pieces.add(piece);
    return [code, piece, integer(row.amount, 999999999, 'o preço', index),
      row.stock == null ? null : integer(row.stock, 9999999, 'o estoque', index)];
  }).sort((left, right) => left[0] < right[0] ? -1 : 1);

  const [supplier, products, codes] = await db.batch([
    db.prepare('SELECT id FROM suppliers WHERE owner = ? AND id = ?').bind(owner, supplierId),
    db.prepare('SELECT id FROM products WHERE owner = ?').bind(owner),
    db.prepare('SELECT code, product_id AS productId FROM supplier_codes WHERE owner = ? AND supplier_id = ?').bind(owner, supplierId),
  ]);
  if (!supplier.results.length) throw new InputError('Fornecedor não encontrado.', 404);
  const validProducts = new Set(products.results.map(item => item.id));
  const savedCodes = new Map(codes.results.map(item => [item.code, item.productId]));
  for (const [code, piece] of rows) {
    if (!validProducts.has(piece)) throw new InputError('Confira a peça associada ao código ' + code + '.');
    if (savedCodes.has(code) && savedCodes.get(code) !== piece) {
      throw new InputError('O código ' + code + ' já está associado a outra peça.', 409);
    }
  }

  const digest = await hash([complete, rows]);
  const importId = 'imp-' + await hash([owner, supplierId, day, digest]);
  const now = new Date().toISOString();
  const [record] = await db.batch([
    db.prepare(`INSERT INTO sheet_imports (owner, id, supplier_id, observed_day, digest, file_name, complete, count, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (owner, id) DO NOTHING`).bind(owner, importId, supplierId, day, digest, fileName, complete, rows.length, now),
    ...batchedValues(db, 'INSERT INTO offers (owner, product_id, supplier_id) VALUES ', 3,
      rows.map(([, piece]) => [owner, piece, supplierId]), ' ON CONFLICT (owner, product_id, supplier_id) DO NOTHING'),
    ...batchedValues(db, 'INSERT INTO supplier_codes (owner, supplier_id, code, product_id) VALUES ', 4,
      rows.map(([code, piece]) => [owner, supplierId, code, piece]),
      ` ON CONFLICT (owner, supplier_id, code) DO UPDATE SET product_id =
        CASE WHEN supplier_codes.product_id = excluded.product_id THEN excluded.product_id ELSE NULL END`),
    ...batchedValues(db, 'INSERT INTO prices (owner, request_id, product_id, supplier_id, amount, stock, observed_day, created_at) VALUES ', 8,
      rows.map(([, piece, amount, stock], index) => [owner, importId + '-' + index, piece, supplierId, amount, stock, day, now]),
      ' ON CONFLICT (owner, request_id) DO NOTHING'),
    ...(mapping ? [db.prepare(`INSERT INTO supplier_import_mappings
      (owner, supplier_id, code_column, price_column, stock_column, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (owner, supplier_id) DO UPDATE SET code_column = excluded.code_column,
      price_column = excluded.price_column, stock_column = excluded.stock_column, updated_at = excluded.updated_at`)
      .bind(owner, supplierId, mapping.code, mapping.amount, mapping.stock, now)] : []),
  ]);
  return { id: importId, count: rows.length, day, replay: !record.meta.changes };
}
