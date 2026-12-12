import { today } from './dates.mjs';
import { id, InputError, str } from './input.mjs';
import { readJsonBody, verifySameOrigin } from './security.mjs';
import { ORDER_TRANSITIONS } from './payments.mjs';
import { adjustOwnStock, releaseOrderReservations, reserveOwnStockForOrder } from './stock.mjs';
import { sendNotification } from './notifications.mjs';
import { recordAudit, requirePermission } from './workspace.mjs';
import { protectSensitive, revealSensitive, revealSensitiveJson } from './data-protection.mjs';

export async function loadOrdersWorkspace(db, env, owner) {
  const [orders, items, history, shipments, shipmentEvents, returns, stockMovements, pricingRules, orderInvoices, fiscalEvents, notifications] = await db.batch([
    db.prepare(
      `SELECT id, number, customer_id AS customerId, customer_name AS customerName, customer_email AS customerEmail,
              customer_phone AS customerPhone, shipping_address_json AS shippingAddressJson, channel,
              order_status AS orderStatus, payment_status AS paymentStatus, fiscal_status AS fiscalStatus,
              shipping_status AS shippingStatus, return_status AS returnStatus,
              subtotal, discount, freight, fees, total, payment_method AS paymentMethod,
              shipping_method AS shippingMethod, shipping_carrier AS shippingCarrier, shipping_service AS shippingService,
              shipping_days AS shippingDays, requires_supplier_confirmation AS requiresSupplierConfirmation,
              notes, internal_notes AS internalNotes, ordered_day AS day, created_at AS createdAt, updated_at AS updatedAt
       FROM orders WHERE owner = ? ORDER BY created_at DESC LIMIT 200`,
    ).bind(owner),
    db.prepare(
      `SELECT id, order_id AS orderId, product_id AS productId, sku, product_name AS productName,
              quantity, unit_price AS unitPrice, unit_cost AS unitCost, discount, tax_amount AS taxAmount, total,
              fulfillment_source AS fulfillmentSource, supplier_id AS supplierId, supplier_confirmed AS supplierConfirmed
       FROM order_items WHERE owner = ? ORDER BY created_at ASC`,
    ).bind(owner),
    db.prepare(
      `SELECT id, order_id AS orderId, domain, from_status AS fromStatus, to_status AS toStatus, reason, actor_type AS actorType, actor_id AS actorId, created_at AS createdAt
       FROM order_status_history WHERE owner = ? ORDER BY created_at DESC LIMIT 400`,
    ).bind(owner),
    db.prepare(
      `SELECT id, order_id AS orderId, supplier_id AS supplierId, carrier, service, method, tracking_code AS trackingCode,
              freight_cost AS freightCost, estimated_days AS estimatedDays, status, shipped_at AS shippedAt, delivered_at AS deliveredAt
       FROM shipments WHERE owner = ? ORDER BY created_at DESC LIMIT 200`,
    ).bind(owner),
    db.prepare(
      `SELECT id, shipment_id AS shipmentId, status, description, location, occurred_at AS occurredAt
       FROM shipment_events WHERE owner = ? ORDER BY occurred_at DESC LIMIT 300`,
    ).bind(owner),
    db.prepare(
      `SELECT id, order_id AS orderId, customer_id AS customerId, reason, status, resolution_notes AS resolutionNotes, refund_amount AS refundAmount, created_at AS createdAt
       FROM order_returns WHERE owner = ? ORDER BY created_at DESC LIMIT 100`,
    ).bind(owner),
    db.prepare(
      `SELECT id, product_id AS productId, movement_type AS movementType, quantity, previous_stock AS previousStock, new_stock AS newStock,
              reason, reference_type AS referenceType, reference_id AS referenceId, actor_id AS actorId, created_at AS createdAt
       FROM stock_movements WHERE owner = ? ORDER BY created_at DESC LIMIT 150`,
    ).bind(owner),
    db.prepare(
      `SELECT id, name, category, tax_rate_bps AS taxRateBps, payment_fee_bps AS paymentFeeBps, ops_cost_bps AS opsCostBps,
              target_margin_bps AS targetMarginBps, min_margin_bps AS minMarginBps, auto_apply AS autoApply, updated_at AS updatedAt
       FROM pricing_rules WHERE owner = ? ORDER BY name COLLATE NOCASE`,
    ).bind(owner),
    db.prepare(
      `SELECT order_id AS orderId, environment, status, number, access_key AS accessKey, message, updated_at AS updatedAt
       FROM order_invoices WHERE owner = ? ORDER BY updated_at DESC`,
    ).bind(owner),
    db.prepare(
      `SELECT id, order_id AS orderId, sale_id AS saleId, environment, event_type AS eventType, status, message, created_at AS createdAt
       FROM fiscal_events WHERE owner = ? ORDER BY created_at DESC LIMIT 120`,
    ).bind(owner),
    db.prepare(
      `SELECT id, channel, template, recipient, subject, status, error_message AS errorMessage, reference_type AS referenceType, reference_id AS referenceId, created_at AS createdAt
       FROM notifications WHERE owner = ? ORDER BY created_at DESC LIMIT 80`,
    ).bind(owner),
  ]);

  const itemsByOrder = new Map();
  for (const item of items.results) {
    itemsByOrder.set(item.orderId, [...(itemsByOrder.get(item.orderId) || []), item]);
  }
  const historyByOrder = new Map();
  for (const h of history.results) {
    historyByOrder.set(h.orderId, [...(historyByOrder.get(h.orderId) || []), h]);
  }
  const shipmentsByOrder = new Map();
  for (const s of shipments.results) {
    shipmentsByOrder.set(s.orderId, [...(shipmentsByOrder.get(s.orderId) || []), s]);
  }

  return {
    orders: await Promise.all(orders.results.map(async o => ({
      ...o,
      customerName: await revealSensitive(env, 'order:' + owner + ':' + o.id + ':customer_name', o.customerName),
      customerPhone: await revealSensitive(env, 'order:' + owner + ':' + o.id + ':customer_phone', o.customerPhone),
      shippingAddress: await revealSensitiveJson(env, 'order:' + owner + ':' + o.id + ':shipping_address_json', o.shippingAddressJson),
      items: itemsByOrder.get(o.id) || [],
      history: historyByOrder.get(o.id) || [],
      shipments: shipmentsByOrder.get(o.id) || [],
    }))),
    shipmentEvents: shipmentEvents.results,
    returns: returns.results,
    stockMovements: stockMovements.results,
    pricingRules: pricingRules.results,
    orderInvoices: orderInvoices.results,
    fiscalEvents: fiscalEvents.results,
    notifications: notifications.results,
  };
}

