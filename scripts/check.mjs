import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { financials } from '../client/model.mjs';
import { shiftDay, today } from '../server/dates.mjs';
import { localDatabase } from './local-db.mjs';
import { guessColumns, previewQuotes, readQuotesFile } from '../client/spreadsheet.mjs';
import { sendNotification } from '../server/notifications.mjs';
import { createPaymentCharge, handlePaymentWebhook, paymentConfig, reconcilePayments } from '../server/payments.mjs';
import { hashPassword, hmacSha256Hex, passwordNeedsUpgrade, sha256Hex, verifyPassword } from '../server/security.mjs';
import { protectSensitive, revealSensitive } from '../server/data-protection.mjs';
import { protectWorkspacePersonalData } from '../server/data-migration.mjs';
import { quoteShipping } from '../server/logistics.mjs';
import { validCronExpression } from './build.mjs';

const worker = (await import('../dist/server/index.js')).default;
const cloudflare = (await import('../dist/server/cloudflare.js')).default;
const publicDemo = (await import('../dist/server/public-demo.js')).default;
const scratch = mkdtempSync(join(tmpdir(), 'kore-check-'));
const filename = join(scratch, 'check.sqlite');
let db = localDatabase(filename);
const objects = new Map();
const imageBucket = {
  async put(key, value) { objects.set(key, new Uint8Array(value)); },
  async get(key) { const value = objects.get(key); return value ? { body: new Response(value).body } : null; },
  async delete(key) { objects.delete(key); },
};
const storeOwner = JSON.stringify(['tester', 'live']);
const dataKeyBytes = new Uint8Array(32).fill(19);
let dataKeyBinary = '';
for (const byte of dataKeyBytes) dataKeyBinary += String.fromCharCode(byte);
const testDataEnv = { KORE_DATA_ACTIVE_KEY_ID: 'test-key', KORE_DATA_KEYS: JSON.stringify({ 'test-key': btoa(dataKeyBinary) }) };
const publicEnv = () => ({ DB: db, KORE_STORE_OWNER: storeOwner, PRODUCT_IMAGES: imageBucket, KORE_WHATSAPP_PHONE: '+5511999999999', ...testDataEnv });

async function request(path, { user = 'tester', body, status = 200, config = {} } = {}) {
  const headers = new Headers();
  if (user) headers.set('oai-authenticated-user-id', user);
  if (body) headers.set('content-type', 'application/json');
  const response = await worker.fetch(new Request('https://check.sites.test' + path, {
    method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined,
  }), { ...publicEnv(), ...config, DB: db });
  const payload = await response.json();
  if (status != null) assert.equal(response.status, status, JSON.stringify(payload));
  return payload;
}

async function publicRequest(path, { status = 200, method = 'GET', headers = {}, body, env = publicEnv() } = {}) {
  const response = await worker.fetch(new Request('https://loja.kore.test' + path, { method, headers, body }), env);
  const payload = response.headers.get('content-type')?.includes('application/json') ? await response.json() : await response.text();
  assert.equal(response.status, status, typeof payload === 'string' ? payload : JSON.stringify(payload));
  return { response, payload };
}

async function storeRequest(path, { status = 200, method = 'GET', body, cookie = '', csrf = '', env = {} } = {}) {
  const headers = new Headers({ origin: 'https://loja.kore.test' });
  if (body != null) headers.set('content-type', 'application/json');
  if (cookie) headers.set('cookie', cookie);
  if (csrf) headers.set('x-csrf-token', csrf);
  const response = await worker.fetch(new Request('https://loja.kore.test' + path, {
    method, headers, body: body == null ? undefined : JSON.stringify(body),
  }), { ...publicEnv(), KORE_STORE_ORIGIN: 'https://loja.kore.test', ...env, DB: db });
  const payload = await response.json();
  if (status != null) assert.equal(response.status, status, JSON.stringify(payload));
  return { response, payload };
}

const write = (action, data, requestId, status) =>
  request('/api/workspace?mode=live', { body: { action, data, requestId }, status });

