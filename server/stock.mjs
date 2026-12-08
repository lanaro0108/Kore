import { InputError, id, str } from './input.mjs';
import { recordAudit } from './workspace.mjs';

export async function expireStaleReservations(db, owner, nowIso = new Date().toISOString()) {
  const stale = await db.prepare(
    `SELECT id, order_id AS orderId, product_id AS productId, quantity
     FROM stock_reservations
     WHERE owner = ? AND status = 'active' AND expires_at <= ?
     ORDER BY expires_at ASC LIMIT 50`,
  ).bind(owner, nowIso).all();

  if (!stale.results.length) return 0;

  let expiredCount = 0;
  for (const resv of stale.results) {
    const lock = await db.prepare(
      `UPDATE stock_reservations SET status = 'expired', updated_at = ?
       WHERE owner = ? AND id = ? AND status = 'active'`,
    ).bind(nowIso, owner, resv.id).run();
    if (!lock.meta.changes) continue;
    expiredCount++;
    const prod = await db.prepare('SELECT own_stock AS ownStock, reserved_stock AS reservedStock FROM products WHERE owner = ? AND id = ?')
      .bind(owner, resv.productId).first();
    const prevReserved = prod?.reservedStock || 0;
    const nextReserved = Math.max(0, prevReserved - resv.quantity);
    await db.batch([
      db.prepare(
        `UPDATE products SET reserved_stock = MAX(0, reserved_stock - ?) WHERE owner = ? AND id = ?`,
      ).bind(resv.quantity, owner, resv.productId),
      db.prepare(
        `INSERT INTO stock_movements (id, owner, product_id, movement_type, quantity, previous_stock, new_stock, reason, reference_type, reference_id, actor_id, created_at)
         VALUES (?, ?, ?, 'release', ?, ?, ?, 'Reserva expirada automaticamente', 'order', ?, 'system', ?)`,
      ).bind('mov-' + crypto.randomUUID(), owner, resv.productId, resv.quantity, prevReserved, nextReserved, resv.orderId, nowIso),
    ]);
  }
  return expiredCount;
}

