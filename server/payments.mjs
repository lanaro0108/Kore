import { id, InputError, str } from './input.mjs';
import { hmacSha256Hex, readJsonBody, timingSafeEqual, verifySameOrigin } from './security.mjs';
import { commitOrderReservations, releaseOrderReservations } from './stock.mjs';
import { sendNotification } from './notifications.mjs';
import { recordAudit } from './workspace.mjs';

export const ORDER_TRANSITIONS = {
  pending_payment: new Set(['confirmed', 'cancelled']),
  awaiting_confirmation: new Set(['pending_payment', 'confirmed', 'cancelled']),
  confirmed: new Set(['preparing', 'shipped', 'cancelled', 'refunded']),
  preparing: new Set(['shipped', 'cancelled', 'refunded']),
  shipped: new Set(['delivered', 'refunded']),
  delivered: new Set(['refunded']),
  cancelled: new Set([]),
  refunded: new Set([]),
};

export const PAYMENT_TRANSITIONS = {
  pending: new Set(['processing', 'paid', 'failed', 'expired', 'cancelled']),
  processing: new Set(['paid', 'failed', 'expired', 'cancelled']),
  paid: new Set(['partially_refunded', 'refunded']),
  partially_refunded: new Set(['partially_refunded', 'refunded']),
  failed: new Set(['pending']),
  expired: new Set(['pending']),
  cancelled: new Set([]),
  refunded: new Set([]),
};

function formatBrl(cents) {
  return 'R$ ' + (Number(cents || 0) / 100).toFixed(2).replace('.', ',');
}

export function paymentConfig(env, isDemo = false) {
  const provider = String(env?.KORE_PAYMENT_PROVIDER || '').trim().toLowerCase();
  const isProd = env?.KORE_ENV === 'production';

  if (provider === 'mercadopago' && env?.MP_ACCESS_TOKEN) {
    return {
      provider: 'mercadopago',
      configured: true,
      sandbox: String(env.MP_ACCESS_TOKEN).startsWith('TEST-'),
      token: env.MP_ACCESS_TOKEN,
      webhookSecret: env.MP_WEBHOOK_SECRET || '',
      supportedMethods: ['pix', 'credit_card', 'debit_card'],
    };
  }
  if (provider === 'asaas' && env?.ASAAS_API_KEY) {
    const sandbox = env?.ASAAS_ENV !== 'producao';
    return {
      provider: 'asaas',
      configured: true,
      sandbox,
      baseUrl: sandbox ? 'https://sandbox.asaas.com/api' : 'https://api.asaas.com',
      token: env.ASAAS_API_KEY,
      webhookToken: env.ASAAS_WEBHOOK_TOKEN || '',
      supportedMethods: ['pix', 'credit_card'],
    };
  }
  if (!isProd && (provider === 'sandbox' || !provider || isDemo)) {
    return {
      provider: 'sandbox',
      configured: true,
      sandbox: true,
      webhookSecret: env?.KORE_SANDBOX_WEBHOOK_SECRET || 'kore-sandbox-webhook-secret',
      supportedMethods: ['pix', 'credit_card', 'debit_card'],
    };
  }
  return {
    provider: provider || 'unconfigured',
    configured: false,
    sandbox: !isProd,
    supportedMethods: [],
  };
}