try {
  assert.equal(validCronExpression('*/15 * * * *'), true);
  assert.equal(validCronExpression('61 * * * *'), false);
  assert.equal(validCronExpression('*/0 * * * *'), false);
  const asaasMethods = await publicRequest('/api/store/payment-methods', {
    env: { ...publicEnv(), KORE_ENV: 'production', KORE_PAYMENT_PROVIDER: 'asaas', ASAAS_API_KEY: 'test-key', ASAAS_ENV: 'sandbox' },
  });
  assert.deepEqual(asaasMethods.payload.supportedMethods, ['pix']);

  const protectedValue = await protectSensitive(testDataEnv, 'test:cpf', '123.456.789-00');
  assert.match(protectedValue, /^kore\.enc\.v1\.test-key\./);
  assert.equal(protectedValue.includes('123.456.789-00'), false);
  assert.equal(await revealSensitive(testDataEnv, 'test:cpf', protectedValue), '123.456.789-00');
  await assert.rejects(() => revealSensitive(testDataEnv, 'different:context', protectedValue));
  await assert.rejects(() => revealSensitive({ KORE_ENV: 'production' }, 'legacy:cpf', '123.456.789-00'));

  const migrationNow = new Date().toISOString();
  await db.prepare(`INSERT INTO customers (owner, id, name, email, password_hash, password_salt, created_at, updated_at)
    VALUES (?, 'customer-migration-test', 'Nome Legado', 'migration@test.invalid', 'hash', 'salt', ?, ?)`)
    .bind(storeOwner, migrationNow, migrationNow).run();
  await db.prepare(`INSERT INTO customer_addresses (owner, id, customer_id, label, recipient_name, zipcode, street, number, district, city, state, created_at, updated_at)
    VALUES (?, 'address-migration-test', 'customer-migration-test', 'Casa', 'Nome Legado', '01001000', 'Rua Legada', '10', 'Centro', 'Sao Paulo', 'SP', ?, ?)`)
    .bind(storeOwner, migrationNow, migrationNow).run();
  const migration = await protectWorkspacePersonalData(db, testDataEnv, storeOwner, 20);
  assert.equal(migration.processed.customers, 1);
  assert.equal(migration.processed.customer_addresses, 1);
  const protectedCustomer = await db.prepare("SELECT name FROM customers WHERE id = 'customer-migration-test'").first();
  const protectedAddress = await db.prepare("SELECT street FROM customer_addresses WHERE id = 'address-migration-test'").first();
  assert.equal(await revealSensitive(testDataEnv, 'customer:' + storeOwner + ':customer-migration-test:name', protectedCustomer.name), 'Nome Legado');
  assert.equal(await revealSensitive(testDataEnv, 'address:' + storeOwner + ':customer-migration-test:address-migration-test:street', protectedAddress.street), 'Rua Legada');

  const originalStoreFetch = globalThis.fetch;
  const deliveredMail = [];
  globalThis.fetch = async (_url, options = {}) => {
    const message = JSON.parse(options.body || '{}');
    deliveredMail.push(message.text || '');
    return Response.json({ id: 'mock-email' }, { status: 200 });
  };
  const emailEnv = { KORE_ENV: 'development', RESEND_API_KEY: 'test-resend-key', KORE_EMAIL_FROM: 'KORE <noreply@example.test>' };
  let customerCookie = '';
  let customerCsrf = '';
  try {
    const registered = await storeRequest('/api/store/auth/register', { method: 'POST', status: 201, env: emailEnv, body: {
      name: 'Cliente Seguro', email: 'cliente.seguro@example.test', cpf: '529.982.247-25', phone: '11987654321',
      password: 'Senha-Forte-Local-2026!', privacyAccepted: true,
    } });
    customerCookie = registered.response.headers.get('set-cookie').match(/kore_customer_session=([^;,]+)/)?.[0] || '';
    customerCsrf = registered.payload.csrfToken;
    assert.ok(customerCookie);
    const customerId = registered.payload.customer.id;
    const customerStored = await db.prepare('SELECT name, cpf, phone FROM customers WHERE owner = ? AND id = ?').bind(storeOwner, customerId).first();
    for (const column of ['name', 'cpf', 'phone']) assert.match(customerStored[column], /^kore\.enc\.v1\./);
    const verifyToken = deliveredMail.at(-1).match(/verify=([a-f0-9]{64})/)?.[1];
    assert.ok(verifyToken);
    const verifyAttempts = await Promise.all([
      storeRequest('/api/store/auth/verify-email', { method: 'POST', status: null, env: emailEnv, body: { token: verifyToken } }),
      storeRequest('/api/store/auth/verify-email', { method: 'POST', status: null, env: emailEnv, body: { token: verifyToken } }),
    ]);
    assert.deepEqual(verifyAttempts.map(attempt => attempt.response.status).sort(), [200, 400]);
    const account = await storeRequest('/api/store/auth/me', { cookie: customerCookie, env: emailEnv });
    assert.equal(account.payload.customer.name, 'Cliente Seguro');
    assert.equal(account.payload.customer.emailVerified, true);

    await storeRequest('/api/store/account/addresses', { method: 'POST', cookie: customerCookie, csrf: customerCsrf, env: emailEnv, body: {
      label: 'Casa', recipientName: 'Cliente Seguro', zipcode: '01001-000', street: 'Rua Segura', number: '10',
      complement: '', district: 'Centro', city: 'Sao Paulo', state: 'SP', isDefault: true,
    } });
    const addressRow = await db.prepare('SELECT id, street FROM customer_addresses WHERE customer_id = ?').bind(account.payload.customer.id).first();
    assert.match(addressRow.street, /^kore\.enc\.v1\./);
    const addressList = await storeRequest('/api/store/account/addresses', { cookie: customerCookie, env: emailEnv });
    assert.equal(addressList.payload.addresses[0].street, 'Rua Segura');
    await storeRequest('/api/store/account/profile', { method: 'POST', cookie: customerCookie, csrf: customerCsrf, env: emailEnv, body: {
      name: 'Cliente Atualizado', cpf: '529.982.247-25', phone: '11987654321', marketingConsent: false,
    } });
    const exported = await storeRequest('/api/store/account/privacy-export', { cookie: customerCookie, env: emailEnv });
    assert.equal(exported.payload.profile.name, 'Cliente Atualizado');
    assert.equal(exported.payload.addresses[0].street, 'Rua Segura');

    await storeRequest('/api/store/auth/forgot-password', { method: 'POST', env: emailEnv, body: { email: 'cliente.seguro@example.test' } });
    const resetToken = deliveredMail.at(-1).match(/reset=([a-f0-9]{64})/)?.[1];
    assert.ok(resetToken);
    const storedReset = await db.prepare("SELECT token_hash FROM customer_tokens WHERE purpose = 'reset_password' AND customer_id = ? ORDER BY created_at DESC LIMIT 1")
      .bind(account.payload.customer.id).first();
    assert.equal(storedReset.token_hash, await sha256Hex(resetToken));
    const resetAttempts = await Promise.all([
      storeRequest('/api/store/auth/reset-password', { method: 'POST', status: null, env: emailEnv, body: { token: resetToken, password: 'Outra-Senha-Forte-2026!' } }),
      storeRequest('/api/store/auth/reset-password', { method: 'POST', status: null, env: emailEnv, body: { token: resetToken, password: 'Outra-Senha-Forte-2026!' } }),
    ]);
    assert.deepEqual(resetAttempts.map(attempt => attempt.response.status).sort(), [200, 400]);
    assert.equal((await storeRequest('/api/store/auth/me', { cookie: customerCookie, env: emailEnv })).payload.customer, null);
    const privateNotifications = await db.prepare("SELECT body_preview, error_message FROM notifications WHERE reference_id = ? OR reference_id = ?")
      .bind(account.payload.customer.id, 'customer-test').all();
    assert.equal(JSON.stringify(privateNotifications.results).includes(verifyToken), false);
    assert.equal(JSON.stringify(privateNotifications.results).includes(resetToken), false);
  } finally { globalThis.fetch = originalStoreFetch; }

  let deliveryAttempts = 0;
  globalThis.fetch = async () => {
    deliveryAttempts++;
    if (deliveryAttempts === 1) throw new Error('https://mailer.invalid/reset?token=do-not-log customer@example.test');
    return Response.json({ id: 'mock-retry' });
  };
  try {
    const retryData = {
      owner: storeOwner, template: 'reset_password', recipient: 'customer@example.test',
      data: { name: 'Cliente', resetUrl: 'https://loja.kore.test/conta#reset=secret-reset-token' },
      referenceType: 'customer', referenceId: 'retry-notification-test', idempotencyKey: 'retry-notification-test',
    };
    const failedDelivery = await sendNotification(db, emailEnv, retryData);
    assert.equal(failedDelivery.status, 'failed');
    const failedRow = await db.prepare('SELECT error_message AS error, body_preview AS preview, next_attempt_at AS nextAttempt FROM notifications WHERE idempotency_key = ?')
      .bind('retry-notification-test').first();
    assert.equal(failedRow.error.includes('do-not-log'), false);
    assert.equal(failedRow.preview.includes('secret-reset-token'), false);
    assert.ok(failedRow.nextAttempt);
    await db.prepare('UPDATE notifications SET next_attempt_at = ? WHERE idempotency_key = ?').bind(new Date().toISOString(), 'retry-notification-test').run();
    const retriedDelivery = await sendNotification(db, emailEnv, retryData);
    assert.equal(retriedDelivery.status, 'sent');
    assert.equal(retriedDelivery.attempts, 2);
    const adminFeed = await request('/api/workspace');
    assert.equal(JSON.stringify(adminFeed.notifications).includes('secret-reset-token'), false);
  } finally { globalThis.fetch = originalStoreFetch; }

  const logisticsFetchOriginal = globalThis.fetch;
  let logisticsCalled = false;
  globalThis.fetch = async () => { logisticsCalled = true; throw new Error('Unexpected carrier request'); };
  try {
    const missingPackageData = await quoteShipping({
      KORE_ENV: 'development', MELHOR_ENVIO_TOKEN: 'test-token', MELHOR_ENVIO_ENV: 'sandbox', KORE_ORIGIN_CEP: '01001000',
    }, { zipcode: '20040002', items: [{ sku: 'SKU-1', quantity: 1, unitPrice: 2500 }], hasSupplierItems: false });
    assert.equal(logisticsCalled, false);
    assert.equal(missingPackageData.options.some(option => option.id === 'manual-quote'), true);
    assert.equal(missingPackageData.options.some(option => option.estimatedDays != null), false);
  } finally { globalThis.fetch = logisticsFetchOriginal; }

  const asaasOrderId = 'order-asaas-recovery-test';
  const asaasOrderName = await protectSensitive(testDataEnv, 'order:' + storeOwner + ':' + asaasOrderId + ':customer_name', 'Cliente de teste');
  const asaasOrderCpf = await protectSensitive(testDataEnv, 'order:' + storeOwner + ':' + asaasOrderId + ':customer_cpf', '');
  const asaasOrderPhone = await protectSensitive(testDataEnv, 'order:' + storeOwner + ':' + asaasOrderId + ':customer_phone', '');
  await db.prepare(`INSERT INTO orders (owner, id, number, customer_name, customer_cpf, customer_phone, order_status, payment_status, subtotal, total, payment_method, ordered_day, created_at, updated_at)
    VALUES (?, ?, 'K-ASAAS-RECOVERY', ?, ?, ?, 'pending_payment', 'pending', 6200, 6200, 'pix', ?, ?, ?)`)
    .bind(storeOwner, asaasOrderId, asaasOrderName, asaasOrderCpf, asaasOrderPhone, migrationNow.slice(0, 10), migrationNow, migrationNow).run();
  const asaasConfig = paymentConfig({ KORE_ENV: 'production', KORE_PAYMENT_PROVIDER: 'asaas', ASAAS_API_KEY: 'test-key', ASAAS_ENV: 'sandbox' });
  assert.equal(asaasConfig.baseUrl, 'https://api-sandbox.asaas.com');
  const asaasFetchOriginal = globalThis.fetch;
  const asaasCalls = [];
  globalThis.fetch = async (url, options = {}) => {
    const parsed = new URL(String(url));
    asaasCalls.push({ url: parsed, method: options.method || 'GET' });
    if (parsed.pathname === '/v3/payments' && parsed.searchParams.get('externalReference') === asaasOrderId) {
      return Response.json({ data: [{ id: 'pay_asaas_existing', externalReference: asaasOrderId, value: 62, netValue: 61.4, status: 'PENDING', invoiceUrl: 'https://asaas.test/pay/existing' }] });
    }
    if (parsed.pathname === '/v3/payments/pay_asaas_existing/pixQrCode') {
      return Response.json({ payload: 'pix-existing', encodedImage: 'cXItZXhpc3Rpbmc=' });
    }
    throw new Error('Unexpected Asaas request: ' + parsed.href);
  };
  try {
    await assert.rejects(() => createPaymentCharge(db, {
      ...testDataEnv, KORE_ENV: 'production', KORE_PAYMENT_PROVIDER: 'asaas', ASAAS_API_KEY: 'test-key', ASAAS_ENV: 'sandbox',
    }, {
      owner: storeOwner,
      order: { id: 'order-asaas-card-blocked', total: 6200, payment_status: 'pending' },
      method: 'credit_card',
    }), /forma de pagamento ainda não está habilitada/i);
    assert.equal(asaasCalls.length, 0, 'Asaas cartão permanece bloqueado sem dados/tokenização de cartão');

    const recoveredPayment = await createPaymentCharge(db, {
      ...testDataEnv, KORE_ENV: 'production', KORE_PAYMENT_PROVIDER: 'asaas', ASAAS_API_KEY: 'test-key', ASAAS_ENV: 'sandbox',
    }, {
      owner: storeOwner,
      order: {
        id: asaasOrderId, number: 'K-ASAAS-RECOVERY', customer_name: asaasOrderName, customer_email: 'customer@test.invalid',
        customer_cpf: asaasOrderCpf, customer_phone: asaasOrderPhone, total: 6200, order_status: 'pending_payment', payment_status: 'pending',
      },
      method: 'pix', idempotencyKey: 'asaas-recovery-key', origin: 'https://loja.kore.test',
    });
    assert.equal(recoveredPayment.provider_payment_id, 'pay_asaas_existing');
    assert.equal(recoveredPayment.checkout_url, 'https://asaas.test/pay/existing');
    assert.equal(recoveredPayment.pix_copy_paste, 'pix-existing');
    assert.equal(asaasCalls.filter(call => call.method === 'POST').length, 0);
  } finally { globalThis.fetch = asaasFetchOriginal; }

  const passwordHash = await hashPassword('Senha-Local-123!');
  assert.match(passwordHash.salt, /^pbkdf2-sha256\$2\$600000\$/);
  assert.equal(await verifyPassword('Senha-Local-123!', passwordHash.hash, passwordHash.salt), true);
  assert.equal(await verifyPassword('Senha incorreta', passwordHash.hash, passwordHash.salt), false);
  assert.equal(passwordNeedsUpgrade(passwordHash.salt), false);
  const legacySalt = 'a'.repeat(32);
  const legacyKey = await crypto.subtle.importKey('raw', new TextEncoder().encode('Senha-Legada-123!'), 'PBKDF2', false, ['deriveBits']);
  const legacyBits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: new TextEncoder().encode(legacySalt), iterations: 100000, hash: 'SHA-256' }, legacyKey, 256);
  const legacyHash = Array.from(new Uint8Array(legacyBits), byte => byte.toString(16).padStart(2, '0')).join('');
  assert.equal(await verifyPassword('Senha-Legada-123!', legacyHash, legacySalt), true);
  assert.equal(passwordNeedsUpgrade(legacySalt), true);

  const date = today();
  const eventNow = new Date().toISOString();
  await db.prepare(
    `INSERT INTO orders (owner, id, number, customer_name, order_status, payment_status, subtotal, total, payment_method, ordered_day, created_at, updated_at)
     VALUES (?, 'order-webhook-test', 'K-TEST-WEBHOOK', 'Teste', 'pending_payment', 'pending', 1234, 1234, 'pix', ?, ?, ?)`,
  ).bind(storeOwner, date, eventNow, eventNow).run();
  await db.prepare(
    `INSERT INTO payments (owner, id, order_id, provider, provider_payment_id, method, status, amount, created_at, updated_at)
     VALUES (?, 'pay-webhook-test', 'order-webhook-test', 'sandbox', 'sbx-webhook-test', 'pix', 'pending', 1234, ?, ?)`,
  ).bind(storeOwner, eventNow, eventNow).run();
  const sandboxBody = JSON.stringify({ id: 'evt-webhook-test', providerPaymentId: 'sbx-webhook-test', status: 'paid', feeAmount: 12 });
  const sandboxTime = String(Math.floor(Date.now() / 1000));
  const sandboxSecret = 'unit-test-webhook-secret';
  const sandboxSignature = await hmacSha256Hex(sandboxSecret, `${sandboxTime}.${sandboxBody}`);
  const sandboxWebhookRequest = () => new Request('https://loja.kore.test/api/webhooks/payments/sandbox', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-kore-timestamp': sandboxTime, 'x-kore-signature': sandboxSignature },
    body: sandboxBody,
  });
  const sandboxWebhookEnv = { ...publicEnv(), KORE_ENV: 'test', KORE_SANDBOX_WEBHOOK_SECRET: sandboxSecret };
  let webhookResponse = await handlePaymentWebhook(sandboxWebhookRequest(), sandboxWebhookEnv, 'sandbox');
  assert.equal(webhookResponse.status, 200);
  webhookResponse = await handlePaymentWebhook(sandboxWebhookRequest(), sandboxWebhookEnv, 'sandbox');
  assert.equal((await webhookResponse.json()).deduplicated, true);
  assert.equal((await db.prepare("SELECT status FROM payments WHERE id = 'pay-webhook-test'").first()).status, 'paid');
  assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM payment_events WHERE payment_id = 'pay-webhook-test' AND event_type = 'status_paid'").first()).count, 1);
  const storedWebhook = await db.prepare("SELECT payload_json AS payload FROM webhook_events WHERE external_event_id = 'evt-webhook-test'").first();
  assert.equal(storedWebhook.payload, JSON.stringify({ providerPaymentId: 'sbx-webhook-test' }));

  await db.prepare(
    `INSERT INTO orders (owner, id, number, customer_name, order_status, payment_status, subtotal, total, payment_method, ordered_day, created_at, updated_at)
     VALUES (?, 'order-reconcile-test', 'K-TEST-RECONCILE', ?, 'pending_payment', 'pending', 4500, 4500, 'pix', ?, ?, ?)`,
  ).bind(storeOwner, await protectSensitive(testDataEnv, 'order:' + storeOwner + ':order-reconcile-test:customer_name', 'Teste'), date, eventNow, eventNow).run();
  await db.prepare(
    `INSERT INTO payments (owner, id, order_id, provider, provider_payment_id, method, status, amount, expires_at, next_reconciliation_at, created_at, updated_at)
     VALUES (?, 'pay-reconcile-test', 'order-reconcile-test', 'mercadopago', 'mp-reconcile-test', 'pix', 'pending', 4500, ?, ?, ?, ?)`,
  ).bind(storeOwner, '2000-01-01T00:00:00.000Z', '2000-01-01T00:00:00.000Z', eventNow, eventNow).run();
  const reconcileFetchOriginal = globalThis.fetch;
  let providerStatus = 'pending';
  globalThis.fetch = async url => {
    assert.match(String(url), /\/v1\/payments\/mp-reconcile-test$/);
    return Response.json({
      id: 'mp-reconcile-test', status: providerStatus, transaction_amount: 45,
      currency_id: 'BRL', external_reference: 'order-reconcile-test', fee_details: [],
    });
  };
  try {
    const paymentEnv = { ...testDataEnv, KORE_ENV: 'production', KORE_PAYMENT_PROVIDER: 'mercadopago', MP_ACCESS_TOKEN: 'APP_USR-test-token' };
    const stillPending = await reconcilePayments(db, paymentEnv, storeOwner);
    assert.equal(stillPending.checkedCount, 1);
    assert.equal((await db.prepare("SELECT status FROM payments WHERE id = 'pay-reconcile-test'").first()).status, 'pending');
    await db.prepare("UPDATE payments SET next_reconciliation_at = '2000-01-01T00:00:00.000Z' WHERE id = 'pay-reconcile-test'").run();
    providerStatus = 'approved';
    const recovered = await reconcilePayments(db, paymentEnv, storeOwner);
    assert.equal(recovered.changedCount, 1);
    assert.equal((await db.prepare("SELECT status FROM payments WHERE id = 'pay-reconcile-test'").first()).status, 'paid');
    assert.equal((await db.prepare("SELECT order_status FROM orders WHERE id = 'order-reconcile-test'").first()).order_status, 'confirmed');
  } finally { globalThis.fetch = reconcileFetchOriginal; }

  await request('/api/workspace', { user: null, status: 401 });
  const demo = await request('/api/workspace?mode=demo');
  assert.equal(demo.products.length, 16);
  assert.equal(demo.offers.length, 20);
  assert.equal(demo.changes.length, 139);
  assert.ok(demo.products.some(item => item.name === 'Kit relação 428'));
  assert.equal(demo.missingQuotes[0].productId, 'moto-air');
  assert.equal(demo.dayImports[0].count, 4);
  const oldOwner = JSON.stringify(['tester', 'demo']);
  db.prepare('INSERT INTO workspaces (owner, initialized_at) VALUES (?, ?)').bind(oldOwner, date).run();
  db.prepare(`INSERT INTO suppliers (owner, id, name, created_at) VALUES (?, ?, ?, ?)`)
    .bind(oldOwner, 'legacy-supplier', 'Fornecedor anterior', date).run();
  assert.equal((await request('/api/workspace?mode=demo')).legacyDemo, true);
  assert.equal((await request('/api/workspace?mode=demo-legacy')).suppliers[0].name, 'Fornecedor anterior');
  assert.equal((await request('/api/workspace')).products.length, 0);
  const supplier = { name: 'Fornecedor de teste', status: 'active' };
  await write('supplier.create', supplier, 'supplier-test');
  await write('supplier.create', supplier, 'supplier-test');
  await write('product.create', {
    name: 'Produto de teste', sku: 'TEST-001', amount: 10000, salePrice: 17500, stock: 10,
    day: shiftDay(date, -1), status: 'active', supplierId: 'supplier-test',
  }, 'product-test');
  await write('product.create', { name: 'Duplicado', sku: 'test-001', status: 'active', salePrice: 17500 }, 'wrong-sku', 409);
  const price = { productId: 'product-test', supplierId: 'supplier-test', amount: 12345, stock: 8, day: date };
  await Promise.all([write('price.record', price, 'price-test'), write('price.record', price, 'price-test')]);
  assert.equal((await request('/api/history?product=product-test&supplier=supplier-test')).entries.length, 2);
  await write('product.update', {
    id: 'product-test', name: 'Produto de teste', sku: 'TEST-001', category: 'Freios', salePrice: 17500,
    status: 'active', descriptionShort: 'Peça de demonstração para validar o catálogo.', description: 'Descrição de teste.',
    manufacturer: 'Marca de teste', manufacturerCode: 'FAB-01', ownStock: 0, storeEnabled: true, storeFeatured: true,
    oemCodes: ['OEM-ABC', 'OEM-XYZ'],
    fitments: [
      { make: 'Honda', model: 'CG 160', version: 'Fan', yearFrom: 2016, yearTo: 2020, notes: 'Confirmar encaixe.' },
      { make: 'Yamaha', model: 'Fazer 250', version: 'ABS', yearFrom: 2019, yearTo: 2022, notes: '' },
    ],
  }, 'product-update-test');
  const foundByOem = (await publicRequest('/api/store/catalog?q=OEM-ABC')).payload;
  assert.equal(foundByOem.total, 1);
  assert.equal(foundByOem.items[0].sku, 'TEST-001');
  assert.equal(foundByOem.items[0].availability, 'supplier');
  assert.equal(foundByOem.items[0].availabilityDay, date);
  assert.equal(Object.hasOwn(foundByOem.items[0], 'unitCost'), false);
  assert.equal(Object.hasOwn(foundByOem.items[0], 'supplierId'), false);
  assert.equal((await publicRequest('/api/store/catalog?category=Freios&brand=Marca%20de%20teste')).payload.total, 1);
  assert.equal((await publicRequest('/api/store/catalog?minPrice=17500&maxPrice=17500')).payload.total, 1);
  assert.equal((await publicRequest('/api/store/catalog?minPrice=17501')).payload.total, 0);
  await publicRequest('/api/store/catalog?minPrice=20000&maxPrice=10000', { status: 400 });
  assert.equal((await publicRequest('/api/store/catalog?availability=supplier')).payload.total, 1);
  await write('product.create', { name: 'Item proprio de teste', sku: 'OWN-001', status: 'active', salePrice: 8800 }, 'own-product');
  await write('product.update', {
    id: 'own-product', name: 'Item proprio de teste', sku: 'OWN-001', category: 'Acessorios', salePrice: 8800,
    status: 'active', ownStock: 2, storeEnabled: true,
  }, 'own-product-publish');
  const ownCatalog = (await publicRequest('/api/store/catalog?availability=own')).payload;
  assert.equal(ownCatalog.total, 1);
  assert.equal(ownCatalog.items[0].availability, 'own');
  assert.equal(Object.hasOwn(ownCatalog.items[0], 'ownStock'), false);
  assert.equal((await publicRequest('/api/store/catalog?availability=confirm')).payload.total, 0);
  assert.equal((await publicRequest('/api/store/catalog?make=Honda&model=CG+160&version=Fan&year=2016')).payload.total, 1);
  assert.equal((await publicRequest('/api/store/catalog?make=Honda&model=CG+160&version=Fan&year=2020')).payload.total, 1);
  assert.equal((await publicRequest('/api/store/catalog?make=Honda&model=CG+160&version=Fan&year=2021')).payload.total, 0);
  await publicRequest('/api/store/catalog?year=1884', { status: 400 });
  await publicRequest('/api/store/catalog?q=' + encodeURIComponent('á'.repeat(30)), { status: 400 });
  assert.equal((await publicRequest('/api/store/catalog?make=Yamaha&model=Fazer+250&version=ABS&year=2022')).payload.total, 1);
  assert.equal((await publicRequest('/api/store/catalog?featured=1')).payload.total, 1);
  assert.equal((await publicRequest('/api/store/catalog?sort=newest')).payload.items[0].sku, 'OWN-001');
  await publicRequest('/api/store/catalog', { env: { ...publicEnv(), KORE_STORE_OWNER: JSON.stringify(['tester', 'demo-motos']) }, status: 503 });
  const replayProduct = { name: 'Peça de teste para repetição', sku: 'REPLAY-001', salePrice: 2000, status: 'active',
    oemCodes: ['OEM-REPLAY'], fitments: [{ make: 'Honda', model: 'CG 160', version: 'Fan', yearFrom: 2020, yearTo: 2021 }] };
  await Promise.all([write('product.create', replayProduct, 'product-replay'), write('product.create', replayProduct, 'product-replay')]);
  const replayRecord = (await request('/api/workspace')).products.find(item => item.id === 'product-replay');
  assert.equal(replayRecord.fitments.length, 1);
  assert.deepEqual(replayRecord.oemCodes, ['OEM-REPLAY']);
  const productSlug = foundByOem.items[0].slug;
  const productDetails = (await publicRequest('/api/store/products/' + productSlug)).payload;
  assert.deepEqual(productDetails.oemCodes, ['OEM-ABC', 'OEM-XYZ']);
  assert.equal(productDetails.fitments[0].yearFrom, 2016);
  assert.equal(Object.hasOwn(productDetails, 'description'), true);
  await write('product.update', {
    id: 'product-test', name: 'Produto de teste', sku: 'TEST-001', category: 'Freios', salePrice: 17500,
    status: 'active', descriptionShort: '', description: '', manufacturer: '', manufacturerCode: '', ownStock: 0,
    storeEnabled: true, oemCodes: [],
    fitments: [{ make: 'Honda', model: 'CG 160', version: 'Fan', yearFrom: 2021, yearTo: 2020, notes: '' }],
  }, 'product-invalid-fitment', 400);

  const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nmT8AAAAASUVORK5CYII=', 'base64'));
  const uploadResponse = await worker.fetch(new Request('https://check.sites.test/api/product-image?mode=live&product=product-test', {
    method: 'POST', headers: { 'oai-authenticated-user-id': 'tester', 'content-type': 'image/png', 'content-length': String(png.byteLength) }, body: png,
  }), publicEnv());
  assert.equal(uploadResponse.status, 200, await uploadResponse.text());
  const afterUpload = await request('/api/workspace');
  const savedImage = afterUpload.products.find(item => item.id === 'product-test');
  assert.ok(savedImage.imageKey);
  const imageResponse = await worker.fetch(new Request('https://loja.kore.test' + '/api/store/images/' + savedImage.imageKey), publicEnv());
  assert.equal(imageResponse.status, 200);
  assert.equal(imageResponse.headers.get('content-type'), 'image/png');
  assert.equal(imageResponse.headers.get('cache-control'), 'no-store');

  const imageEndpoint = 'https://check.sites.test/api/product-image?mode=live&product=product-test';
  const imageHeaders = { 'oai-authenticated-user-id': 'tester', 'content-type': 'image/png', 'content-length': String(png.byteLength) };
  const uploadGallery = extraHeaders => worker.fetch(new Request(imageEndpoint + '&slot=gallery', {
    method: 'POST', headers: { ...imageHeaders, ...extraHeaders }, body: png,
  }), publicEnv());
  assert.equal((await uploadGallery({ origin: 'https://loja.kore.test' })).status, 415);
  const galleryKeys = [];
  for (let index = 0; index < 5; index++) {
    const response = await uploadGallery();
    assert.equal(response.status, 200);
    galleryKeys.push((await response.json()).imageKey);
  }
  assert.equal((await uploadGallery()).status, 409);
  assert.equal(objects.size, 6);
  assert.equal((await publicRequest('/api/store/products/' + productSlug)).payload.imageUrls.length, 6);
  const previewUrl = imageEndpoint + '&image=' + encodeURIComponent(galleryKeys[0]);
  for (const [identity, status] of [['tester', 200], ['other', 403]]) {
    const response = await worker.fetch(new Request(previewUrl, { headers: { 'oai-authenticated-user-id': identity } }), publicEnv());
    assert.equal(response.status, status);
  }

  const notificationToken = 'reset-token-' + 'a'.repeat(64);
  await sendNotification(db, { KORE_ENV: 'test' }, {
    owner: storeOwner,
    template: 'reset_password',
    recipient: 'cliente@example.test',
    data: { name: 'Cliente de teste', resetUrl: `https://loja.kore.test/conta?reset=${notificationToken}` },
    referenceType: 'customer',
    referenceId: 'customer-test',
  });
  const storedNotification = await db.prepare('SELECT subject, body_preview AS bodyPreview, error_message AS errorMessage FROM notifications WHERE reference_id = ?')
    .bind('customer-test').first();
  assert.equal(storedNotification.bodyPreview, 'Conteúdo omitido por segurança e privacidade.');
  assert.equal(JSON.stringify(storedNotification).includes(notificationToken), false);
  assert.equal(storedNotification.errorMessage.includes(notificationToken), false);
  await Promise.all([1, 2].map(() => sendNotification(db, { KORE_ENV: 'test' }, {
    owner: storeOwner, template: 'order_received', recipient: 'cliente@example.test',
    data: { name: 'Cliente', orderNumber: 'K-DEDUP', totalFormatted: 'R$ 10,00' },
    referenceType: 'order', referenceId: 'order-notification-race', idempotencyKey: 'notification-race-test',
  })));
  assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM notifications WHERE idempotency_key = 'notification-race-test'").first()).count, 1);
  const deleteImage = await worker.fetch(new Request(previewUrl, {
    method: 'DELETE', headers: { 'oai-authenticated-user-id': 'tester' },
  }), publicEnv());
  assert.equal(deleteImage.status, 200);
  assert.equal(objects.has(galleryKeys[0]), false);
  await publicRequest('/api/store/images/' + galleryKeys[0], { status: 404 });

  const origin = 'https://loja.kore.test';
  const indexableEnv = { ...publicEnv(), KORE_STORE_ORIGIN: origin, KORE_STORE_INDEX: '1' };
  const { payload: productPage } = await publicRequest('/produto/' + productSlug, { env: { ...indexableEnv, DB: db } });
  assert.match(productPage, /<title>Produto de teste \| KORE Motopeças<\/title>/);
  assert.ok(productPage.includes('href="' + origin + '/produto/' + productSlug + '"'));
  assert.ok(productPage.includes('content="' + origin + '/api/store/images/' + savedImage.imageKey + '"'));
  const jsonLd = productPage.match(/<script type="application\/ld\+json">(.+)<\/script>/)[1];
  assert.equal(JSON.parse(jsonLd).sku, 'TEST-001');
  assert.equal(JSON.parse(jsonLd).offers.price, '175.00');
  assert.match(productPage, /<h1>Produto de teste<\/h1>/);
  assert.equal((await publicRequest('/produto/' + productSlug)).response.headers.get('x-robots-tag'), 'noindex, nofollow');
  const badImageResponse = await worker.fetch(new Request('https://check.sites.test/api/product-image?mode=live&product=product-test', {
    method: 'POST', headers: { 'oai-authenticated-user-id': 'tester', 'content-type': 'image/png', 'content-length': '4' }, body: new Uint8Array([0, 1, 2, 3]),
  }), publicEnv());
  assert.equal(badImageResponse.status, 400);
  const noBucketResponse = await worker.fetch(new Request('https://check.sites.test/api/product-image?mode=live&product=product-test', {
    method: 'POST', headers: { 'oai-authenticated-user-id': 'tester', 'content-type': 'image/png', 'content-length': String(png.byteLength) }, body: png,
  }), { DB: db });
  assert.equal(noBucketResponse.status, 503);
  await write('product.update', {
    id: 'product-test', name: 'Produto de teste', sku: 'TEST-001', category: 'Freios', salePrice: 17500,
    status: 'active', descriptionShort: 'Peça de demonstração para validar o catálogo.', description: 'Descrição de teste.',
    manufacturer: 'Marca de teste', manufacturerCode: 'FAB-01', ownStock: 0, storeEnabled: false,
    oemCodes: ['OEM-ABC'], fitments: [],
  }, 'unpublish-test');
  assert.equal((await publicRequest('/api/store/catalog?q=TEST-001')).payload.total, 0);
  await publicRequest('/api/store/products/' + productSlug, { status: 404 });
  const privateImageResponse = await worker.fetch(new Request('https://loja.kore.test/api/store/images/' + savedImage.imageKey), publicEnv());
  assert.equal(privateImageResponse.status, 404);
  await publicRequest('/api/store/images/' + galleryKeys[1], { status: 404 });
  const hiddenPage = await publicRequest('/produto/' + productSlug, { status: 404, env: indexableEnv });
  assert.equal(hiddenPage.response.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(hiddenPage.payload, /<h1>Produto de teste<\/h1>/);
  await write('product.update', {
    id: 'product-test', name: 'Produto de teste', sku: 'TEST-001', category: 'Freios', salePrice: 17500,
    status: 'active', descriptionShort: 'Peça de demonstração para validar o catálogo.', description: 'Descrição de teste.',
    manufacturer: 'Marca de teste', manufacturerCode: 'FAB-01', ownStock: 0, storeEnabled: true,
    oemCodes: ['OEM-ABC'], fitments: [],
  }, 'republish-test');

  await write('sale.create', {
    customer: 'Cliente de teste', productId: 'product-test', supplierId: 'supplier-test', quantity: 2,
    unitPrice: 17500, unitCost: 12345, freight: 950, fees: 500, status: 'received', day: date,
  }, 'sale-test');
  await write('sale.update', { id: 'sale-test', status: 'shipped', tracking: 'TESTE001' }, 'sale-state');
  await write('price.record', { ...price, amount: 15000 }, 'price-test-next');
  await write('price.record', { ...price, productId: 'missing' }, 'price-invalid', 409);
  db.close();
  db = localDatabase(filename);

  const live = await request('/api/workspace');
  assert.equal(live.storeOwner, storeOwner);
  assert.equal(live.suppliers.length, 1);
  assert.equal(live.offers[0].amount, 15000);
  assert.equal(live.changes[0].previous, 10000);
  assert.equal(live.changes[0].previousDay, shiftDay(date, -1));
  assert.equal((await request('/api/workspace?from=' + date + '&to=' + date)).changes.length, 1);
  assert.equal(live.changes[0].amount, 15000);
  assert.equal(live.sales[0].tracking, 'TESTE001');
  assert.equal(live.sales[0].status, 'shipped');
  assert.equal(financials(live.sales[0]).profit, 8860);
  await request('/api/workspace', { user: 'other', status: 403 });
  await request('/api/history?product=product-test&supplier=supplier-test', { user: 'other', status: 403 });
  await request('/api/workspace?from=2026-02-30', { status: 400 });
  const csv = new File(['Código;Preço de compra;Estoque\r\nABC;123,45;0\r\n'], 'fornecedor.csv');
  const parsed = await readQuotesFile(csv);
  const candidates = previewQuotes(parsed, guessColumns(parsed.headers), [{ id: 'product-test', sku: 'ABC' }], [], {});
  assert.deepEqual(candidates.map(({ amount, stock, issue }) => [amount, stock, issue]), [[12345, 0, '']]);

  await write('product.create', {
    name: 'Peça sem cotação', sku: 'TEST-002', amount: 6400, salePrice: 9990, stock: 10,
    day: shiftDay(date, -1), status: 'active', supplierId: 'supplier-test',
  }, 'product-absent');
  assert.equal((await publicRequest('/api/store/catalog?q=TEST-002')).payload.total, 0);
  const path = '/api/imports?mode=live';
  const sheet = { supplierId: 'supplier-test', day: date, fileName: 'precario.csv', complete: false,
    columns: { code: '0', amount: '1', stock: '2' }, rows: [{ code: 'FOR-001', productId: 'product-test', amount: 10000, stock: 0 }] };
  await request(path, { body: sheet, status: 401, user: null });
  await request(path, { body: sheet, status: 403, user: 'other' });
  const partial = await request(path, { body: sheet });
  assert.equal(partial.replay, false);
  assert.deepEqual((await request('/api/workspace')).importMappings[0], {
    supplierId: 'supplier-test', code: '0', amount: '1', stock: '2',
  });
  assert.equal((await request('/api/workspace')).missingQuotes.length, 0);
  assert.equal((await request('/api/workspace')).changes[0].previous, 10000);
  const complete = { ...sheet, complete: true };
  const [uploaded, replay] = await Promise.all([
    request(path, { body: complete }),
    request(path, { body: { ...complete, fileName: 'renomeado.csv' } }),
  ]);
  assert.equal(uploaded.id, replay.id);
  assert.deepEqual([uploaded.replay, replay.replay].sort(), [false, true]);
  const result = await request('/api/workspace?from=' + date + '&to=' + date);
  assert.equal(result.changes[0].amount, 10000);
  assert.equal(result.changes[0].stock, 0);
  assert.equal(result.imports.length, 2);
  assert.equal(result.supplierCodes[0].code, 'FOR-001');
  assert.equal(result.missingQuotes[0].productId, 'product-absent');
  assert.equal(result.missingQuotes[0].previous, 6400);
  assert.equal((await publicRequest('/api/store/catalog?q=TEST-001')).payload.items[0].availability, 'confirm');
  assert.equal((await request('/api/history?product=product-test&supplier=supplier-test')).entries.length, 5);
  await request(path, { body: { ...sheet, rows: [{ ...sheet.rows[0], productId: 'product-absent' }] }, status: 409 });
  await request(path, { body: { ...sheet, rows: [...sheet.rows, ...sheet.rows] }, status: 400 });
  await write('price.record', { ...price, productId: 'product-absent', amount: 6400 }, 'price-recovered');
  assert.equal((await request('/api/workspace')).missingQuotes.length, 0);

  const fiscal = '/api/invoices?mode=live&sale=sale-test&env=homologacao';
  const draft = {
    name: 'Destinatário fictício', document: '00000000001', street: 'Rua de Teste', number: '10', district: 'Bairro de Teste',
    city: 'São Paulo', state: 'SP', zipcode: '01001000', ieType: '9', nature: 'Venda de teste', destination: '1',
    finalConsumer: '1', presence: '2', payment: '20', freightMode: '9', freight: '0,00', total: '350,00',
    unit: 'UN', ncm: '84718000', cfop: '5102', origin: '0', icms: '102', pis: '07', cofins: '07',
  };
  const savedInvoice = await request(fiscal, { body: { action: 'save', draft } });
  assert.equal(savedInvoice.invoice.status, 'draft');
  assert.equal(savedInvoice.configured, false);
  await request(fiscal, { body: { action: 'send', revision: savedInvoice.invoice.revision }, status: 409 });
  await request(fiscal, { user: 'other', status: 403 });
  const demoFiscal = '/api/invoices?mode=demo&sale=demo-sale-0';
  const savedDemo = await request(demoFiscal, { body: { action: 'save', draft } });
  assert.equal(savedDemo.invoice.status, 'draft');

  const config = { FOCUS_NFE_CNPJ: '00000000000100', FOCUS_NFE_IE: '123456789', FOCUS_NFE_TOKEN_HOMOLOGACAO: 'test-token' };
  await request(demoFiscal, { body: { action: 'send', revision: savedDemo.invoice.revision }, config, status: 409 });
  const originalFetch = globalThis.fetch;
  let calls = 0;
  let sent, providerRef, requestHeaders;
  globalThis.fetch = async (url, options) => {
    calls++;
    requestHeaders = options.headers;
    const target = new URL(url);
    assert.equal(target.origin, 'https://homologacao.focusnfe.com.br');
    if (options.method === 'POST') {
      sent = JSON.parse(options.body);
      providerRef = target.searchParams.get('ref');
      assert.match(providerRef, /^kore[0-9a-f]{32}$/);
      await new Promise(resolve => setTimeout(resolve, 20));
      return Response.json({ status: 'processando_autorizacao', ref: providerRef }, { status: 202 });
    }
    assert.equal(target.pathname, '/v2/nfe/' + providerRef);
    return Response.json({ status: 'autorizado', ref: providerRef, numero: '42',
      chave_nfe: 'NFeTESTE', caminho_xml_nota_fiscal: '/arquivos/nota.xml', caminho_danfe: '/arquivos/nota.pdf' });
  };
  try {
    const body = { action: 'send', revision: savedInvoice.invoice.revision };
    const first = request(fiscal, { body, config });
    await new Promise(resolve => setTimeout(resolve, 3));
    await request(fiscal, { body, config, status: 409 });
    assert.equal((await first).invoice.status, 'processing');
    assert.equal(calls, 1, 'Envios simultâneos compartilham a mesma referência');
    assert.equal(sent.items[0].valor_bruto, '350.00');
    assert.equal(sent.nome_destinatario, 'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL');
    assert.equal(requestHeaders.Authorization, 'Basic ' + btoa('test-token:'));
    const authorized = await request(fiscal, { body: { action: 'refresh' }, config });
    assert.equal(authorized.invoice.number, '42');
    assert.equal(authorized.invoice.xml, true);
    assert.equal(authorized.invoice.danfe, true);
    await request(fiscal, { body: { action: 'send', revision: authorized.invoice.revision }, config, status: 409 });
    assert.equal(calls, 2);
    const invoiceList = (await request('/api/workspace')).invoices;
    assert.equal(invoiceList[0].status, 'authorized');
    assert.equal(Object.hasOwn(invoiceList[0], 'draft'), false);
  } finally { globalThis.fetch = originalFetch; }
  // Exercise the order-specific fiscal path independently of the legacy sales path.
  const fiscalOrder = '/api/invoices?mode=live&order=order-webhook-test&env=homologacao';
  const customer = await storeRequest('/api/store/auth/register',{method:'POST',status:201,env:{KORE_ENV:'test'},body:{
    name:'Cliente Fiscal',email:'fiscal@example.test',password:'Teste-Fiscal-2026!',privacyAccepted:true,
  }});
  const fiscalCookie = customer.response.headers.get('set-cookie').match(/kore_customer_session=([^;,]+)/)[0];
  await db.prepare("UPDATE orders SET customer_id=? WHERE owner=? AND id='order-webhook-test'")
    .bind(customer.payload.customer.id,storeOwner).run();
  await db.prepare(`INSERT INTO order_items(owner,id,order_id,product_id,sku,product_name,quantity,unit_price,total,created_at)
    VALUES (?,'item-nfe','order-webhook-test','own-product','OWN-001','Teste',1,1234,1234,?)`).bind(storeOwner,eventNow).run();
  const savedOrder = await request(fiscalOrder,{config,body:{action:'save',draft:{...draft,total:'12,34'}}});
  let ref;
  let cancelled = false;
  globalThis.fetch = async (target,options={}) => {
    const url = new URL(target);
    if (url.pathname.endsWith('.pdf')) return new Response('%PDF-test');
    if (url.pathname.endsWith('.xml')) return new Response('<teste/>');
    if (options.method==='DELETE') return Response.json({status:cancelled?'cancelado':'processando'});
    if (options.method==='POST') {
      ref=url.searchParams.get('ref');
      return Response.json({status:'processando_autorizacao',ref},{status:202});
    }
    return Response.json({status:'autorizado',ref,numero:'43',chave_nfe:'QA',
      caminho_xml_nota_fiscal:'/arquivos/nota.xml',caminho_danfe:'/arquivos/nota.pdf'});
  };
  try {
    const sendOrder = await request(fiscalOrder,{config,body:{action:'send',revision:savedOrder.invoice.revision}});
    assert.equal(sendOrder.invoice.status,'processing');
    assert.equal((await request(fiscalOrder,{config,body:{action:'refresh'}})).invoice.status,'authorized');
    for (const file of ['xml','danfe']) {
      const path = '/api/store/account/invoices/K-TEST-WEBHOOK?file='+file;
      const env = {...publicEnv(),...config};
      await publicRequest(path,{env,status:401});
      const headers = {cookie:fiscalCookie};
      await publicRequest(path,{env:{...env,FOCUS_NFE_ENV:'producao'},headers,status:404});
      assert.equal((await publicRequest(path,{env,headers})).payload,file==='xml'?'<teste/>':'%PDF-test');
    }
    const cancel={action:'cancel',justificativa:'Cancelamento simulado de homologação'};
    await request(fiscalOrder,{config,body:cancel,status:422});
    cancelled=true;
    assert.equal((await request(fiscalOrder,{config,body:cancel})).invoice.status,'cancelled');
  } finally { globalThis.fetch=originalFetch; }
  const review={action:'refund.review',refundId:'refund-check',outcome:'completed',reference:'QA-12345',confirmed:true};
  await db.prepare(`INSERT INTO refunds(owner,id,order_id,payment_id,amount,status,created_at,updated_at)
    VALUES (?,'refund-check','order-webhook-test','pay-webhook-test',125,'pending',?,?)`).bind(storeOwner,eventNow,eventNow).run();
  await request('/api/finance?mode=live',{body:review,status:409});
  await db.prepare("UPDATE refunds SET created_at='2025-01-01' WHERE id='refund-check'").run();
  await request('/api/finance?mode=live',{body:review});
  await request('/api/finance?mode=live',{body:review,status:409});
  assert.equal((await db.prepare("SELECT status FROM payments WHERE id='pay-webhook-test'").first()).status,'partially_refunded');
  console.log('OK NF-e simulada de pedido, XML, DANFE, cancelamento e revisão de estorno');
  const hostConfig = { ...publicEnv(), KORE_STORE_HOST: 'loja.kore.test', KORE_ADMIN_HOST: 'admin.kore.test' };
  const publicPage = await cloudflare.fetch(new Request('https://loja.kore.test/'), hostConfig);
  assert.equal(publicPage.status, 200);
  assert.match(await publicPage.text(), /store\.js/);
  const spoofedAdminApi = await cloudflare.fetch(new Request('https://loja.kore.test/api/workspace?mode=live', {
    headers: { 'oai-authenticated-user-id': 'attacker' },
  }), hostConfig);
  assert.equal(spoofedAdminApi.status, 404);
  const publicAdminPage = await cloudflare.fetch(new Request('https://loja.kore.test/admin'), hostConfig);
  assert.equal(publicAdminPage.status, 404);
  const spoofedProtectedApi = await cloudflare.fetch(new Request('https://admin.kore.test/api/workspace?mode=live', {
    headers: { 'oai-authenticated-user-id': 'attacker' },
  }), hostConfig);
  assert.equal(spoofedProtectedApi.status, 401);
  const robots = await worker.fetch(new Request('https://loja.kore.test/robots.txt'), publicEnv());
  assert.match(await robots.text(), /Disallow: \/admin/);
  await publicRequest('/sitemap.xml', { status: 404 });
  const sitemap = await publicRequest('/sitemap.xml', { env: { ...indexableEnv, DB: db } });
  assert.ok(sitemap.payload.includes(origin + '/produto/' + productSlug));
  const demoProduct = await publicDemo.fetch(new Request(origin + '/produto/' + productSlug), {});
  assert.equal(demoProduct.status, 200);
  assert.equal(demoProduct.headers.get('x-robots-tag'), 'noindex, nofollow');
  const demoRobots = await publicDemo.fetch(new Request(origin + '/robots.txt'), {});
  assert.match(await demoRobots.text(), /^Disallow: \/$/m);
  const rawAdmin = await worker.fetch(new Request(origin + '/admin'), publicEnv());
  assert.equal(rawAdmin.status, 401);
  console.log('Validados: senhas, proteção e migração de dados, conta, notificações, pagamentos/webhooks, frete, painel, catálogo, importação, NF-e simulada, cron, autorização e SEO.');
} finally {
  db.close();
  rmSync(scratch, { force: true, recursive: true });
}
