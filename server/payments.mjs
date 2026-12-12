import { financeReport } from './finance-report.mjs';
import { id, InputError, str } from './input.mjs';
import { hmacSha256Hex, readJsonBody, timingSafeEqual, verifySameOrigin } from './security.mjs';
import { commitOrderReservations, releaseOrderReservations } from './stock.mjs';
import { sendNotification } from './notifications.mjs';
import { recordAudit } from './workspace.mjs';
import { revealSensitive } from './data-protection.mjs';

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
  expired: new Set(['pending', 'paid']),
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
      baseUrl: sandbox ? 'https://api-sandbox.asaas.com' : 'https://api.asaas.com',
      token: env.ASAAS_API_KEY,
      webhookToken: env.ASAAS_WEBHOOK_TOKEN || '',
      // The Asaas card charge path is not implemented yet; expose and accept Pix only.
      supportedMethods: ['pix'],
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

function providerStatus(provider, status) {
  if (provider === 'mercadopago') {
    return ({
      approved: 'paid', pending: 'pending', in_process: 'processing', rejected: 'failed',
      cancelled: 'cancelled', refunded: 'refunded', charged_back: 'chargeback',
    })[status] || null;
  }
  if (provider === 'asaas') {
    return ({
      PENDING: 'pending', CONFIRMED: 'paid', RECEIVED: 'paid',
      AWAITING_RISK_ANALYSIS: 'processing', APPROVED_BY_RISK_ANALYSIS: 'pending',
      REPROVED_BY_RISK_ANALYSIS: 'failed', OVERDUE: 'expired', DELETED: 'cancelled',
      REFUNDED: 'refunded', PARTIALLY_REFUNDED: 'partially_refunded',
      CHARGEBACK_REQUESTED: 'chargeback', CHARGEBACK_DISPUTE: 'chargeback',
    })[status] || null;
  }
  return null;
}

