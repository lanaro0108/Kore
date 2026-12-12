import { id, InputError, str } from './input.mjs';
import { normalizeCep, readJsonBody, verifySameOrigin } from './security.mjs';
import { recordAudit } from './workspace.mjs';
import { sendNotification } from './notifications.mjs';
import { revealSensitive } from './data-protection.mjs';

const SHIPMENT_METHODS = new Set(['carrier', 'manual', 'pickup']);
const SHIPMENT_STATUSES = new Set(['pending', 'label_created', 'posted', 'in_transit', 'delivered', 'returned', 'cancelled']);

const SHIPPING_TRANSITIONS = {
  pending: new Set(['label_created', 'posted', 'in_transit', 'delivered', 'cancelled']),
  label_created: new Set(['posted', 'in_transit', 'delivered', 'cancelled']),
  posted: new Set(['in_transit', 'delivered', 'returned', 'cancelled']),
  in_transit: new Set(['delivered', 'returned']),
  delivered: new Set(['returned']),
  returned: new Set([]),
  cancelled: new Set([]),
};

export function logisticsConfig(env) {
  const token = String(env?.MELHOR_ENVIO_TOKEN || '').trim();
  const originCep = String(env?.KORE_ORIGIN_CEP || '').replace(/\D/g, '');
  const environment = env?.MELHOR_ENVIO_ENV === 'producao' ? 'producao' : 'sandbox';
  const baseUrl = environment === 'producao' ? 'https://melhorenvio.com.br' : 'https://sandbox.melhorenvio.com.br';
  const flatFreightCents = Number.isSafeInteger(Number(env?.KORE_FLAT_FREIGHT_CENTS)) && Number(env?.KORE_FLAT_FREIGHT_CENTS) >= 0
    ? Number(env.KORE_FLAT_FREIGHT_CENTS) : null;
  return {
    carrierProvider: token && /^\d{8}$/.test(originCep) ? 'melhorenvio' : 'manual',
    carrierConfigured: Boolean(token && /^\d{8}$/.test(originCep)),
    environment,
    baseUrl,
    token,
    originCep,
    pickupEnabled: env?.KORE_PICKUP_ENABLED !== '0',
    flatFreightCents,
  };
}

export async function quoteShipping(env, { zipcode, items, hasSupplierItems = false, isDemo = false }) {
  const destCep = normalizeCep(zipcode);
  const cfg = logisticsConfig(env);
  const options = [];
  const packageDataComplete = items.length > 0 && items.every(item =>
    Number.isFinite(Number(item.weightGrams)) && Number(item.weightGrams) > 0 &&
    Number.isFinite(Number(item.widthCm)) && Number(item.widthCm) > 0 &&
    Number.isFinite(Number(item.heightCm)) && Number(item.heightCm) > 0 &&
    Number.isFinite(Number(item.lengthCm)) && Number(item.lengthCm) > 0 &&
    Number.isSafeInteger(Number(item.unitPrice)) && Number(item.unitPrice) > 0);

  if (cfg.carrierConfigured && packageDataComplete && !isDemo && env?.KORE_ENV !== 'test') {
    try {
      const productsPayload = items.map((item, idx) => ({
        id: item.sku || `item-${idx}`,
        width: Number(item.widthCm),
        height: Number(item.heightCm),
        length: Number(item.lengthCm),
        weight: Number(item.weightGrams) / 1000,
        insurance_value: Number((item.unitPrice / 100).toFixed(2)),
        quantity: item.quantity || 1,
      }));
      const res = await fetch(cfg.baseUrl + '/api/v2/me/shipment/calculate', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + cfg.token,
          'User-Agent': 'KORE-SupplyFlow/1.0',
        },
        body: JSON.stringify({
          from: { postal_code: cfg.originCep },
          to: { postal_code: destCep },
          products: productsPayload,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) {
          for (const svc of data) {
            if (svc.error || svc.price == null) continue;
            const cents = Math.round(Number(svc.price) * 100);
            if (!Number.isSafeInteger(cents) || cents < 0) continue;
            const days = Number(svc.delivery_time) || null;
            options.push({
              id: 'me-' + svc.id,
              method: 'carrier',
              carrier: svc.company?.name || 'Transportadora',
              service: svc.name || 'Padrão',
              freightCents: cents,
              estimatedDays: hasSupplierItems ? null : days,
              requiresQuoteConfirmation: false,
              note: hasSupplierItems ? 'O prazo do fornecedor não está incluído nesta cotação.' : '',
            });
          }
        }
      }
    } catch (error) {
      console.error('Logistics quote error', error.name);
    }
  }

  if (!options.length) {
    if (cfg.flatFreightCents != null) {
      options.push({
        id: 'flat-rate',
        method: 'manual',
        carrier: 'Entrega padrão KORE',
        service: 'Frete fixo comercial',
        freightCents: cfg.flatFreightCents,
        estimatedDays: null,
        requiresQuoteConfirmation: hasSupplierItems,
        note: 'Valor fixo definido pela operação.',
      });
    } else {
      options.push({
        id: 'manual-quote',
        method: 'manual',
        carrier: 'Cotação manual KORE',
        service: 'Frete a confirmar pela equipe',
        freightCents: 0,
        estimatedDays: null,
        requiresQuoteConfirmation: true,
        note: 'Transportadora externa não configurada. A equipe confirmará o valor e prazo do frete para o CEP informado.',
      });
    }
  }

  if (cfg.pickupEnabled) {
    options.push({
      id: 'store-pickup',
      method: 'pickup',
      carrier: 'KORE Motopeças',
      service: 'Retirada no balcão',
      freightCents: 0,
      estimatedDays: null,
      requiresQuoteConfirmation: hasSupplierItems,
      note: hasSupplierItems ? 'Aguarde confirmação da chegada da peça de fornecedor antes de retirar.' : 'Disponível após confirmação do pedido.',
    });
  }

  return {
    zipcode: destCep,
    carrierConfigured: cfg.carrierConfigured,
    options,
  };
}