export async function createPaymentCharge(db, env, {
  owner,
  order,
  method,
  installments = 1,
  cardToken = '',
  paymentMethodId = '',
  origin = 'https://loja.kore.test',
  idempotencyKey,
  isDemo = false,
}) {
  if (!['pix', 'credit_card', 'debit_card', 'boleto'].includes(method)) {
    throw new InputError('Forma de pagamento inválida.');
  }
  if (order.requires_supplier_confirmation || order.order_status === 'awaiting_confirmation') {
    throw new InputError('Este pedido aguarda confirmação de disponibilidade do fornecedor antes da cobrança.', 409);
  }
  if (order.payment_status === 'paid') {
    throw new InputError('Este pedido já está pago.', 409);
  }

  const existing = idempotencyKey
    ? await db.prepare('SELECT * FROM payments WHERE owner = ? AND idempotency_key = ?').bind(owner, idempotencyKey).first()
    : null;
  if (existing) return existing;

  const cfg = paymentConfig(env, isDemo);
  if (!cfg.configured) {
    throw new InputError('O provedor de pagamento comercial ainda não está configurado neste ambiente.', 503);
  }

  const paymentId = 'pay-' + crypto.randomUUID();
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = method === 'pix'
    ? new Date(now.getTime() + 30 * 60 * 1000).toISOString()
    : new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();

  let providerPaymentId = '';
  let status = 'pending';
  let pixQrCode = '';
  let pixQrCodeBase64 = '';
  let pixCopyPaste = '';
  let checkoutUrl = '';
  let feeAmount = 0;
  let cardBrand = '';
  let cardLast4 = '';
  let metadata = {};

  if (cfg.provider === 'sandbox') {
    providerPaymentId = 'sbx_' + paymentId.slice(4, 22);
    if (method === 'pix') {
      const emvBody = `00020126580014BR.GOV.BCB.PIX0136${paymentId}5204000053039865406${(order.total / 100).toFixed(2)}5802BR5913KORE MOTOPECA6009SAO PAULO62070503***6304`;
      pixCopyPaste = emvBody;
      pixQrCode = emvBody;
      feeAmount = Math.round(order.total * 0.0099);
    } else {
      checkoutUrl = `${origin}/checkout/pagamento/${encodeURIComponent(order.number)}?payment=${encodeURIComponent(paymentId)}&provider=sandbox`;
      feeAmount = Math.round(order.total * (method === 'debit_card' ? 0.0199 : 0.0399));
    }
    metadata = { sandbox: true, method, installments };
  } else if (cfg.provider === 'mercadopago') {
    if (method === 'pix') {
      const mpPayload = {
        transaction_amount: Number((order.total / 100).toFixed(2)),
        description: `Pedido ${order.number} - KORE Motopeças`,
        payment_method_id: 'pix',
        external_reference: order.id,
        date_of_expiration: expiresAt,
        payer: {
          email: order.customer_email || 'cliente@kore.local',
          first_name: (order.customer_name || 'Cliente').split(' ')[0],
          ...(order.customer_cpf ? { identification: { type: 'CPF', number: order.customer_cpf } } : {}),
        },
        ...(env.KORE_STORE_ORIGIN ? { notification_url: env.KORE_STORE_ORIGIN.replace(/\/$/, '') + '/api/webhooks/payments/mercadopago' } : {}),
      };
      const res = await fetch('https://api.mercadopago.com/v1/payments', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + cfg.token,
          'Content-Type': 'application/json',
          'X-Idempotency-Key': idempotencyKey || paymentId,
        },
        body: JSON.stringify(mpPayload),
        signal: AbortSignal.timeout(12000),
      });
      const mp = await res.json();
      if (!res.ok) throw new InputError(mp.message || 'Não foi possível gerar a cobrança Pix no Mercado Pago.', 502);
      providerPaymentId = String(mp.id);
      pixCopyPaste = mp.point_of_interaction?.transaction_data?.qr_code || '';
      pixQrCode = pixCopyPaste;
      pixQrCodeBase64 = mp.point_of_interaction?.transaction_data?.qr_code_base64 || '';
      metadata = { mpStatus: mp.status };
    } else if (cardToken && paymentMethodId) {
      const mpPayload = {
        transaction_amount: Number((order.total / 100).toFixed(2)),
        token: cardToken,
        description: `Pedido ${order.number} - KORE Motopeças`,
        installments: Math.max(1, Math.min(12, Number(installments) || 1)),
        payment_method_id: paymentMethodId,
        external_reference: order.id,
        payer: {
          email: order.customer_email || 'cliente@kore.local',
          ...(order.customer_cpf ? { identification: { type: 'CPF', number: order.customer_cpf } } : {}),
        },
        ...(env.KORE_STORE_ORIGIN ? { notification_url: env.KORE_STORE_ORIGIN.replace(/\/$/, '') + '/api/webhooks/payments/mercadopago' } : {}),
      };
      const res = await fetch('https://api.mercadopago.com/v1/payments', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + cfg.token,
          'Content-Type': 'application/json',
          'X-Idempotency-Key': idempotencyKey || paymentId,
        },
        body: JSON.stringify(mpPayload),
        signal: AbortSignal.timeout(12000),
      });
      const mp = await res.json();
      if (!res.ok) throw new InputError(mp.message || 'Pagamento com cartão recusado pelo provedor.', 402);
      providerPaymentId = String(mp.id);
      status = mp.status === 'in_process' ? 'processing' : mp.status === 'rejected' ? 'failed' : 'pending';
      cardBrand = mp.payment_method_id || '';
      cardLast4 = mp.card?.last_four_digits || '';
      metadata = { mpStatus: mp.status, statusDetail: mp.status_detail };
    } else {
      const prefPayload = {
        items: [{
          id: order.id,
          title: `Pedido ${order.number} - KORE Motopeças`,
          quantity: 1,
          currency_id: 'BRL',
          unit_price: Number((order.total / 100).toFixed(2)),
        }],
        external_reference: order.id,
        back_urls: {
          success: `${origin}/pedido/${encodeURIComponent(order.number)}`,
          failure: `${origin}/pedido/${encodeURIComponent(order.number)}`,
          pending: `${origin}/pedido/${encodeURIComponent(order.number)}`,
        },
        auto_return: 'approved',
        ...(env.KORE_STORE_ORIGIN ? { notification_url: env.KORE_STORE_ORIGIN.replace(/\/$/, '') + '/api/webhooks/payments/mercadopago' } : {}),
      };
      const res = await fetch('https://api.mercadopago.com/checkout/preferences', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + cfg.token, 'Content-Type': 'application/json' },
        body: JSON.stringify(prefPayload),
        signal: AbortSignal.timeout(12000),
      });
      const pref = await res.json();
      if (!res.ok) throw new InputError('Não foi possível abrir o checkout hospedado do Mercado Pago.', 502);
      providerPaymentId = String(pref.id);
      checkoutUrl = cfg.sandbox ? (pref.sandbox_init_point || pref.init_point || '') : (pref.init_point || '');
      metadata = { preferenceId: pref.id };
    }
  } else if (cfg.provider === 'asaas') {
    const custRes = await fetch(cfg.baseUrl + '/v3/customers', {
      method: 'POST',
      headers: { access_token: cfg.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: order.customer_name,
        email: order.customer_email,
        cpfCnpj: order.customer_cpf,
        mobilePhone: order.customer_phone,
      }),
      signal: AbortSignal.timeout(10000),
    });
    const custData = await custRes.json();
    if (!custRes.ok || !custData.id) throw new InputError('Falha ao registrar cliente no Asaas.', 502);
    const billingType = method === 'pix' ? 'PIX' : 'CREDIT_CARD';
    const payRes = await fetch(cfg.baseUrl + '/v3/payments', {
      method: 'POST',
      headers: { access_token: cfg.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer: custData.id,
        billingType,
        value: Number((order.total / 100).toFixed(2)),
        dueDate: nowIso.slice(0, 10),
        externalReference: order.id,
        description: `Pedido ${order.number} - KORE Motopeças`,
      }),
      signal: AbortSignal.timeout(12000),
    });
    const payData = await payRes.json();
    if (!payRes.ok || !payData.id) throw new InputError('Falha ao gerar cobrança no Asaas.', 502);
    providerPaymentId = String(payData.id);
    checkoutUrl = payData.invoiceUrl || '';
    if (method === 'pix') {
      const qrRes = await fetch(cfg.baseUrl + '/v3/payments/' + encodeURIComponent(payData.id) + '/pixQrCode', {
        headers: { access_token: cfg.token },
        signal: AbortSignal.timeout(8000),
      });
      if (qrRes.ok) {
        const qr = await qrRes.json();
        pixCopyPaste = qr.payload || '';
        pixQrCode = pixCopyPaste;
        pixQrCodeBase64 = qr.encodedImage || '';
      }
    }
    metadata = { asaasStatus: payData.status };
  }

  const netAmount = order.total - feeAmount;
  await db.batch([
    db.prepare(
      `INSERT INTO payments (owner, id, order_id, provider, provider_payment_id, idempotency_key, method, status,
        amount, fee_amount, net_amount, installments, pix_qr_code, pix_qr_code_base64, pix_copy_paste, checkout_url,
        card_brand, card_last4, expires_at, raw_metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      owner, paymentId, order.id, cfg.provider, providerPaymentId, idempotencyKey || null, method, status,
      order.total, feeAmount, netAmount, Math.max(1, Number(installments) || 1),
      pixQrCode, pixQrCodeBase64, pixCopyPaste, checkoutUrl, cardBrand, cardLast4,
      expiresAt, JSON.stringify(metadata), nowIso, nowIso,
    ),
    db.prepare(
      `INSERT INTO payment_events (id, owner, payment_id, order_id, event_type, amount, payload_json, created_at)
       VALUES (?, ?, ?, ?, 'charge_created', ?, ?, ?)`,
    ).bind('pev-' + crypto.randomUUID(), owner, paymentId, order.id, order.total, JSON.stringify({ provider: cfg.provider, method }), nowIso),
  ]);

  return await db.prepare('SELECT * FROM payments WHERE owner = ? AND id = ?').bind(owner, paymentId).first();
}

export async function applyPaymentStatusTransition(db, env, payment, targetStatus, {
  providerEventId = '',
  feeAmount = null,
  paidAt = null,
  reason = '',
  actor = 'webhook',
  rawPayload = {},
  isDemo = false,
} = {}) {
  const now = new Date().toISOString();
  if (payment.status === targetStatus) {
    return { changed: false, status: payment.status, outOfOrder: false };
  }
  if (!PAYMENT_TRANSITIONS[payment.status]?.has(targetStatus)) {
    await db.prepare(
      `INSERT INTO payment_events (id, owner, payment_id, order_id, event_type, provider_event_id, amount, payload_json, created_at)
       VALUES (?, ?, ?, ?, 'ignored_out_of_order', ?, ?, ?, ?)`,
    ).bind('pev-' + crypto.randomUUID(), payment.owner, payment.id, payment.order_id, providerEventId, payment.amount, JSON.stringify({ from: payment.status, to: targetStatus, ...rawPayload }), now).run();
    return { changed: false, status: payment.status, outOfOrder: true };
  }

  const order = await db.prepare('SELECT * FROM orders WHERE owner = ? AND id = ?').bind(payment.owner, payment.order_id).first();
  if (!order) throw new InputError('Pedido vinculado ao pagamento não encontrado.', 404);

  const effectiveFee = feeAmount != null ? feeAmount : payment.fee_amount;
  const effectiveNet = payment.amount - effectiveFee;
  const effectivePaidAt = targetStatus === 'paid' ? (paidAt || now) : payment.paid_at;

  let nextOrderStatus = order.order_status;
  if (targetStatus === 'paid' && order.order_status === 'pending_payment') {
    nextOrderStatus = 'confirmed';
  } else if (['expired', 'cancelled'].includes(targetStatus) && order.order_status === 'pending_payment') {
    nextOrderStatus = 'cancelled';
  } else if (targetStatus === 'refunded') {
    nextOrderStatus = 'refunded';
  }

  const updatePay = await db.prepare(
    `UPDATE payments SET status = ?, fee_amount = ?, net_amount = ?, paid_at = ?, updated_at = ?
     WHERE owner = ? AND id = ? AND status = ?`,
  ).bind(targetStatus, effectiveFee, effectiveNet, effectivePaidAt, now, payment.owner, payment.id, payment.status).run();

  if (!updatePay.meta.changes) {
    return { changed: false, status: payment.status, outOfOrder: true };
  }

  const statements = [
    db.prepare(`UPDATE orders SET payment_status = ?, order_status = ?, fees = ?, updated_at = ? WHERE owner = ? AND id = ?`)
      .bind(targetStatus, nextOrderStatus, effectiveFee, now, order.owner, order.id),
    db.prepare(
      `INSERT INTO payment_events (id, owner, payment_id, order_id, event_type, provider_event_id, amount, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind('pev-' + crypto.randomUUID(), payment.owner, payment.id, order.id, 'status_' + targetStatus, providerEventId, payment.amount, JSON.stringify(rawPayload).slice(0, 4000), now),
    db.prepare(
      `INSERT INTO order_status_history (id, owner, order_id, domain, from_status, to_status, reason, actor_type, actor_id, created_at)
       VALUES (?, ?, ?, 'payment', ?, ?, ?, ?, ?, ?)`,
    ).bind('osh-' + crypto.randomUUID(), order.owner, order.id, payment.status, targetStatus, reason || ('Atualização via ' + actor), actor, actor, now),
  ];

  if (nextOrderStatus !== order.order_status) {
    statements.push(db.prepare(
      `INSERT INTO order_status_history (id, owner, order_id, domain, from_status, to_status, reason, actor_type, actor_id, created_at)
       VALUES (?, ?, ?, 'order', ?, ?, ?, ?, ?, ?)`,
    ).bind('osh-' + crypto.randomUUID(), order.owner, order.id, order.order_status, nextOrderStatus, reason || 'Atualização automática de pagamento', actor, actor, now));
  }

  if (targetStatus === 'paid') {
    statements.push(db.prepare(
      `INSERT INTO reconciliations (owner, id, payment_id, order_id, expected_amount, provider_amount, provider_fee, status, notes, checked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?)`,
    ).bind(
      order.owner,
      'rec-' + crypto.randomUUID(),
      payment.id,
      order.id,
      order.total,
      payment.amount,
      effectiveFee,
      order.total === payment.amount ? 'matched' : 'divergent',
      now,
    ));
  }

  await db.batch(statements);

  if (targetStatus === 'paid') {
    await commitOrderReservations(db, order.owner, order.id, actor);
    if (order.customer_email) {
      await sendNotification(db, env, {
        owner: order.owner,
        template: 'payment_confirmed',
        recipient: order.customer_email,
        data: { name: order.customer_name, orderNumber: order.number, totalFormatted: formatBrl(order.total) },
        referenceType: 'order',
        referenceId: order.id,
        idempotencyKey: `pay_confirmed:${order.id}`,
        isDemo,
      });
    }
  } else if (['expired', 'cancelled', 'failed'].includes(targetStatus)) {
    await releaseOrderReservations(db, order.owner, order.id, 'Pagamento ' + targetStatus, actor, targetStatus === 'expired' ? 'expired' : 'released');
    if (targetStatus === 'expired' && order.customer_email) {
      await sendNotification(db, env, {
        owner: order.owner,
        template: 'payment_expired',
        recipient: order.customer_email,
        data: { name: order.customer_name, orderNumber: order.number },
        referenceType: 'order',
        referenceId: order.id,
        idempotencyKey: `pay_expired:${order.id}`,
        isDemo,
      });
    }
  }

  return { changed: true, status: targetStatus, orderStatus: nextOrderStatus };
}

async function verifyWebhookSignature(provider, request, rawBody, parsed, env) {
  if (provider === 'mercadopago') {
    const secret = env?.MP_WEBHOOK_SECRET || '';
    if (!secret) return false;
    const sigHeader = request.headers.get('x-signature') || '';
    const reqId = request.headers.get('x-request-id') || '';
    const parts = Object.fromEntries(sigHeader.split(',').map(p => p.trim().split('=')));
    const ts = parts.ts || '';
    const v1 = parts.v1 || '';
    const dataId = parsed?.data?.id || new URL(request.url).searchParams.get('data.id') || '';
    if (!ts || !v1 || !dataId) return false;
    const ageSeconds = Math.abs(Math.floor(Date.now() / 1000) - Number(ts));
    if (!Number.isFinite(ageSeconds) || ageSeconds > 300) return false;
    const manifest = `id:${dataId};request-id:${reqId};ts:${ts};`;
    const expected = await hmacSha256Hex(secret, manifest);
    return timingSafeEqual(expected, v1);
  }
  if (provider === 'asaas') {
    const token = env?.ASAAS_WEBHOOK_TOKEN || '';
    if (!token) return false;
    const received = request.headers.get('asaas-access-token') || '';
    return timingSafeEqual(token, received);
  }
  if (provider === 'sandbox') {
    if (env?.KORE_ENV === 'production') return false;
    const secret = env?.KORE_SANDBOX_WEBHOOK_SECRET || 'kore-sandbox-webhook-secret';
    const sig = request.headers.get('x-kore-signature') || '';
    const ts = request.headers.get('x-kore-timestamp') || '';
    if (!sig || !ts) return false;
    const ageSeconds = Math.abs(Math.floor(Date.now() / 1000) - Number(ts));
    if (!Number.isFinite(ageSeconds) || ageSeconds > 300) return false;
    const expected = await hmacSha256Hex(secret, `${ts}.${rawBody}`);
    return timingSafeEqual(expected, sig);
  }
  return false;
}

export async function handlePaymentWebhook(request, env, provider) {
  const db = env.DB;
  if (!db) return Response.json({ error: 'Banco indisponível.' }, { status: 503 });
  if (request.method !== 'POST') return Response.json({ error: 'Método inválido.' }, { status: 405 });

  const rawBody = await request.text();
  if (rawBody.length > 65536) return Response.json({ error: 'Payload excedeu o limite.' }, { status: 413 });
  let parsed;
  try { parsed = JSON.parse(rawBody); } catch { return Response.json({ error: 'JSON inválido.' }, { status: 400 }); }

  const validSig = await verifyWebhookSignature(provider, request, rawBody, parsed, env);
  const externalEventId = String(parsed?.id || parsed?.event_id || (provider + ':' + (parsed?.data?.id || parsed?.payment?.id || crypto.randomUUID())));
  const eventType = String(parsed?.type || parsed?.event || parsed?.action || 'payment.update');
  const now = new Date().toISOString();

  if (!validSig) {
    await db.prepare(
      `INSERT INTO webhook_events (id, provider, external_event_id, event_type, signature_valid, status, payload_json, error_message, received_at)
       VALUES (?, ?, ?, ?, 0, 'failed', ?, 'Assinatura ou timestamp inválido', ?)
       ON CONFLICT (provider, external_event_id) DO UPDATE SET attempts = webhook_events.attempts + 1`,
    ).bind('whk-' + crypto.randomUUID(), provider, 'invalid:' + externalEventId + ':' + crypto.randomUUID(), eventType, rawBody.slice(0, 4000), now).run();
    return Response.json({ error: 'Assinatura do webhook inválida.' }, { status: 401 });
  }

  const existing = await db.prepare('SELECT id, status FROM webhook_events WHERE provider = ? AND external_event_id = ?')
    .bind(provider, externalEventId).first();
  if (existing && existing.status === 'processed') {
    return Response.json({ ok: true, deduplicated: true });
  }

  const webhookRowId = existing?.id || ('whk-' + crypto.randomUUID());
  if (!existing) {
    await db.prepare(
      `INSERT INTO webhook_events (id, provider, external_event_id, event_type, signature_valid, status, payload_json, received_at)
       VALUES (?, ?, ?, ?, 1, 'received', ?, ?)`,
    ).bind(webhookRowId, provider, externalEventId, eventType, rawBody.slice(0, 8000), now).run();
  }

  try {
    let providerPaymentId = '';
    let targetStatus = null;
    let feeAmount = null;
    let paidAt = null;

    if (provider === 'mercadopago') {
      providerPaymentId = String(parsed?.data?.id || '');
      if (!providerPaymentId) {
        await db.prepare(`UPDATE webhook_events SET status = 'ignored', processed_at = ? WHERE id = ?`).bind(now, webhookRowId).run();
        return Response.json({ ok: true, ignored: true });
      }
      const cfg = paymentConfig(env);
      if (cfg.provider === 'mercadopago' && cfg.token) {
        const res = await fetch('https://api.mercadopago.com/v1/payments/' + encodeURIComponent(providerPaymentId), {
          headers: { Authorization: 'Bearer ' + cfg.token },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) throw new Error('Mercado Pago GET payment HTTP ' + res.status);
        const mp = await res.json();
        const mpMap = {
          approved: 'paid',
          pending: 'pending',
          in_process: 'processing',
          rejected: 'failed',
          cancelled: 'cancelled',
          refunded: 'refunded',
          charged_back: 'refunded',
        };
        targetStatus = mpMap[mp.status] || null;
        if (Array.isArray(mp.fee_details)) {
          feeAmount = Math.round(mp.fee_details.reduce((acc, f) => acc + Number(f.amount || 0), 0) * 100);
        }
        paidAt = mp.date_approved || null;
      }
    } else if (provider === 'asaas') {
      providerPaymentId = String(parsed?.payment?.id || '');
      const asaasMap = {
        PAYMENT_RECEIVED: 'paid',
        PAYMENT_CONFIRMED: 'paid',
        PAYMENT_OVERDUE: 'expired',
        PAYMENT_DELETED: 'cancelled',
        PAYMENT_REFUNDED: 'refunded',
      };
      targetStatus = asaasMap[parsed?.event] || null;
      if (parsed?.payment?.netValue != null && parsed?.payment?.value != null) {
        feeAmount = Math.max(0, Math.round((Number(parsed.payment.value) - Number(parsed.payment.netValue)) * 100));
      }
    } else if (provider === 'sandbox') {
      providerPaymentId = String(parsed?.providerPaymentId || parsed?.data?.id || '');
      targetStatus = String(parsed?.status || '');
      if (parsed?.feeAmount != null) feeAmount = Number(parsed.feeAmount);
    }

    if (!providerPaymentId || !targetStatus) {
      await db.prepare(`UPDATE webhook_events SET status = 'ignored', processed_at = ? WHERE id = ?`).bind(now, webhookRowId).run();
      return Response.json({ ok: true, ignored: true });
    }

    const payment = await db.prepare('SELECT * FROM payments WHERE provider = ? AND provider_payment_id = ?')
      .bind(provider, providerPaymentId).first();

    if (!payment) {
      await db.prepare(`UPDATE webhook_events SET status = 'ignored', error_message = 'Pagamento não localizado', processed_at = ? WHERE id = ?`)
        .bind(now, webhookRowId).run();
      return Response.json({ ok: true, ignored: true });
    }

    const result = await applyPaymentStatusTransition(db, env, payment, targetStatus, {
      providerEventId: externalEventId,
      feeAmount,
      paidAt,
      reason: `Webhook ${provider} (${eventType})`,
      actor: 'webhook',
      rawPayload: parsed,
    });

    await db.prepare(`UPDATE webhook_events SET status = 'processed', processed_at = ? WHERE id = ?`).bind(now, webhookRowId).run();
    return Response.json({ ok: true, ...result });
  } catch (error) {
    await db.prepare(`UPDATE webhook_events SET status = 'failed', error_message = ?, attempts = attempts + 1 WHERE id = ?`)
      .bind(String(error.message || 'Erro interno').slice(0, 240), webhookRowId).run();
    return Response.json({ error: 'Falha ao processar webhook.' }, { status: 500 });
  }
}

export async function reconcilePayments(db, env, owner) {
  const now = new Date().toISOString();
  const expired = await db.prepare(
    `SELECT * FROM payments WHERE owner = ? AND status IN ('pending', 'processing') AND expires_at IS NOT NULL AND expires_at <= ?`,
  ).bind(owner, now).all();

  let expiredCount = 0;
  for (const pay of expired.results) {
    const res = await applyPaymentStatusTransition(db, env, pay, 'expired', {
      reason: 'Prazo de pagamento expirado na conciliação',
      actor: 'reconciliation',
    });
    if (res.changed) expiredCount++;
  }

  return { expiredCount, checkedAt: now };
}

export async function handleAdminFinance(request, db, env, ctx) {
  const noStore = { 'Cache-Control': 'private, no-store' };
  const url = new URL(request.url);

  if (request.method === 'GET') {
    const [payments, refunds, reconciliations, webhooks] = await db.batch([
      db.prepare(
        `SELECT p.*, o.number AS orderNumber, o.customer_name AS customerName
         FROM payments p JOIN orders o ON o.owner = p.owner AND o.id = p.order_id
         WHERE p.owner = ? ORDER BY p.created_at DESC LIMIT 200`,
      ).bind(ctx.owner),
      db.prepare(
        `SELECT r.*, o.number AS orderNumber FROM refunds r JOIN orders o ON o.owner = r.owner AND o.id = r.order_id
         WHERE r.owner = ? ORDER BY r.created_at DESC LIMIT 100`,
      ).bind(ctx.owner),
      db.prepare(
        `SELECT rec.*, o.number AS orderNumber FROM reconciliations rec JOIN orders o ON o.owner = rec.owner AND o.id = rec.order_id
         WHERE rec.owner = ? ORDER BY rec.checked_at DESC LIMIT 100`,
      ).bind(ctx.owner),
      db.prepare(
        `SELECT id, provider, external_event_id AS externalEventId, event_type AS eventType, signature_valid AS signatureValid,
                status, error_message AS errorMessage, attempts, received_at AS receivedAt, processed_at AS processedAt
         FROM webhook_events ORDER BY received_at DESC LIMIT 80`,
      ),
    ]);
    return Response.json({
      payments: payments.results,
      refunds: refunds.results,
      reconciliations: reconciliations.results,
      webhooks: webhooks.results,
      paymentConfig: { provider: paymentConfig(env, ctx.isDemo).provider, configured: paymentConfig(env, ctx.isDemo).configured },
    }, { headers: noStore });
  }

  if (request.method !== 'POST') throw new InputError('Método indisponível.', 405);
  verifySameOrigin(request);
  const body = await readJsonBody(request, 16384);
  const now = new Date().toISOString();

  if (body.action === 'payment.reconcile') {
    const result = await reconcilePayments(db, env, ctx.owner);
    await recordAudit(db, ctx, 'payment.reconcile', 'reconciliation', ctx.owner, result);
    return Response.json({ ok: true, ...result }, { headers: noStore });
  }

  if (body.action === 'payment.confirmManual') {
    const paymentId = id(body.paymentId);
    const payment = await db.prepare('SELECT * FROM payments WHERE owner = ? AND id = ?').bind(ctx.owner, paymentId).first();
    if (!payment) throw new InputError('Pagamento não encontrado.', 404);
    if (payment.provider !== 'sandbox' && payment.method !== 'manual') {
      throw new InputError('Pagamentos de provedor externo devem ser confirmados pelo webhook ou consulta ao provedor.', 409);
    }
    const res = await applyPaymentStatusTransition(db, env, payment, 'paid', {
      reason: str(body.reason, 'motivo', 200) || 'Confirmação administrativa',
      actor: ctx.userId || ctx.identity,
      isDemo: ctx.isDemo,
    });
    await recordAudit(db, ctx, 'payment.confirmManual', 'payment', paymentId, res);
    return Response.json({ ok: true, ...res }, { headers: noStore });
  }

  if (body.action === 'payment.refund') {
    const paymentId = id(body.paymentId);
    const amount = Number(body.amount);
    const reason = str(body.reason, 'motivo do estorno', 240, true);
    const payment = await db.prepare('SELECT * FROM payments WHERE owner = ? AND id = ?').bind(ctx.owner, paymentId).first();
    if (!payment) throw new InputError('Pagamento não encontrado.', 404);
    if (!['paid', 'partially_refunded'].includes(payment.status)) {
      throw new InputError('Somente pagamentos confirmados podem ser estornados.', 409);
    }
    const refundedSoFar = (await db.prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM refunds WHERE owner = ? AND payment_id = ? AND status = 'completed'`,
    ).bind(ctx.owner, paymentId).first())?.total || 0;
    const maxRefundable = payment.amount - refundedSoFar;
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > maxRefundable) {
      throw new InputError(`Valor de estorno inválido. Disponível para estorno: ${formatBrl(maxRefundable)}.`);
    }

    const cfg = paymentConfig(env, ctx.isDemo);
    let providerRefundId = '';
    if (cfg.provider === 'mercadopago' && cfg.token && payment.provider_payment_id) {
      const res = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(payment.provider_payment_id)}/refunds`, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + cfg.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: Number((amount / 100).toFixed(2)) }),
        signal: AbortSignal.timeout(12000),
      });
      const data = await res.json();
      if (!res.ok) throw new InputError(data.message || 'Falha ao solicitar estorno no Mercado Pago.', 502);
      providerRefundId = String(data.id || '');
    } else if (cfg.provider === 'asaas' && cfg.token && payment.provider_payment_id) {
      const res = await fetch(`${cfg.baseUrl}/v3/payments/${encodeURIComponent(payment.provider_payment_id)}/refund`, {
        method: 'POST',
        headers: { access_token: cfg.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: Number((amount / 100).toFixed(2)), description: reason }),
        signal: AbortSignal.timeout(12000),
      });
      const data = await res.json();
      if (!res.ok) throw new InputError('Falha ao solicitar estorno no Asaas.', 502);
      providerRefundId = String(data.id || '');
    } else {
      providerRefundId = 'rfnd_' + crypto.randomUUID().slice(0, 12);
    }

    const refundId = 'rfd-' + crypto.randomUUID();
    const isTotal = amount === maxRefundable;
    const nextPayStatus = isTotal ? 'refunded' : 'partially_refunded';

    await db.prepare(
      `INSERT INTO refunds (owner, id, order_id, payment_id, provider_refund_id, amount, reason, status, requested_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?)`,
    ).bind(ctx.owner, refundId, payment.order_id, payment.id, providerRefundId, amount, reason, ctx.userId || ctx.identity, now, now).run();

    await applyPaymentStatusTransition(db, env, payment, nextPayStatus, {
      reason: 'Estorno: ' + reason,
      actor: ctx.userId || ctx.identity,
      rawPayload: { refundId, amount, isTotal },
      isDemo: ctx.isDemo,
    });
    await recordAudit(db, ctx, 'payment.refund', 'refund', refundId, { paymentId, amount, isTotal, reason });
    return Response.json({ ok: true, id: refundId, status: nextPayStatus }, { headers: noStore });
  }

  if (body.action === 'reconciliation.resolve') {
    const recId = id(body.reconciliationId);
    const notes = str(body.notes, 'observação', 300, true);
    const res = await db.prepare(
      `UPDATE reconciliations SET status = 'resolved', notes = ?, resolved_by = ?, resolved_at = ?
       WHERE owner = ? AND id = ?`,
    ).bind(notes, ctx.userId || ctx.identity, now, ctx.owner, recId).run();
    if (!res.meta.changes) throw new InputError('Conciliação não encontrada.', 404);
    await recordAudit(db, ctx, 'reconciliation.resolve', 'reconciliation', recId, { notes });
    return Response.json({ ok: true }, { headers: noStore });
  }

  throw new InputError('Ação financeira inválida.');
}