export async function handleAdminOrdersApi(request, db, env, ctx) {
  const noStore = { 'Cache-Control': 'private, no-store' };
  const url = new URL(request.url);

  if (request.method === 'GET') {
    requirePermission(ctx, 'orders.read');
    const data = await loadOrdersWorkspace(db, env, ctx.owner);
    return Response.json(data, { headers: noStore });
  }

  if (request.method !== 'POST') throw new InputError('Método indisponível.', 405);
  verifySameOrigin(request);
  const body = await readJsonBody(request, 32768);
  const now = new Date().toISOString();

  switch (body.action) {
    case 'order.create': {
      requirePermission(ctx, 'orders.write');
      const reqId = id(body.requestId || 'ord-' + crypto.randomUUID());
      const existing = await db.prepare('SELECT id, number FROM orders WHERE owner = ? AND id = ?').bind(ctx.owner, reqId).first();
      if (existing) return Response.json({ ok: true, id: existing.id, number: existing.number, deduplicated: true }, { headers: noStore });

      const customerName = str(body.customerName, 'nome do cliente', 120, true);
      const customerEmail = str(body.customerEmail, 'e-mail do cliente', 160);
      const customerPhone = str(body.customerPhone, 'telefone', 30);
      const protectedCustomerName = await protectSensitive(env, 'order:' + ctx.owner + ':' + reqId + ':customer_name', customerName);
      const protectedCustomerPhone = await protectSensitive(env, 'order:' + ctx.owner + ':' + reqId + ':customer_phone', customerPhone);
      const freight = Number(body.freight || 0);
      const fees = Number(body.fees || 0);
      const discount = Number(body.discount || 0);
      if (!Number.isSafeInteger(freight) || freight < 0 || !Number.isSafeInteger(fees) || fees < 0 || !Number.isSafeInteger(discount) || discount < 0) {
        throw new InputError('Confira frete, taxas e desconto.');
      }
      if (!Array.isArray(body.items) || !body.items.length || body.items.length > 50) {
        throw new InputError('Adicione entre 1 e 50 itens ao pedido.');
      }

      const resolvedItems = [];
      let subtotal = 0;
      for (const rawItem of body.items) {
        const productId = id(rawItem.productId);
        const qty = Number(rawItem.quantity);
        const unitPrice = Number(rawItem.unitPrice);
        const unitCost = Number(rawItem.unitCost || 0);
        if (!Number.isSafeInteger(qty) || qty < 1 || qty > 10000) throw new InputError('Confira a quantidade dos itens.');
        if (!Number.isSafeInteger(unitPrice) || unitPrice < 0 || !Number.isSafeInteger(unitCost) || unitCost < 0) {
          throw new InputError('Confira preço e custo dos itens.');
        }
        const prod = await db.prepare('SELECT id, name, sku, own_stock AS ownStock, reserved_stock AS reservedStock FROM products WHERE owner = ? AND id = ?')
          .bind(ctx.owner, productId).first();
        if (!prod) throw new InputError('Produto não encontrado.', 404);
        const source = ['own_stock', 'supplier', 'confirm'].includes(rawItem.fulfillmentSource) ? rawItem.fulfillmentSource : 'supplier';
        const supplierId = rawItem.supplierId ? id(rawItem.supplierId) : null;
        const lineTotal = unitPrice * qty;
        subtotal += lineTotal;
        resolvedItems.push({
          productId: prod.id,
          sku: prod.sku,
          productName: prod.name,
          quantity: qty,
          unitPrice,
          unitCost,
          lineTotal,
          fulfillmentSource: source,
          supplierId,
        });
      }

      const total = Math.max(0, subtotal - discount + freight);
      const orderNumber = str(body.number, 'número do pedido', 60) || ('KR-' + now.slice(2, 10).replaceAll('-', '') + '-' + reqId.replaceAll('-', '').slice(0, 6).toUpperCase());
      const paymentStatus = ['pending', 'paid'].includes(body.paymentStatus) ? body.paymentStatus : 'pending';
      const orderStatus = paymentStatus === 'paid' ? 'confirmed' : 'pending_payment';
      const ownItems = resolvedItems.filter(item => item.fulfillmentSource === 'own_stock');

      if (ownItems.length && paymentStatus === 'pending') {
        await reserveOwnStockForOrder(db, ctx.owner, reqId, ownItems, new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString());
      }

      const statements = [
        db.prepare(
          `INSERT INTO orders (
            owner, id, number, customer_name, customer_email, customer_phone, channel,
            order_status, payment_status, fiscal_status, shipping_status, return_status,
            subtotal, discount, freight, fees, total, payment_method, shipping_method,
            internal_notes, ordered_day, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'admin', ?, ?, 'none', 'pending', 'none', ?, ?, ?, ?, ?, 'manual', 'manual', ?, ?, ?, ?)`,
        ).bind(
          ctx.owner, reqId, orderNumber, protectedCustomerName, customerEmail, protectedCustomerPhone,
          orderStatus, paymentStatus, subtotal, discount, freight, fees, total,
          str(body.internalNotes, 'observações internas', 500), body.day || today(), now, now,
        ),
        ...resolvedItems.map((item, idx) => db.prepare(
          `INSERT INTO order_items (
            owner, id, order_id, product_id, sku, product_name, quantity, unit_price, unit_cost, discount, tax_amount, total,
            fulfillment_source, supplier_id, supplier_confirmed, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, 1, ?)`,
        ).bind(ctx.owner, `${reqId}-item-${idx + 1}`, reqId, item.productId, item.sku, item.productName, item.quantity, item.unitPrice, item.unitCost, item.lineTotal, item.fulfillmentSource, item.supplierId, now)),
        db.prepare(
          `INSERT INTO order_status_history (id, owner, order_id, domain, from_status, to_status, reason, actor_type, actor_id, created_at)
           VALUES (?, ?, ?, 'order', '', ?, 'Pedido criado manualmente no painel', 'admin', ?, ?)`,
        ).bind('osh-' + crypto.randomUUID(), ctx.owner, reqId, orderStatus, ctx.userId || ctx.identity, now),
      ];
      await db.batch(statements);
      await recordAudit(db, ctx, 'order.create', 'order', reqId, { number: orderNumber, total, itemCount: resolvedItems.length });
      return Response.json({ ok: true, id: reqId, number: orderNumber }, { status: 201, headers: noStore });
    }

    case 'order.updateStatus': {
      const orderId = id(body.orderId);
      const order = await db.prepare('SELECT * FROM orders WHERE owner = ? AND id = ?').bind(ctx.owner, orderId).first();
      if (!order) throw new InputError('Pedido não encontrado.', 404);

      const nextStatus = body.orderStatus ? String(body.orderStatus) : order.order_status;
      const internalNotes = body.internalNotes != null ? str(body.internalNotes, 'observações internas', 1000) : order.internal_notes;
      const reason = str(body.reason, 'motivo', 240) || 'Atualização operacional';

      if (nextStatus !== order.order_status) {
        if (ctx.role === 'support' && nextStatus !== 'cancelled') {
          requirePermission(ctx, 'orders.write');
        } else {
          requirePermission(ctx, 'orders.write');
        }
        if (order.requires_supplier_confirmation && nextStatus !== 'cancelled') {
          throw new InputError('Confirme os fornecedores dos itens primeiro.', 409);
        }
        if (['confirmed','preparing','shipped','delivered'].includes(nextStatus) &&
            await db.prepare("SELECT 1 FROM reconciliations WHERE owner=? AND order_id=? AND status='divergent' LIMIT 1").bind(ctx.owner,orderId).first()) {
          throw new InputError('Resolva a divergência financeira antes de liberar o pedido.', 409);
        }
        if (['confirmed','preparing','shipped','delivered'].includes(nextStatus) &&
            !['paid','partially_refunded'].includes(order.payment_status)) {
          throw new InputError('Aguarde a confirmação do pagamento.', 409);
        }
        if (!ORDER_TRANSITIONS[order.order_status]?.has(nextStatus)) {
          throw new InputError(`Transição de status inválida de "${order.order_status}" para "${nextStatus}".`, 409);
        }
      } else {
        if (!['owner', 'admin', 'operations', 'support'].includes(ctx.role)) {
          requirePermission(ctx, 'orders.write');
        }
      }

      const statements = [
        db.prepare(`UPDATE orders SET order_status = ?, internal_notes = ?, updated_at = ? WHERE owner = ? AND id = ?`)
          .bind(nextStatus, internalNotes, now, ctx.owner, orderId),
      ];
      if (nextStatus !== order.order_status) {
        statements.push(db.prepare(
          `INSERT INTO order_status_history (id, owner, order_id, domain, from_status, to_status, reason, actor_type, actor_id, created_at)
           VALUES (?, ?, ?, 'order', ?, ?, ?, 'admin', ?, ?)`,
        ).bind('osh-' + crypto.randomUUID(), ctx.owner, orderId, order.order_status, nextStatus, reason, ctx.userId || ctx.identity, now));
      }
      await db.batch(statements);

      if (nextStatus === 'cancelled' && order.order_status !== 'cancelled') {
        await releaseOrderReservations(db, ctx.owner, orderId, reason, ctx.userId || ctx.identity, 'released');
        const customerName = await revealSensitive(env, 'order:' + ctx.owner + ':' + orderId + ':customer_name', order.customer_name);
        if (order.customer_email) {
          await sendNotification(db, env, {
            owner: ctx.owner,
            template: 'order_cancelled',
            recipient: order.customer_email,
            data: { name: customerName, orderNumber: order.number, reason },
            referenceType: 'order',
            referenceId: orderId,
            idempotencyKey: `cancelled:${orderId}`,
            isDemo: ctx.isDemo,
          });
        }
      } else if (nextStatus === 'preparing' && order.order_status !== 'preparing' && order.customer_email) {
        const customerName = await revealSensitive(env, 'order:' + ctx.owner + ':' + orderId + ':customer_name', order.customer_name);
        await sendNotification(db, env, {
          owner: ctx.owner,
          template: 'order_preparing',
          recipient: order.customer_email,
          data: { name: customerName, orderNumber: order.number },
          referenceType: 'order',
          referenceId: orderId,
          idempotencyKey: `preparing:${orderId}`,
          isDemo: ctx.isDemo,
        });
      }

      await recordAudit(db, ctx, 'order.updateStatus', 'order', orderId, { from: order.order_status, to: nextStatus, reason });
      return Response.json({ ok: true, orderStatus: nextStatus }, { headers: noStore });
    }

    case 'order.confirmSupplier': {
      requirePermission(ctx, 'orders.write');
      const orderId = id(body.orderId);
      const itemId = id(body.itemId);
      const supplierId = id(body.supplierId);
      const unitCost = Number(body.unitCost);
      if (!Number.isSafeInteger(unitCost) || unitCost < 0) throw new InputError('Informe o custo de aquisição válido.');

      const order = await db.prepare('SELECT * FROM orders WHERE owner = ? AND id = ?').bind(ctx.owner, orderId).first();
      if (!order) throw new InputError('Pedido não encontrado.', 404);

      const sup = await db.prepare('SELECT id FROM suppliers WHERE owner = ? AND id = ?').bind(ctx.owner, supplierId).first();
      if (!sup) throw new InputError('Fornecedor não encontrado.', 404);

      const upd = await db.prepare(
        `UPDATE order_items SET supplier_id = ?, unit_cost = ?, supplier_confirmed = 1
         WHERE owner = ? AND order_id = ? AND id = ?`,
      ).bind(supplierId, unitCost, ctx.owner, orderId, itemId).run();
      if (!upd.meta.changes) throw new InputError('Item do pedido não encontrado.', 404);

      const pending = await db.prepare(
        `SELECT COUNT(*) AS remaining FROM order_items WHERE owner = ? AND order_id = ? AND supplier_confirmed = 0`,
      ).bind(ctx.owner, orderId).first();

      let nextOrderStatus = order.order_status;
      if ((pending?.remaining || 0) === 0 && order.order_status === 'awaiting_confirmation') {
        nextOrderStatus = 'pending_payment';
        await db.batch([
          db.prepare(
            `UPDATE orders SET requires_supplier_confirmation = 0, order_status = 'pending_payment', updated_at = ? WHERE owner = ? AND id = ?`,
          ).bind(now, ctx.owner, orderId),
          db.prepare(
            `INSERT INTO order_status_history (id, owner, order_id, domain, from_status, to_status, reason, actor_type, actor_id, created_at)
             VALUES (?, ?, ?, 'order', 'awaiting_confirmation', 'pending_payment', 'Disponibilidade do fornecedor confirmada', 'admin', ?, ?)`,
          ).bind('osh-' + crypto.randomUUID(), ctx.owner, orderId, ctx.userId || ctx.identity, now),
        ]);
      }

      await recordAudit(db, ctx, 'order.confirmSupplier', 'order_item', itemId, { orderId, supplierId, unitCost, nextOrderStatus });
      return Response.json({ ok: true, orderStatus: nextOrderStatus }, { headers: noStore });
    }

    case 'order.resolveReturn': {
      requirePermission(ctx, 'orders.support');
      const returnId = id(body.returnId);
      const nextStatus = String(body.status || '');
      if (!['approved', 'received', 'refunded', 'rejected'].includes(nextStatus)) {
        throw new InputError('Status de devolução inválido.');
      }
      const ret = await db.prepare('SELECT * FROM order_returns WHERE owner = ? AND id = ?').bind(ctx.owner, returnId).first();
      if (!ret) throw new InputError('Solicitação de devolução não encontrada.', 404);
      const resolutionNotes = str(body.resolutionNotes, 'parecer', 500);
      const refundAmount = Number.isSafeInteger(body.refundAmount) && body.refundAmount >= 0 ? body.refundAmount : ret.refund_amount;
      await db.batch([
        db.prepare(
          `UPDATE order_returns SET status = ?, resolution_notes = ?, refund_amount = ?, updated_at = ? WHERE owner = ? AND id = ?`,
        ).bind(nextStatus, resolutionNotes, refundAmount, now, ctx.owner, returnId),
        db.prepare(`UPDATE orders SET return_status = ?, updated_at = ? WHERE owner = ? AND id = ?`).bind(nextStatus, now, ctx.owner, ret.order_id),
        db.prepare(
          `INSERT INTO order_status_history (id, owner, order_id, domain, from_status, to_status, reason, actor_type, actor_id, created_at)
           VALUES (?, ?, ?, 'return', ?, ?, ?, 'admin', ?, ?)`,
        ).bind('osh-' + crypto.randomUUID(), ctx.owner, ret.order_id, ret.status, nextStatus, resolutionNotes || 'Devolução atualizada', ctx.userId || ctx.identity, now),
      ]);
      await recordAudit(db, ctx, 'order.resolveReturn', 'order_return', returnId, { nextStatus, refundAmount });
      return Response.json({ ok: true }, { headers: noStore });
    }

    case 'stock.adjust': {
      requirePermission(ctx, 'stock.write');
      return Response.json(await adjustOwnStock(db, ctx, body), { headers: noStore });
    }

    case 'pricing.saveRule': {
      requirePermission(ctx, 'pricing.write');
      const ruleId = body.id ? id(body.id) : 'prc-' + crypto.randomUUID();
      const name = str(body.name, 'nome da regra', 80, true);
      const category = str(body.category, 'categoria', 70);
      const fields = ['taxRateBps', 'paymentFeeBps', 'opsCostBps', 'targetMarginBps', 'minMarginBps'].map(k => {
        const v = Number(body[k]);
        if (!Number.isSafeInteger(v) || v < 0 || v > 9000) throw new InputError('Confira os percentuais da regra de precificação.');
        return v;
      });
      if (fields[0] + fields[1] + fields[2] + fields[3] >= 9500) {
        throw new InputError('A soma de impostos, taxas, despesas e margem alvo não pode atingir 95%.');
      }
      await db.prepare(
        `INSERT INTO pricing_rules (owner, id, name, category, tax_rate_bps, payment_fee_bps, ops_cost_bps, target_margin_bps, min_margin_bps, auto_apply, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
         ON CONFLICT (owner, id) DO UPDATE SET
           name = excluded.name, category = excluded.category, tax_rate_bps = excluded.tax_rate_bps,
           payment_fee_bps = excluded.payment_fee_bps, ops_cost_bps = excluded.ops_cost_bps,
           target_margin_bps = excluded.target_margin_bps, min_margin_bps = excluded.min_margin_bps,
           updated_at = excluded.updated_at`,
      ).bind(ctx.owner, ruleId, name, category, ...fields, now).run();
      await recordAudit(db, ctx, 'pricing.saveRule', 'pricing_rule', ruleId, { name });
      return Response.json({ ok: true, id: ruleId }, { headers: noStore });
    }

    case 'pricing.applyPrice': {
      requirePermission(ctx, 'pricing.write');
      const productId = id(body.productId);
      const salePrice = Number(body.salePrice);
      if (!Number.isSafeInteger(salePrice) || salePrice < 0 || salePrice > 999999999) {
        throw new InputError('Informe um preço de venda válido em centavos.');
      }
      const prod = await db.prepare('SELECT sale_price AS oldPrice FROM products WHERE owner = ? AND id = ?').bind(ctx.owner, productId).first();
      if (!prod) throw new InputError('Produto não encontrado.', 404);
      await db.prepare('UPDATE products SET sale_price = ? WHERE owner = ? AND id = ?').bind(salePrice, ctx.owner, productId).run();
      await recordAudit(db, ctx, 'pricing.applyPrice', 'product', productId, { oldPrice: prod.oldPrice, newPrice: salePrice });
      return Response.json({ ok: true, salePrice }, { headers: noStore });
    }

    default:
      throw new InputError('Operação inválida.');
  }
}