export async function handleAdminShipment(request, db, env, ctx) {
  const noStore = { 'Cache-Control': 'private, no-store' };
  const url = new URL(request.url);

  if (request.method === 'GET') {
    const orderId = id(url.searchParams.get('order'));
    const [shipments, events] = await db.batch([
      db.prepare(
        `SELECT id, order_id AS orderId, supplier_id AS supplierId, carrier, service, method,
                tracking_code AS trackingCode, label_url AS labelUrl, external_id AS externalId,
                freight_cost AS freightCost, estimated_days AS estimatedDays, status,
                shipped_at AS shippedAt, delivered_at AS deliveredAt, created_at AS createdAt, updated_at AS updatedAt
         FROM shipments WHERE owner = ? AND order_id = ? ORDER BY created_at ASC`,
      ).bind(ctx.owner, orderId),
      db.prepare(
        `SELECT e.id, e.shipment_id AS shipmentId, e.status, e.description, e.location, e.occurred_at AS occurredAt
         FROM shipment_events e JOIN shipments s ON s.owner = e.owner AND s.id = e.shipment_id
         WHERE e.owner = ? AND s.order_id = ? ORDER BY e.occurred_at DESC, e.created_at DESC`,
      ).bind(ctx.owner, orderId),
    ]);
    return Response.json({ shipments: shipments.results, events: events.results, config: logisticsConfig(env) }, { headers: noStore });
  }

  if (request.method !== 'POST') throw new InputError('Método indisponível.', 405);
  verifySameOrigin(request);
  const body = await readJsonBody(request, 16384);
  const now = new Date().toISOString();

  if (body.action === 'shipment.create') {
    const orderId = id(body.orderId);
    const order = await db.prepare(
      `SELECT id, number, customer_name AS customerName, customer_email AS customerEmail, payment_status AS paymentStatus, order_status AS orderStatus, shipping_status AS shippingStatus
       FROM orders WHERE owner = ? AND id = ?`,
    ).bind(ctx.owner, orderId).first();
    if (!order) throw new InputError('Pedido não encontrado.', 404);
    if (order.orderStatus === 'cancelled' || order.orderStatus === 'refunded') {
      throw new InputError('Não é possível criar remessa para pedido cancelado ou estornado.', 409);
    }

    if (!['paid','partially_refunded'].includes(order.paymentStatus) || !['confirmed','preparing','shipped'].includes(order.orderStatus))
      throw new InputError('A expedição exige pagamento e pedido confirmados.', 409);

    const method = String(body.method || 'manual');
    if (!SHIPMENT_METHODS.has(method)) throw new InputError('Modalidade de envio inválida.');
    const carrier = str(body.carrier, 'transportadora', 80);
    const service = str(body.service, 'serviço de entrega', 80);
    const trackingCode = str(body.trackingCode, 'código de rastreamento', 100);
    const supplierId = body.supplierId ? id(body.supplierId) : null;
    const freightCost = Number.isSafeInteger(body.freightCost) && body.freightCost >= 0 ? body.freightCost : 0;
    const estimatedDays = Number.isSafeInteger(body.estimatedDays) && body.estimatedDays >= 0 && body.estimatedDays <= 180 ? body.estimatedDays : null;
    const status = trackingCode ? 'posted' : 'pending';
    const shipmentId = 'shp-' + crypto.randomUUID();
    const newShippingStatus = status === 'posted' ? 'posted' : order.shippingStatus;

    await db.batch([
      db.prepare(
        `INSERT INTO shipments (owner, id, order_id, supplier_id, carrier, service, method, tracking_code, freight_cost, estimated_days, status, shipped_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(ctx.owner, shipmentId, orderId, supplierId, carrier, service, method, trackingCode, freightCost, estimatedDays, status, status === 'posted' ? now : null, now, now),
      db.prepare(
        `INSERT INTO shipment_events (id, owner, shipment_id, status, description, location, occurred_at, created_at)
         VALUES (?, ?, ?, ?, ?, '', ?, ?)`,
      ).bind('sev-' + crypto.randomUUID(), ctx.owner, shipmentId, status, trackingCode ? 'Objeto postado · Rastreio ' + trackingCode : 'Remessa criada', now, now),
      db.prepare(`UPDATE orders SET shipping_status = ?, order_status = CASE WHEN ? = 'posted' THEN 'shipped' ELSE order_status END, updated_at = ? WHERE owner = ? AND id = ?`)
        .bind(newShippingStatus, status, now, ctx.owner, orderId),
    ]);
    await recordAudit(db, ctx, 'shipment.create', 'shipment', shipmentId, { orderId, method, carrier, trackingCode });
    if (trackingCode && order.customerEmail) {
      await sendNotification(db, env, {
        owner: ctx.owner, template: 'order_shipped', recipient: order.customerEmail,
        data: { name: await revealSensitive(env, 'order:' + ctx.owner + ':' + orderId + ':customer_name', order.customerName),
          orderNumber: order.number, carrier, trackingCode },
        referenceType: 'order', referenceId: orderId, idempotencyKey: `shipped:${shipmentId}:posted`, isDemo: ctx.isDemo,
      });
    }
    return Response.json({ ok: true, id: shipmentId }, { headers: noStore });
  }

  if (body.action === 'shipment.update') {
    const shipmentId = id(body.shipmentId);
    const shipment = await db.prepare(
      `SELECT s.*, o.number AS orderNumber, o.customer_name AS customerName, o.customer_email AS customerEmail,
              o.payment_status AS paymentStatus, o.order_status AS orderStatus, o.shipping_status AS orderShippingStatus
       FROM shipments s JOIN orders o ON o.owner = s.owner AND o.id = s.order_id
       WHERE s.owner = ? AND s.id = ?`,
    ).bind(ctx.owner, shipmentId).first();
    if (!shipment) throw new InputError('Remessa não encontrada.', 404);

    const nextStatus = String(body.status || shipment.status);
    if (['posted','in_transit','delivered'].includes(nextStatus) &&
        (!['paid','partially_refunded'].includes(shipment.paymentStatus) || ['cancelled','refunded','pending_payment','awaiting_confirmation'].includes(shipment.orderStatus)))
      throw new InputError('Pedido sem liberação para expedição.', 409);
    if (!SHIPMENT_STATUSES.has(nextStatus)) throw new InputError('Status de envio inválido.');
    if (nextStatus !== shipment.status && !SHIPPING_TRANSITIONS[shipment.status]?.has(nextStatus)) {
      throw new InputError(`Transição logística inválida de "${shipment.status}" para "${nextStatus}".`, 409);
    }

    const trackingCode = body.trackingCode != null ? str(body.trackingCode, 'código de rastreamento', 100) : shipment.tracking_code;
    const carrier = body.carrier != null ? str(body.carrier, 'transportadora', 80) : shipment.carrier;
    const description = str(body.description, 'descrição do evento', 240) || ('Status atualizado para ' + nextStatus);
    const location = str(body.location, 'localização', 120);
    const shippedAt = ['posted', 'in_transit'].includes(nextStatus) && !shipment.shipped_at ? now : shipment.shipped_at;
    const deliveredAt = nextStatus === 'delivered' && !shipment.delivered_at ? now : shipment.delivered_at;

    let nextOrderStatus = shipment.orderStatus;
    if (['posted', 'in_transit'].includes(nextStatus) && ['confirmed', 'preparing'].includes(shipment.orderStatus)) {
      nextOrderStatus = 'shipped';
    } else if (nextStatus === 'delivered' && ['confirmed', 'preparing', 'shipped'].includes(shipment.orderStatus)) {
      nextOrderStatus = 'delivered';
    }

    const statements = [
      db.prepare(
        `UPDATE shipments SET status = ?, tracking_code = ?, carrier = ?, shipped_at = ?, delivered_at = ?, updated_at = ?
         WHERE owner = ? AND id = ?`,
      ).bind(nextStatus, trackingCode, carrier, shippedAt, deliveredAt, now, ctx.owner, shipmentId),
      db.prepare(
        `INSERT INTO shipment_events (id, owner, shipment_id, status, description, location, occurred_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind('sev-' + crypto.randomUUID(), ctx.owner, shipmentId, nextStatus, description, location, now, now),
      db.prepare(`UPDATE orders SET shipping_status = ?, order_status = ?, updated_at = ? WHERE owner = ? AND id = ?`)
        .bind(nextStatus, nextOrderStatus, now, ctx.owner, shipment.order_id),
    ];

    if (nextStatus !== shipment.status) {
      statements.push(db.prepare(
        `INSERT INTO order_status_history (id, owner, order_id, domain, from_status, to_status, reason, actor_type, actor_id, created_at)
         VALUES (?, ?, ?, 'shipping', ?, ?, ?, 'admin', ?, ?)`,
      ).bind('osh-' + crypto.randomUUID(), ctx.owner, shipment.order_id, shipment.status, nextStatus, description, ctx.userId || ctx.identity, now));
    }
    if (nextOrderStatus !== shipment.orderStatus) {
      statements.push(db.prepare(
        `INSERT INTO order_status_history (id, owner, order_id, domain, from_status, to_status, reason, actor_type, actor_id, created_at)
         VALUES (?, ?, ?, 'order', ?, ?, ?, 'admin', ?, ?)`,
      ).bind('osh-' + crypto.randomUUID(), ctx.owner, shipment.order_id, shipment.orderStatus, nextOrderStatus, 'Atualização logística', ctx.userId || ctx.identity, now));
    }

    await db.batch(statements);
    await recordAudit(db, ctx, 'shipment.update', 'shipment', shipmentId, { from: shipment.status, to: nextStatus, trackingCode });

    if (shipment.customerEmail && ['posted', 'in_transit'].includes(nextStatus) && nextStatus !== shipment.status) {
      const customerName = await revealSensitive(env, 'order:' + ctx.owner + ':' + shipment.order_id + ':customer_name', shipment.customerName);
      await sendNotification(db, env, {
        owner: ctx.owner,
        template: 'order_shipped',
        recipient: shipment.customerEmail,
        data: { name: customerName, orderNumber: shipment.orderNumber, carrier, trackingCode },
        referenceType: 'order',
        referenceId: shipment.order_id,
        idempotencyKey: `shipped:${shipmentId}:${nextStatus}`,
        isDemo: ctx.isDemo,
      });
    } else if (shipment.customerEmail && nextStatus === 'delivered' && nextStatus !== shipment.status) {
      const customerName = await revealSensitive(env, 'order:' + ctx.owner + ':' + shipment.order_id + ':customer_name', shipment.customerName);
      await sendNotification(db, env, {
        owner: ctx.owner,
        template: 'order_delivered',
        recipient: shipment.customerEmail,
        data: { name: customerName, orderNumber: shipment.orderNumber },
        referenceType: 'order',
        referenceId: shipment.order_id,
        idempotencyKey: `delivered:${shipmentId}`,
        isDemo: ctx.isDemo,
      });
    }

    return Response.json({ ok: true, status: nextStatus, orderStatus: nextOrderStatus }, { headers: noStore });
  }

  throw new InputError('Ação logística inválida.');
}