export async function reserveOwnStockForOrder(db, owner, orderId, ownItems, expiresAt) {
  if (!ownItems.length) return [];
  const now = new Date().toISOString();
  await expireStaleReservations(db, owner, now);

  const reservedRecords = [];
  for (const item of ownItems) {
    const reservationId = 'rsv-' + crypto.randomUUID();
    const updateRes = await db.prepare(
      `UPDATE products
       SET reserved_stock = reserved_stock + ?
       WHERE owner = ? AND id = ? AND status = 'active' AND (own_stock - reserved_stock) >= ?`,
    ).bind(item.quantity, owner, item.productId, item.quantity).run();

    if (!updateRes.meta.changes) {
      // Compensating release of any items already reserved in this order attempt
      await releaseOrderReservations(db, owner, orderId, 'Rollback por estoque insuficiente em outro item do pedido', 'system', 'released');
      throw new InputError(`Estoque próprio insuficiente para "${item.productName}" (SKU ${item.sku}).`, 409);
    }

    const prod = await db.prepare('SELECT own_stock AS ownStock, reserved_stock AS reservedStock FROM products WHERE owner = ? AND id = ?')
      .bind(owner, item.productId).first();
    const newReserved = prod?.reservedStock ?? item.quantity;
    const prevReserved = Math.max(0, newReserved - item.quantity);

    await db.batch([
      db.prepare(
        `INSERT INTO stock_reservations (owner, id, order_id, product_id, quantity, status, expires_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
      ).bind(owner, reservationId, orderId, item.productId, item.quantity, expiresAt, now, now),
      db.prepare(
        `INSERT INTO stock_movements (id, owner, product_id, movement_type, quantity, previous_stock, new_stock, reason, reference_type, reference_id, actor_id, created_at)
         VALUES (?, ?, ?, 'reserve', ?, ?, ?, 'Reserva de checkout', 'order', ?, 'checkout', ?)`,
      ).bind('mov-' + crypto.randomUUID(), owner, item.productId, item.quantity, prevReserved, newReserved, orderId, now),
    ]);
    reservedRecords.push({ reservationId, productId: item.productId, quantity: item.quantity });
  }
  return reservedRecords;
}

export async function commitOrderReservations(db, owner, orderId, actorId = 'system') {
  const now = new Date().toISOString();
  const active = await db.prepare(
    `SELECT id, product_id AS productId, quantity FROM stock_reservations
     WHERE owner = ? AND order_id = ? AND status = 'active'`,
  ).bind(owner, orderId).all();

  for (const resv of active.results) {
    const lock = await db.prepare(
      `UPDATE stock_reservations SET status = 'committed', updated_at = ?
       WHERE owner = ? AND id = ? AND status = 'active'`,
    ).bind(now, owner, resv.id).run();
    if (!lock.meta.changes) continue;

    const prod = await db.prepare('SELECT own_stock AS ownStock FROM products WHERE owner = ? AND id = ?')
      .bind(owner, resv.productId).first();
    const prevStock = prod?.ownStock ?? 0;
    const nextStock = Math.max(0, prevStock - resv.quantity);

    await db.batch([
      db.prepare(
        `UPDATE products SET own_stock = MAX(0, own_stock - ?), reserved_stock = MAX(0, reserved_stock - ?)
         WHERE owner = ? AND id = ?`,
      ).bind(resv.quantity, resv.quantity, owner, resv.productId),
      db.prepare(
        `INSERT INTO stock_movements (id, owner, product_id, movement_type, quantity, previous_stock, new_stock, reason, reference_type, reference_id, actor_id, created_at)
         VALUES (?, ?, ?, 'out', ?, ?, ?, 'Baixa por pagamento confirmado', 'order', ?, ?, ?)`,
      ).bind('mov-' + crypto.randomUUID(), owner, resv.productId, resv.quantity, prevStock, nextStock, orderId, actorId, now),
    ]);
  }
}

export async function releaseOrderReservations(db, owner, orderId, reason = 'Cancelamento ou expiração', actorId = 'system', targetStatus = 'released') {
  const now = new Date().toISOString();
  const active = await db.prepare(
    `SELECT id, product_id AS productId, quantity FROM stock_reservations
     WHERE owner = ? AND order_id = ? AND status = 'active'`,
  ).bind(owner, orderId).all();

  for (const resv of active.results) {
    const lock = await db.prepare(
      `UPDATE stock_reservations SET status = ?, updated_at = ?
       WHERE owner = ? AND id = ? AND status = 'active'`,
    ).bind(targetStatus, now, owner, resv.id).run();
    if (!lock.meta.changes) continue;

    const prod = await db.prepare('SELECT reserved_stock AS reservedStock FROM products WHERE owner = ? AND id = ?')
      .bind(owner, resv.productId).first();
    const prevReserved = prod?.reservedStock ?? 0;
    const nextReserved = Math.max(0, prevReserved - resv.quantity);

    await db.batch([
      db.prepare(
        `UPDATE products SET reserved_stock = MAX(0, reserved_stock - ?) WHERE owner = ? AND id = ?`,
      ).bind(resv.quantity, owner, resv.productId),
      db.prepare(
        `INSERT INTO stock_movements (id, owner, product_id, movement_type, quantity, previous_stock, new_stock, reason, reference_type, reference_id, actor_id, created_at)
         VALUES (?, ?, ?, 'release', ?, ?, ?, ?, 'order', ?, ?, ?)`,
      ).bind('mov-' + crypto.randomUUID(), owner, resv.productId, resv.quantity, prevReserved, nextReserved, reason.slice(0, 200), orderId, actorId, now),
    ]);
  }
}

export async function adjustOwnStock(db, ctx, body) {
  const productId = id(body.productId);
  const movementType = String(body.movementType || '');
  if (!['in', 'out', 'adjustment'].includes(movementType)) {
    throw new InputError('Tipo de movimentação inválido.');
  }
  const quantity = Number(body.quantity);
  if (!Number.isSafeInteger(quantity) || (movementType === 'adjustment' ? quantity < 0 : quantity <= 0) || quantity > 9999999) {
    throw new InputError('Confira a quantidade da movimentação de estoque.');
  }
  const reason = str(body.reason, 'motivo da movimentação', 240, true);
  const prod = await db.prepare(
    'SELECT id, name, sku, own_stock AS ownStock, reserved_stock AS reservedStock FROM products WHERE owner = ? AND id = ?',
  ).bind(ctx.owner, productId).first();
  if (!prod) throw new InputError('Produto não encontrado.', 404);

  const prev = prod.ownStock;
  const next = movementType === 'in'
    ? prev + quantity
    : movementType === 'out'
      ? prev - quantity
      : quantity;

  if (next < 0) throw new InputError('O estoque próprio não pode ficar negativo.', 409);
  if (next < prod.reservedStock) {
    throw new InputError(`Há ${prod.reservedStock} unidade(s) reservada(s) em pedidos ativos. O saldo físico não pode ser menor que a reserva.`, 409);
  }

  const now = new Date().toISOString();
  const movId = 'mov-' + crypto.randomUUID();
  await db.batch([
    db.prepare('UPDATE products SET own_stock = ? WHERE owner = ? AND id = ?').bind(next, ctx.owner, productId),
    db.prepare(
      `INSERT INTO stock_movements (id, owner, product_id, movement_type, quantity, previous_stock, new_stock, reason, reference_type, reference_id, actor_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?)`,
    ).bind(movId, ctx.owner, productId, movementType, quantity, prev, next, reason, movId, ctx.userId || ctx.identity, now),
  ]);
  await recordAudit(db, ctx, 'stock.adjust', 'product', productId, { movementType, quantity, prev, next, reason });
  return { ok: true, ownStock: next, reservedStock: prod.reservedStock, availableStock: next - prod.reservedStock };
}