async function fetchProviderPayment(provider, providerPaymentId, env) {
  const cfg = paymentConfig(env);
  if (!cfg.configured || cfg.provider !== provider || provider === 'sandbox') {
    throw new InputError('O provedor não está configurado para consulta financeira.', 503);
  }
  const url = provider === 'mercadopago'
    ? 'https://api.mercadopago.com/v1/payments/' + encodeURIComponent(providerPaymentId)
    : cfg.baseUrl + '/v3/payments/' + encodeURIComponent(providerPaymentId);
  const response = await fetch(url, {
    headers: provider === 'mercadopago'
      ? { Authorization: 'Bearer ' + cfg.token }
      : { access_token: cfg.token },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('provider_http_' + response.status);
  const result = await response.json();
  if (String(result.id || '') !== String(providerPaymentId)) throw new Error('provider_id_mismatch');
  return result;
}

function providerPaymentMatch(provider, remote, payment) {
  const amount = Math.round(Number(provider === 'mercadopago' ? remote.transaction_amount : remote.value) * 100);
  const reference = String(provider === 'mercadopago' ? remote.external_reference : remote.externalReference || '');
  const currencyMatches = provider !== 'mercadopago' || remote.currency_id === 'BRL';
  return {
    matches: reference === payment.order_id && amount === Number(payment.amount) && currencyMatches,
    amount: Number.isFinite(amount) ? amount : -1,
    referenceMatches: reference === payment.order_id,
    currencyMatches,
  };
}

async function recordPaymentDivergence(db, payment, providerAmount, reason, checkedAt) {
  const existing = await db.prepare(
    `SELECT id FROM reconciliations WHERE owner = ? AND payment_id = ? AND status = 'divergent' ORDER BY checked_at DESC LIMIT 1`,
  ).bind(payment.owner, payment.id).first();
  if (existing) {
    await db.prepare(`UPDATE reconciliations SET provider_amount = ?, notes = ?, checked_at = ? WHERE owner = ? AND id = ?`)
      .bind(providerAmount, reason, checkedAt, payment.owner, existing.id).run();
    return;
  }
  await db.prepare(
    `INSERT INTO reconciliations (owner, id, payment_id, order_id, expected_amount, provider_amount, status, notes, checked_at)
     VALUES (?, ?, ?, ?, ?, ?, 'divergent', ?, ?)`,
  ).bind(payment.owner, 'rec-' + crypto.randomUUID(), payment.id, payment.order_id, payment.amount, providerAmount, reason, checkedAt).run();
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
  if (['cancelled','refunded'].includes(order.order_status) || ['refunded','partially_refunded'].includes(order.payment_status)) {
    throw new InputError('Este pedido não admite uma nova cobrança.', 409);
  }
  if (order.payment_status === 'paid') {
    throw new InputError('Este pedido já está pago.', 409);
  }

  const existing = idempotencyKey
    ? await db.prepare('SELECT * FROM payments WHERE owner = ? AND idempotency_key = ?').bind(owner, idempotencyKey).first()
    : null;
  if (existing && existing.order_id !== order.id) throw new InputError('Identificador de pagamento já utilizado.', 409);
  if (existing) return existing;

  const cfg = paymentConfig(env, isDemo);
  if (!cfg.configured) {
    throw new InputError('O provedor de pagamento comercial ainda não está configurado neste ambiente.', 503);
  }
  if (!cfg.supportedMethods.includes(method)) {
    throw new InputError('Esta forma de pagamento ainda não está habilitada para o provedor configurado.', 400);
  }

  const activePayment = await db.prepare(
    `SELECT * FROM payments WHERE owner = ? AND order_id = ? AND status IN ('pending', 'processing')
     ORDER BY created_at DESC LIMIT 1`,
  ).bind(owner, order.id).first();
  if (activePayment) return activePayment;

  const missingReservation = await db.prepare(`SELECT 1 FROM order_items i
    WHERE i.owner=? AND i.order_id=? AND i.fulfillment_source='own_stock' AND i.quantity >
      (SELECT coalesce(sum(r.quantity),0) FROM stock_reservations r WHERE r.owner=i.owner AND
       r.order_id=i.order_id AND r.product_id=i.product_id AND r.status='active' AND r.expires_at>?) LIMIT 1`)
    .bind(owner,order.id,new Date().toISOString()).first();
  if (missingReservation) throw new InputError('Reserva de estoque expirada. Confirme a disponibilidade com a loja.', 409);

  order = {
    ...order,
    customer_name: await revealSensitive(env, 'order:' + owner + ':' + order.id + ':customer_name', order.customer_name),
    customer_cpf: await revealSensitive(env, 'order:' + owner + ':' + order.id + ':customer_cpf', order.customer_cpf),
    customer_phone: await revealSensitive(env, 'order:' + owner + ':' + order.id + ':customer_phone', order.customer_phone),
  };

  const lockToken = crypto.randomUUID();
  const lockNow = new Date().toISOString();
  const lockUntil = new Date(Date.now() + 2 * 60 * 1000).toISOString();
  const lock = await db.prepare(
    `INSERT INTO payment_creation_locks (owner, order_id, lock_token, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (owner, order_id) DO UPDATE SET lock_token = excluded.lock_token,
       expires_at = excluded.expires_at, created_at = excluded.created_at
     WHERE payment_creation_locks.expires_at <= ?`,
  ).bind(owner, order.id, lockToken, lockUntil, lockNow, lockNow).run();
  if (!lock.meta.changes) {
    const racingPayment = await db.prepare(
      `SELECT * FROM payments WHERE owner = ? AND order_id = ? AND status IN ('pending', 'processing')
       ORDER BY created_at DESC LIMIT 1`,
    ).bind(owner, order.id).first();
    if (racingPayment) return racingPayment;
    throw new InputError('A criação da cobrança ainda está em andamento. Tente novamente em instantes.', 409);
  }
  const paymentAfterLock = await db.prepare(
    `SELECT * FROM payments WHERE owner = ? AND order_id = ? AND status IN ('pending', 'processing')
     ORDER BY created_at DESC LIMIT 1`,
  ).bind(owner, order.id).first();
  if (paymentAfterLock) {
    await db.prepare('DELETE FROM payment_creation_locks WHERE owner = ? AND order_id = ? AND lock_token = ?')
      .bind(owner, order.id, lockToken).run();
    return paymentAfterLock;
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
  let remoteTargetStatus = null;
  let remotePaidAt = null;
  let remoteFeeAmount = null;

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
    const lookupUrl = new URL(cfg.baseUrl + '/v3/payments');
    lookupUrl.searchParams.set('externalReference', order.id);
    const lookupResponse = await fetch(lookupUrl, {
      headers: { access_token: cfg.token },
      signal: AbortSignal.timeout(8000),
    });
    if (!lookupResponse.ok) throw new InputError('Não foi possível verificar cobranças anteriores no Asaas. Tente novamente.', 502);
    const lookup = await lookupResponse.json();
    const priorPayments = (Array.isArray(lookup.data) ? lookup.data : []).filter(item => String(item.externalReference || '') === order.id);
    if (priorPayments.length > 1) throw new InputError('Há cobranças anteriores para este pedido no Asaas. Revise-as antes de tentar novamente.', 409);
    if (priorPayments.length === 1) {
      const prior = priorPayments[0];
      const priorAmount = Math.round(Number(prior.value) * 100);
      if (!prior.id || priorAmount !== Number(order.total)) {
        throw new InputError('Uma cobrança anterior no Asaas diverge do valor do pedido. Encaminhe para revisão.', 409);
      }
      const localPrior = await db.prepare('SELECT * FROM payments WHERE owner = ? AND order_id = ? AND provider = ? AND provider_payment_id = ?')
        .bind(owner, order.id, 'asaas', String(prior.id)).first();
      if (localPrior) {
        await db.prepare('DELETE FROM payment_creation_locks WHERE owner = ? AND order_id = ? AND lock_token = ?')
          .bind(owner, order.id, lockToken).run();
        return localPrior;
      }
      providerPaymentId = String(prior.id);
      checkoutUrl = prior.invoiceUrl || '';
      remoteTargetStatus = providerStatus('asaas', String(prior.status || ''));
      if (!remoteTargetStatus) throw new InputError('A cobrança anterior tem um status desconhecido no Asaas. Revise antes de tentar novamente.', 409);
      remotePaidAt = prior.paymentDate || prior.clientPaymentDate || null;
      remoteFeeAmount = prior.value != null && prior.netValue != null
        ? Math.max(0, Math.round((Number(prior.value) - Number(prior.netValue)) * 100)) : null;
      metadata = { asaasStatus: prior.status, recoveredByExternalReference: true };
    } else {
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
    metadata = { asaasStatus: payData.status };
    remoteTargetStatus = providerStatus('asaas', String(payData.status || ''));
    remotePaidAt = payData.paymentDate || payData.clientPaymentDate || null;
    remoteFeeAmount = payData.value != null && payData.netValue != null
      ? Math.max(0, Math.round((Number(payData.value) - Number(payData.netValue)) * 100)) : null;
    }
    if (method === 'pix') {
      const qrRes = await fetch(cfg.baseUrl + '/v3/payments/' + encodeURIComponent(providerPaymentId) + '/pixQrCode', {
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

  await db.prepare('DELETE FROM payment_creation_locks WHERE owner = ? AND order_id = ? AND lock_token = ?')
    .bind(owner, order.id, lockToken).run();
  if (remoteTargetStatus && remoteTargetStatus !== 'pending') {
    const created = await db.prepare('SELECT * FROM payments WHERE owner = ? AND id = ?').bind(owner, paymentId).first();
    await applyPaymentStatusTransition(db, env, created, remoteTargetStatus, {
      feeAmount: remoteFeeAmount,
      paidAt: remotePaidAt,
      reason: 'Status recuperado do Asaas por referência do pedido.',
      actor: 'reconciliation',
      rawPayload: { providerStatus: metadata.asaasStatus || '' },
      isDemo,
    });
  }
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
    if (targetStatus === 'paid' && ['expired','cancelled','failed'].includes(payment.status)) {
      await recordPaymentDivergence(db, payment, payment.amount, 'Aprovação tardia. Revisar pedido e estoque antes da liberação.', now);
    }
    await db.prepare(
      `INSERT INTO payment_events (id, owner, payment_id, order_id, event_type, provider_event_id, amount, payload_json, created_at)
       VALUES (?, ?, ?, ?, 'ignored_out_of_order', ?, ?, ?, ?)`,
    ).bind('pev-' + crypto.randomUUID(), payment.owner, payment.id, payment.order_id, providerEventId, payment.amount, JSON.stringify({ from: payment.status, to: targetStatus, ...rawPayload }), now).run();
    return { changed: false, status: payment.status, outOfOrder: true };
  }

  const order = await db.prepare('SELECT * FROM orders WHERE owner = ? AND id = ?').bind(payment.owner, payment.order_id).first();
  if (!order) throw new InputError('Pedido vinculado ao pagamento não encontrado.', 404);

  order.customer_name = await revealSensitive(env, 'order:' + payment.owner + ':' + order.id + ':customer_name', order.customer_name);
  const effectiveFee = feeAmount != null ? feeAmount : payment.fee_amount;
  const effectiveNet = payment.amount - effectiveFee;
  const effectivePaidAt = targetStatus === 'paid' ? (paidAt || now) : payment.paid_at;

  const missingStock = targetStatus === 'paid' && await db.prepare(`
    SELECT 1 FROM order_items i
    WHERE i.owner=? AND i.order_id=? AND i.fulfillment_source='own_stock'
    AND i.quantity > (SELECT coalesce(sum(r.quantity),0) FROM stock_reservations r
      WHERE r.owner=i.owner AND r.order_id=i.order_id AND r.product_id=i.product_id
      AND r.status='active' AND r.expires_at>?) LIMIT 1`).bind(order.owner,order.id,now).first();
  const review = targetStatus === 'paid' && (missingStock || payment.status === 'expired' ||
    order.order_status !== 'pending_payment' || order.total !== payment.amount);
  let nextOrderStatus = order.order_status;
  if (targetStatus === 'paid' && !review) {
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
    const reconciliationStatus = review ? 'divergent' : 'matched';
    const reconciliationNotes = reconciliationStatus === 'divergent'
      ? 'Revisar pagamento, estado do pedido e reserva antes da expedição.'
      : '';
    statements.push(db.prepare(
      `INSERT INTO reconciliations (owner, id, payment_id, order_id, expected_amount, provider_amount, provider_fee, status, notes, checked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      order.owner,
      'rec-' + crypto.randomUUID(),
      payment.id,
      order.id,
      order.total,
      payment.amount,
      effectiveFee,
      reconciliationStatus,
      reconciliationNotes,
      now,
    ));
  }

  await db.batch(statements);

  if (targetStatus === 'paid' && !review) {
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
    const dataId = String(parsed?.data?.id || new URL(request.url).searchParams.get('data.id') || '');
    if (!ts || !v1 || !dataId) return false;
    const ageSeconds = Math.abs(Math.floor(Date.now() / 1000) - Number(ts));
    if (!Number.isFinite(ageSeconds) || ageSeconds > 300) return false;
    const canonicalId = /^[0-9a-f-]+$/i.test(dataId) ? dataId.toLowerCase() : dataId;
    const manifest = `id:${canonicalId};request-id:${reqId};ts:${ts};`;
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
  const externalEventId = String(parsed?.id || parsed?.event_id || (provider + ':' + (parsed?.data?.id || parsed?.payment?.id || crypto.randomUUID())))
    .replace(/[^\w.:@-]/g, '').slice(0, 160) || provider + ':' + crypto.randomUUID();
  const eventType = String(parsed?.type || parsed?.event || parsed?.action || 'payment.update')
    .replace(/[^\w.:-]/g, '').slice(0, 80) || 'payment.update';
  const now = new Date().toISOString();

  if (!validSig) {
    await db.prepare(
      "INSERT INTO webhook_events (id, provider, external_event_id, event_type, signature_valid, status, payload_json, error_message, received_at) " +
      "VALUES (?, ?, ?, ?, 0, 'failed', '{}', 'Invalid signature or timestamp', ?) " +
      "ON CONFLICT (provider, external_event_id) DO UPDATE SET attempts = webhook_events.attempts + 1",
    ).bind('whk-' + crypto.randomUUID(), provider, 'invalid:' + crypto.randomUUID(), eventType, now).run();
    return Response.json({ error: 'Assinatura do webhook inválida.' }, { status: 401 });
  }

  const existing = await db.prepare('SELECT id, status FROM webhook_events WHERE provider = ? AND external_event_id = ?')
    .bind(provider, externalEventId).first();
  if (existing?.status === 'processed') return Response.json({ ok: true, deduplicated: true });

  const webhookRowId = existing?.id || 'whk-' + crypto.randomUUID();
  if (!existing) {
    await db.prepare(
      "INSERT INTO webhook_events (id, provider, external_event_id, event_type, signature_valid, status, payload_json, received_at) " +
      "VALUES (?, ?, ?, ?, 1, 'received', '{}', ?)",
    ).bind(webhookRowId, provider, externalEventId, eventType, now).run();
  }

  try {
    const providerPaymentId = String(provider === 'asaas'
      ? parsed?.payment?.id || ''
      : parsed?.data?.id || parsed?.providerPaymentId || '');
    if (!providerPaymentId) {
      await db.prepare('UPDATE webhook_events SET status = ?, processed_at = ? WHERE id = ?')
        .bind('ignored', now, webhookRowId).run();
      return Response.json({ ok: true, ignored: true });
    }

    let payment;
    let remote;
    if (provider === 'sandbox') {
      if (env.KORE_ENV === 'production') throw new InputError('Webhook sandbox indisponível em produção.', 401);
      payment = await db.prepare('SELECT * FROM payments WHERE provider = ? AND provider_payment_id = ?')
        .bind(provider, providerPaymentId).first();
      remote = { id: providerPaymentId, status: String(parsed?.status || ''), fee: Number(parsed?.feeAmount || 0) };
    } else {
      remote = await fetchProviderPayment(provider, providerPaymentId, env);
      payment = await db.prepare('SELECT * FROM payments WHERE provider = ? AND provider_payment_id = ?')
        .bind(provider, providerPaymentId).first();
      if (!payment && provider === 'mercadopago' && remote.external_reference) {
        payment = await db.prepare('SELECT * FROM payments WHERE provider = ? AND order_id = ? ORDER BY created_at DESC LIMIT 1')
          .bind(provider, String(remote.external_reference)).first();
      }
    }

    if (!payment) {
      await db.prepare('UPDATE webhook_events SET status = ?, error_message = ?, processed_at = ? WHERE id = ?')
        .bind('ignored', 'Payment not located', now, webhookRowId).run();
      return Response.json({ ok: true, ignored: true });
    }
    await db.prepare('UPDATE webhook_events SET owner = ?, payment_id = ?, payload_json = ? WHERE id = ?')
      .bind(payment.owner, payment.id, JSON.stringify({ providerPaymentId }), webhookRowId).run();

    const match = provider === 'sandbox' ? { matches: true, amount: payment.amount } : providerPaymentMatch(provider, remote, payment);
    if (!match.matches) {
      await recordPaymentDivergence(db, payment, match.amount, 'Divergência de referência, valor ou moeda no provedor.', now);
      await db.prepare('UPDATE webhook_events SET status = ?, error_message = ?, processed_at = ? WHERE id = ?')
        .bind('processed', 'Divergência encaminhada para revisão', now, webhookRowId).run();
      return Response.json({ ok: true, divergent: true });
    }

    if (provider === 'mercadopago' && payment.provider_payment_id !== providerPaymentId) {
      await db.prepare('UPDATE payments SET provider_payment_id = ?, updated_at = ? WHERE owner = ? AND id = ?')
        .bind(providerPaymentId, now, payment.owner, payment.id).run();
      payment.provider_payment_id = providerPaymentId;
    }

    const targetStatus = provider === 'sandbox' ? remote.status : providerStatus(provider, remote.status);
    if (targetStatus === 'chargeback') {
      await recordPaymentDivergence(db, payment, match.amount, 'Provedor reportou contestação ou chargeback; revisão manual necessária.', now);
      await db.prepare('UPDATE webhook_events SET status = ?, error_message = ?, processed_at = ? WHERE id = ?')
        .bind('processed', 'Chargeback encaminhado para revisão', now, webhookRowId).run();
      return Response.json({ ok: true, divergent: true });
    }
    if (!targetStatus) {
      await db.prepare('UPDATE webhook_events SET status = ?, processed_at = ? WHERE id = ?')
        .bind('ignored', now, webhookRowId).run();
      return Response.json({ ok: true, ignored: true });
    }

    const feeAmount = provider === 'sandbox'
      ? remote.fee
      : provider === 'mercadopago'
        ? Math.round((remote.fee_details || []).reduce((sum, item) => sum + Number(item.amount || 0), 0) * 100)
        : remote.value != null && remote.netValue != null
          ? Math.max(0, Math.round((Number(remote.value) - Number(remote.netValue)) * 100))
          : null;
    const result = await applyPaymentStatusTransition(db, env, payment, targetStatus, {
      providerEventId: externalEventId,
      feeAmount,
      paidAt: provider === 'mercadopago' ? remote.date_approved || null : null,
      reason: 'Webhook ' + provider + ' (' + eventType + ')',
      actor: 'webhook',
      rawPayload: { providerStatus: remote.status },
    });
    await db.prepare('UPDATE webhook_events SET status = ?, processed_at = ? WHERE id = ?')
      .bind('processed', now, webhookRowId).run();
    return Response.json({ ok: true, ...result });
  } catch (error) {
    const safeError = error.message === 'provider_id_mismatch'
      ? 'Provider ID mismatch'
      : 'Provider lookup or payment processing failed';
    await db.prepare('UPDATE webhook_events SET status = ?, error_message = ?, attempts = attempts + 1 WHERE id = ?')
      .bind('failed', safeError, webhookRowId).run();
    return Response.json({ error: 'Falha ao processar webhook.' }, { status: 500 });
  }
}
export async function reconcilePayments(db, env, owner) {
  const now = new Date().toISOString();
  const cfg = paymentConfig(env);
  if (!owner || !cfg.configured || cfg.provider === 'sandbox') {
    return { checkedCount: 0, changedCount: 0, divergentCount: 0, failureCount: 0, unavailable: true, checkedAt: now };
  }

  const candidates = await db.prepare(
    "SELECT * FROM payments WHERE owner = ? AND provider = ? AND status IN ('pending', 'processing') " +
    'AND COALESCE(next_reconciliation_at, created_at) <= ? ' +
    'ORDER BY COALESCE(next_reconciliation_at, created_at) ASC LIMIT 50',
  ).bind(owner, cfg.provider, now).all();
  let checkedCount = 0;
  let changedCount = 0;
  let divergentCount = 0;
  let failureCount = 0;

  for (const payment of candidates.results) {
    const lease = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const claim = await db.prepare(
      'UPDATE payments SET reconciliation_attempts = reconciliation_attempts + 1, next_reconciliation_at = ? ' +
      "WHERE owner = ? AND id = ? AND status IN ('pending', 'processing') " +
      'AND COALESCE(next_reconciliation_at, created_at) <= ?',
    ).bind(lease, owner, payment.id, now).run();
    if (!claim.meta.changes) continue;
    const attempts = Number(payment.reconciliation_attempts || 0) + 1;
    checkedCount++;

    try {
      const remote = await fetchProviderPayment(payment.provider, payment.provider_payment_id, env);
      const match = providerPaymentMatch(payment.provider, remote, payment);
      if (!match.matches) {
        await recordPaymentDivergence(db, payment, match.amount, 'Divergência de referência, valor ou moeda na conciliação.', now);
        await db.prepare('UPDATE payments SET next_reconciliation_at = ? WHERE owner = ? AND id = ?')
          .bind(new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(), owner, payment.id).run();
        divergentCount++;
        continue;
      }

      const targetStatus = providerStatus(payment.provider, remote.status);
      if (targetStatus === 'chargeback') {
        await recordPaymentDivergence(db, payment, match.amount, 'Provedor reporta chargeback; revisão manual necessária.', now);
        await db.prepare('UPDATE payments SET next_reconciliation_at = ? WHERE owner = ? AND id = ?')
          .bind(new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(), owner, payment.id).run();
        divergentCount++;
        continue;
      }

      if (targetStatus) {
        const feeAmount = payment.provider === 'mercadopago'
          ? Math.round((remote.fee_details || []).reduce((sum, item) => sum + Number(item.amount || 0), 0) * 100)
          : remote.value != null && remote.netValue != null
            ? Math.max(0, Math.round((Number(remote.value) - Number(remote.netValue)) * 100))
            : null;
        const result = await applyPaymentStatusTransition(db, env, payment, targetStatus, {
          feeAmount,
          paidAt: payment.provider === 'mercadopago' ? remote.date_approved || null : null,
          reason: 'Conciliação autenticada com o provedor',
          actor: 'reconciliation',
          rawPayload: { providerStatus: remote.status },
        });
        if (result.changed) changedCount++;
        if (result.outOfOrder) divergentCount++;
      } else {
        await db.prepare(
          'INSERT INTO payment_events (id, owner, payment_id, order_id, event_type, amount, payload_json, created_at) ' +
          "VALUES (?, ?, ?, ?, 'reconciliation_unmapped_status', ?, ?, ?)",
        ).bind('pev-' + crypto.randomUUID(), owner, payment.id, payment.order_id, payment.amount,
          JSON.stringify({ providerStatus: String(remote.status || '').slice(0, 80) }), now).run();
      }

      await db.prepare(
        'UPDATE payments SET reconciliation_attempts = 0, next_reconciliation_at = ? ' +
        "WHERE owner = ? AND id = ? AND status IN ('pending', 'processing')",
      ).bind(new Date(Date.now() + 15 * 60 * 1000).toISOString(), owner, payment.id).run();
    } catch {
      failureCount++;
      const retryMinutes = Math.min(360, 5 * (2 ** Math.min(attempts - 1, 6)));
      await db.prepare('UPDATE payments SET next_reconciliation_at = ? WHERE owner = ? AND id = ?')
        .bind(new Date(Date.now() + retryMinutes * 60 * 1000).toISOString(), owner, payment.id).run();
    }
  }
  return { checkedCount, changedCount, divergentCount, failureCount, checkedAt: now };
}
export async function handleAdminFinance(request, db, env, ctx) {
  const noStore = { 'Cache-Control': 'private, no-store' };
  const url = new URL(request.url);

  if (request.method === 'GET') {
    const report = await financeReport(db, env, ctx.owner, url.searchParams);
    const [refunds, reconciliations, webhooks] = await db.batch([
      db.prepare(
        `SELECT r.*, o.number AS orderNumber FROM refunds r JOIN orders o ON o.owner = r.owner AND o.id = r.order_id
         WHERE r.owner = ? ORDER BY (r.status='pending') DESC, r.created_at DESC LIMIT 100`,
      ).bind(ctx.owner),
      db.prepare(
        `SELECT rec.*, o.number AS orderNumber FROM reconciliations rec JOIN orders o ON o.owner = rec.owner AND o.id = rec.order_id
         WHERE rec.owner = ? ORDER BY rec.checked_at DESC LIMIT 100`,
      ).bind(ctx.owner),
      db.prepare(
        `SELECT id, provider, external_event_id AS externalEventId, event_type AS eventType, signature_valid AS signatureValid,
                status, error_message AS errorMessage, attempts, received_at AS receivedAt, processed_at AS processedAt
         FROM webhook_events WHERE owner = ? ORDER BY received_at DESC LIMIT 80`,
      ).bind(ctx.owner),
    ]);
    return Response.json({
      ...report,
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

  if (body.action === 'refund.review') {
    const refundId = id(body.refundId);
    const reference = str(body.reference, 'protocolo do provedor', 100, true);
    if (!['failed','completed'].includes(body.outcome) || reference.length < 5 || body.confirmed !== true)
      throw new InputError('Confira o resultado e informe o protocolo do provedor.');
    const row = await db.prepare(`SELECT r.*, p.amount AS original, p.status AS paymentStatus
      FROM refunds r JOIN payments p ON p.owner=r.owner AND p.id=r.payment_id
      WHERE r.owner=? AND r.id=? AND r.status='pending' AND r.created_at<=?`)
      .bind(ctx.owner,refundId,new Date(Date.now()-120000).toISOString()).first();
    if (!row) throw new InputError('Estorno já revisado ou ainda em processamento. Aguarde dois minutos.',409);
    if (body.outcome === 'failed' && row.paymentStatus === 'refunded')
      throw new InputError('O provedor já confirmou o estorno integral.',409);
    const claimed = await db.prepare(`UPDATE refunds SET status=?,provider_refund_id=?,updated_at=?
      WHERE owner=? AND id=? AND status='pending' AND NOT EXISTS
      (SELECT 1 FROM refunds WHERE owner=? AND payment_id=? AND provider_refund_id=? AND id<>?)`)
      .bind(body.outcome,reference,now,ctx.owner,refundId,ctx.owner,row.payment_id,reference,refundId).run();
    if (!claimed.meta.changes) throw new InputError('Protocolo já utilizado ou revisão concluída.',409);
    await recordAudit(db,ctx,'refund.review','refund',refundId,{ outcome:body.outcome,reference });
    if (body.outcome === 'completed') {
      const payment = await db.prepare('SELECT * FROM payments WHERE owner=? AND id=?').bind(ctx.owner,row.payment_id).first();
      const { total } = await db.prepare("SELECT sum(amount) AS total FROM refunds WHERE owner=? AND payment_id=? AND status='completed'")
        .bind(ctx.owner,row.payment_id).first();
      if (payment.status !== 'refunded') await applyPaymentStatusTransition(db,env,payment,
        total >= payment.amount ? 'refunded' : 'partially_refunded',
        { actor: ctx.userId || ctx.identity, reason:'Conferência de estorno no provedor', rawPayload:{refundId} });
    }
    return Response.json({ok:true},{headers:noStore});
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
    const simulated = payment.provider === 'sandbox' && cfg.provider === 'sandbox' && env.KORE_ENV !== 'production';
    if (!simulated && (!['mercadopago','asaas'].includes(payment.provider) ||
        cfg.provider !== payment.provider || !cfg.token || !payment.provider_payment_id)) {
      throw new InputError('Configure o provedor original antes de solicitar um estorno.', 409);
    }
    const refundId = 'rfd-' + id(body.requestId);
    // Reserve the refundable balance before contacting the provider. An ambiguous
    // result stays pending for reconciliation instead of initiating a second refund.
    const claim = await db.prepare(`
      INSERT INTO refunds (owner,id,order_id,payment_id,amount,reason,status,requested_by,created_at,updated_at)
      SELECT owner,?,order_id,id,?,?,'pending',?,?,? FROM payments p
      WHERE owner=? AND id=? AND status IN ('paid','partially_refunded')
        AND NOT EXISTS (SELECT 1 FROM refunds WHERE owner=p.owner AND payment_id=p.id AND status='pending')
        AND (SELECT coalesce(sum(amount),0) FROM refunds WHERE owner=p.owner AND payment_id=p.id AND status='completed')=?
      ON CONFLICT(owner,id) DO NOTHING`).bind(refundId,amount,reason,ctx.userId || ctx.identity,now,now,
        ctx.owner,paymentId,refundedSoFar).run();
    if (!claim.meta.changes) throw new InputError('Confira os estornos existentes antes de repetir a operação.', 409);
    let providerRefundId = '';
    if (cfg.provider === 'mercadopago' && cfg.token && payment.provider_payment_id) {
      const res = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(payment.provider_payment_id)}/refunds`, {
        method: 'POST',
        headers: { 'X-Idempotency-Key': refundId, Authorization: 'Bearer ' + cfg.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: Number((amount / 100).toFixed(2)) }),
        signal: AbortSignal.timeout(12000),
      });
      const data = await res.json();
      if (!res.ok || data.status !== 'approved' || !data.id) throw new InputError('Estorno pendente de conferência no Mercado Pago.', 502);
      providerRefundId = String(data.id || '');
    } else if (cfg.provider === 'asaas' && cfg.token && payment.provider_payment_id) {
      const res = await fetch(`${cfg.baseUrl}/v3/payments/${encodeURIComponent(payment.provider_payment_id)}/refund`, {
        method: 'POST',
        headers: { access_token: cfg.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: Number((amount / 100).toFixed(2)), description: reason }),
        signal: AbortSignal.timeout(12000),
      });
      const data = await res.json();
      if (!res.ok || !['REFUNDED','PARTIALLY_REFUNDED'].includes(data.status)) throw new InputError('Estorno pendente de conferência no Asaas.', 502);
      providerRefundId = String(data.id || '');
    } else {
      providerRefundId = 'rfnd_' + crypto.randomUUID().slice(0, 12);
    }


    const isTotal = amount === maxRefundable;
    const nextPayStatus = isTotal ? 'refunded' : 'partially_refunded';

    await db.prepare("UPDATE refunds SET status='completed', provider_refund_id=?, updated_at=? WHERE owner=? AND id=? AND status='pending'")
      .bind(providerRefundId,new Date().toISOString(),ctx.owner,refundId).run();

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
