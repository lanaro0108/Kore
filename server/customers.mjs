import { basketReview } from '../shared/checkout.mjs';
import { today } from './dates.mjs';
import { id, InputError, str } from './input.mjs';
import {
  buildCookie, checkRateLimit, clientIpHash, hashPassword, normalizeCep, normalizeCpf,
  normalizeEmail, normalizePhone, parseCookies, passwordNeedsUpgrade, randomToken, readJsonBody, sha256Hex,
  timingSafeEqual, verifyPassword, verifySameOrigin,
} from './security.mjs';
import { expireStaleReservations, releaseOrderReservations, reserveOwnStockForOrder } from './stock.mjs';
import { quoteShipping } from './logistics.mjs';
import { createPaymentCharge, paymentConfig } from './payments.mjs';
import { sendNotification } from './notifications.mjs';
import { protectSensitive, protectSensitiveJson, revealSensitive, revealSensitiveJson } from './data-protection.mjs';

const SESSION_COOKIE = 'kore_customer_session';
const CART_COOKIE = 'kore_cart';
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const CART_TTL_SECONDS = 30 * 24 * 60 * 60;
const UF_SET = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));
const privateHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

function isHttpsRequest(request, env) {
  return new URL(request.url).protocol === 'https:' || String(env?.KORE_STORE_ORIGIN || '').startsWith('https://');
}

function appendCookies(headers, cookies) {
  const out = new Headers(headers);
  for (const cookie of cookies) out.append('Set-Cookie', cookie);
  return out;
}

function formatBrl(cents) {
  return 'R$ ' + (Number(cents || 0) / 100).toFixed(2).replace('.', ',');
}

export async function getCustomerSession(request, db, env, owner) {
  const cookies = parseCookies(request);
  const rawToken = cookies[SESSION_COOKIE];
  if (!rawToken || rawToken.length < 32) return null;
  const tokenHash = await sha256Hex(rawToken);
  const now = new Date().toISOString();
  const row = await db.prepare(
    `SELECT s.id AS sessionId, s.customer_id AS customerId, s.csrf_token AS csrfToken, s.expires_at AS expiresAt,
            c.name, c.email, c.email_verified AS emailVerified, c.cpf, c.phone, c.status,
            c.marketing_consent AS marketingConsent, c.whatsapp_consent AS whatsappConsent, c.privacy_accepted_at AS privacyAcceptedAt
     FROM customer_sessions s
     JOIN customers c ON c.owner = s.owner AND c.id = s.customer_id
     WHERE s.owner = ? AND s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND c.status = 'active'`,
  ).bind(owner, tokenHash, now).first();
  if (!row) return null;
  row.name = await revealSensitive(env, 'customer:' + owner + ':' + row.customerId + ':name', row.name);
  row.cpf = await revealSensitive(env, 'customer:' + owner + ':' + row.customerId + ':cpf', row.cpf);
  row.phone = await revealSensitive(env, 'customer:' + owner + ':' + row.customerId + ':phone', row.phone);
  await db.prepare('UPDATE customer_sessions SET last_seen_at = ? WHERE id = ?').bind(now, row.sessionId).run();
  return row;
}

function requireCsrf(request, session) {
  verifySameOrigin(request);
  const headerToken = request.headers.get('x-csrf-token') || '';
  if (!session?.csrfToken || !timingSafeEqual(headerToken, session.csrfToken)) {
    throw new InputError('Sessão ou token de segurança inválido. Atualize a página e tente novamente.', 403);
  }
}

async function createSessionForCustomer(request, db, env, owner, customerId) {
  const rawToken = randomToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const csrfToken = randomToken(24);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000).toISOString();
  const ipHash = await clientIpHash(request);
  const ua = String(request.headers.get('user-agent') || '').slice(0, 180);
  const sessionId = 'cses-' + crypto.randomUUID();
  await db.prepare(
    `INSERT INTO customer_sessions (id, owner, customer_id, token_hash, csrf_token, user_agent, ip_hash, expires_at, created_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(sessionId, owner, customerId, tokenHash, csrfToken, ua, ipHash, expiresAt, now.toISOString(), now.toISOString()).run();
  const cookie = buildCookie(SESSION_COOKIE, rawToken, {
    maxAge: SESSION_TTL_SECONDS,
    httpOnly: true,
    secure: isHttpsRequest(request, env),
    sameSite: 'Lax',
  });
  return { sessionId, csrfToken, cookie };
}

async function resolveActiveCart(request, db, owner, session, { createIfMissing = false } = {}) {
  const cookies = parseCookies(request);
  const guestRaw = cookies[CART_COOKIE];
  const guestHash = guestRaw && guestRaw.length >= 24 ? await sha256Hex(guestRaw) : null;
  const now = new Date().toISOString();

  if (session) {
    let custCart = await db.prepare(
      `SELECT * FROM carts WHERE owner = ? AND customer_id = ? AND status = 'active' ORDER BY updated_at DESC LIMIT 1`,
    ).bind(owner, session.customerId).first();
    if (!custCart && createIfMissing) {
      const cartId = 'cart-' + crypto.randomUUID();
      await db.prepare(`INSERT INTO carts (owner, id, customer_id, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?)`)
        .bind(owner, cartId, session.customerId, now, now).run();
      custCart = await db.prepare('SELECT * FROM carts WHERE owner = ? AND id = ?').bind(owner, cartId).first();
    }
    return { cart: custCart, setCookies: [] };
  }

  if (guestHash) {
    const guestCart = await db.prepare(
      `SELECT * FROM carts WHERE owner = ? AND guest_token_hash = ? AND status = 'active' LIMIT 1`,
    ).bind(owner, guestHash).first();
    if (guestCart) return { cart: guestCart, setCookies: [] };
  }

  if (!createIfMissing) return { cart: null, setCookies: [] };

  const newGuestToken = randomToken(24);
  const newGuestHash = await sha256Hex(newGuestToken);
  const cartId = 'cart-' + crypto.randomUUID();
  await db.prepare(
    `INSERT INTO carts (owner, id, guest_token_hash, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?)`,
  ).bind(owner, cartId, newGuestHash, now, now).run();
  const cart = await db.prepare('SELECT * FROM carts WHERE owner = ? AND id = ?').bind(owner, cartId).first();
  return { cart, newGuestToken };
}

async function mergeGuestCartOnLogin(request, db, owner, customerId) {
  const cookies = parseCookies(request);
  const guestRaw = cookies[CART_COOKIE];
  if (!guestRaw || guestRaw.length < 24) return null;
  const guestHash = await sha256Hex(guestRaw);
  const guestCart = await db.prepare(
    `SELECT * FROM carts WHERE owner = ? AND guest_token_hash = ? AND status = 'active' LIMIT 1`,
  ).bind(owner, guestHash).first();
  if (!guestCart) return null;

  const now = new Date().toISOString();
  let custCart = await db.prepare(
    `SELECT * FROM carts WHERE owner = ? AND customer_id = ? AND status = 'active' ORDER BY updated_at DESC LIMIT 1`,
  ).bind(owner, customerId).first();

  if (!custCart) {
    await db.prepare(`UPDATE carts SET customer_id = ?, guest_token_hash = NULL, updated_at = ? WHERE owner = ? AND id = ?`)
      .bind(customerId, now, owner, guestCart.id).run();
    return null;
  }

  const guestItems = await db.prepare('SELECT product_id AS productId, quantity, unit_price_snapshot AS unitPriceSnapshot FROM cart_items WHERE owner = ? AND cart_id = ?')
    .bind(owner, guestCart.id).all();
  const statements = [];
  for (const item of guestItems.results) {
    statements.push(db.prepare(
      `INSERT INTO cart_items (owner, cart_id, product_id, quantity, unit_price_snapshot, added_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (owner, cart_id, product_id) DO UPDATE SET
         quantity = MIN(100, cart_items.quantity + excluded.quantity),
         updated_at = excluded.updated_at`,
    ).bind(owner, custCart.id, item.productId, item.quantity, item.unitPriceSnapshot, now, now));
  }
  statements.push(
    db.prepare('DELETE FROM cart_items WHERE owner = ? AND cart_id = ?').bind(owner, guestCart.id),
    db.prepare(`UPDATE carts SET status = 'converted', updated_at = ? WHERE owner = ? AND id = ?`).bind(now, owner, guestCart.id),
  );
  await db.batch(statements);
  return buildCookie(CART_COOKIE, '', { maxAge: 0, httpOnly: true, sameSite: 'Lax' });
}

async function computeCartDetails(db, owner, cartId) {
  await expireStaleReservations(db, owner);
  if (!cartId) {
    return { items: [], subtotal: 0, itemCount: 0, hasPriceChanges: false, hasUnavailable: false, hasSupplierItems: false, requiresSupplierConfirmation: false };
  }
  const freshDay = today();
  const rows = await db.prepare(
    `SELECT ci.product_id AS productId, ci.quantity, ci.unit_price_snapshot AS unitPriceSnapshot,
            p.name, p.sku, p.slug, p.sale_price AS salePrice, p.status, p.store_enabled AS storeEnabled,
            p.own_stock AS ownStock, p.reserved_stock AS reservedStock, p.weight_grams AS weightGrams,
            p.length_cm AS lengthCm, p.width_cm AS widthCm, p.height_cm AS heightCm,
            p.allow_supplier_checkout AS allowSupplierCheckout,
            COALESCE(p.image_key, (SELECT g.image_key FROM product_gallery_images g WHERE g.owner = p.owner AND g.product_id = p.id ORDER BY g.created_at LIMIT 1)) AS imageKey,
            (SELECT o.supplier_id FROM offers o JOIN prices pr ON pr.entry = (
              SELECT l.entry FROM prices l WHERE l.owner = o.owner AND l.product_id = o.product_id AND l.supplier_id = o.supplier_id ORDER BY l.observed_day DESC, l.entry DESC LIMIT 1
            ) WHERE o.owner = p.owner AND o.product_id = p.id AND pr.stock > 0 AND pr.observed_day >= ?
            ORDER BY pr.amount ASC LIMIT 1) AS supplierId,
            (SELECT pr.amount FROM offers o JOIN prices pr ON pr.entry = (
              SELECT l.entry FROM prices l WHERE l.owner = o.owner AND l.product_id = o.product_id AND l.supplier_id = o.supplier_id ORDER BY l.observed_day DESC, l.entry DESC LIMIT 1
            ) WHERE o.owner = p.owner AND o.product_id = p.id AND pr.stock > 0 AND pr.observed_day >= ?
            ORDER BY pr.amount ASC LIMIT 1) AS supplierCost
     FROM cart_items ci
     JOIN products p ON p.owner = ci.owner AND p.id = ci.product_id
     WHERE ci.owner = ? AND ci.cart_id = ?
     ORDER BY ci.added_at ASC`,
  ).bind(freshDay, freshDay, owner, cartId).all();

  let subtotal = 0;
  let itemCount = 0;
  let hasPriceChanges = false;
  let hasUnavailable = false;
  let hasSupplierItems = false;
  let requiresSupplierConfirmation = false;

  const items = rows.results.map(row => {
    const active = row.status === 'active' && row.storeEnabled === 1;
    const availableOwn = Math.max(0, row.ownStock - row.reservedStock);
    let fulfillmentSource = 'confirm';
    let available = active;

    if (!active) {
      available = false;
      hasUnavailable = true;
    } else if (availableOwn >= row.quantity) {
      fulfillmentSource = 'own_stock';
    } else if (row.supplierId) {
      fulfillmentSource = 'supplier';
      hasSupplierItems = true;
      if (!row.allowSupplierCheckout) requiresSupplierConfirmation = true;
    } else {
      fulfillmentSource = 'confirm';
      hasSupplierItems = true;
      requiresSupplierConfirmation = true;
    }

    const priceChanged = row.unitPriceSnapshot !== row.salePrice;
    if (priceChanged) hasPriceChanges = true;

    const lineTotal = row.salePrice * row.quantity;
    if (active) {
      subtotal += lineTotal;
      itemCount += row.quantity;
    }

    return {
      productId: row.productId,
      slug: row.slug,
      name: row.name,
      sku: row.sku,
      quantity: row.quantity,
      unitPrice: row.salePrice,
      previousPrice: priceChanged ? row.unitPriceSnapshot : null,
      priceChanged,
      lineTotal,
      available,
      availableOwn,
      fulfillmentSource,
      requiresConfirmation: fulfillmentSource !== 'own_stock' && !row.allowSupplierCheckout,
      imageUrl: row.imageKey ? '/api/store/images/' + row.imageKey : '',
      weightGrams: row.weightGrams,
      lengthCm: row.lengthCm,
      widthCm: row.widthCm,
      heightCm: row.heightCm,
      _supplierId: row.supplierId || null,
      _supplierCost: row.supplierCost || 0,
    };
  });

  return { items, subtotal, itemCount, hasPriceChanges, hasUnavailable, hasSupplierItems, requiresSupplierConfirmation };
}

function publicCartPayload(details) {
  return {
    items: details.items.map(({ _supplierId, _supplierCost, ...rest }) => rest),
    subtotal: details.subtotal,
    itemCount: details.itemCount,
    hasPriceChanges: details.hasPriceChanges,
    hasUnavailable: details.hasUnavailable,
    hasSupplierItems: details.hasSupplierItems,
    requiresSupplierConfirmation: details.requiresSupplierConfirmation,
  };
}

function validateAddressInput(body) {
  const label = str(body.label, 'identificação do endereço', 40);
  const recipientName = str(body.recipientName, 'nome do destinatário', 120, true);
  const zipcode = normalizeCep(body.zipcode);
  const street = str(body.street, 'logradouro', 120, true);
  const number = str(body.number, 'número', 20, true);
  const complement = str(body.complement, 'complemento', 80);
  const district = str(body.district, 'bairro', 80, true);
  const city = str(body.city, 'cidade', 80, true);
  const state = str(body.state, 'UF', 2, true).toUpperCase();
  if (!UF_SET.has(state)) throw new InputError('Informe uma UF válida.');
  const isDefault = body.isDefault === true ? 1 : 0;
  return { label, recipientName, zipcode, street, number, complement, district, city, state, isDefault };
}

export async function handleStoreCustomerApi(request, env, owner, { demo = false } = {}) {
  const db = env.DB;
  const url = new URL(request.url);
  const path = url.pathname;
  const secureCookie = isHttpsRequest(request, env);

  if (path === '/api/store/payment-methods' && request.method === 'GET') {
    const { configured, supportedMethods } = paymentConfig(env, demo);
    return Response.json({ configured, supportedMethods }, { headers: privateHeaders });
  }

  // ---- AUTH ----
  if (path === '/api/store/auth/me' && request.method === 'GET') {
    const session = await getCustomerSession(request, db, env, owner);
    if (!session) return Response.json({ customer: null }, { headers: privateHeaders });
    return Response.json({
      customer: {
        id: session.customerId,
        name: session.name,
        email: session.email,
        emailVerified: Boolean(session.emailVerified),
        cpf: session.cpf,
        phone: session.phone,
        marketingConsent: Boolean(session.marketingConsent),
        whatsappConsent: Boolean(session.whatsappConsent),
        privacyAcceptedAt: session.privacyAcceptedAt,
      },
      csrfToken: session.csrfToken,
    }, { headers: privateHeaders });
  }

  if (path === '/api/store/auth/register' && request.method === 'POST') {
    verifySameOrigin(request);
    const ipHash = await clientIpHash(request);
    await checkRateLimit(db, `auth_reg:${owner}:${ipHash}`, 10, 600);
    const body = await readJsonBody(request, 16384);
    const name = str(body.name, 'nome completo', 120, true);
    const email = normalizeEmail(body.email);
    if (body.privacyAccepted !== true) throw new InputError('Aceite a política de privacidade para criar sua conta.');
    const cpf = body.cpf ? normalizeCpf(body.cpf, false) : '';
    const phone = body.phone ? normalizePhone(body.phone, false) : '';
    const { hash, salt } = await hashPassword(body.password);

    const existing = await db.prepare('SELECT id FROM customers WHERE owner = ? AND email = ?').bind(owner, email).first();
    if (existing) throw new InputError('Já existe uma conta cadastrada com este e-mail.', 409);

    const customerId = 'cus-' + crypto.randomUUID();
    const now = new Date().toISOString();
    const marketing = body.marketingConsent === true ? 1 : 0;
    const whatsapp = body.whatsappConsent === true ? 1 : 0;
    const verifyTokenRaw = randomToken(32);
    const verifyTokenHash = await sha256Hex(verifyTokenRaw);
    const verifyExpires = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const protectedName = await protectSensitive(env, 'customer:' + owner + ':' + customerId + ':name', name);
    const protectedCpf = await protectSensitive(env, 'customer:' + owner + ':' + customerId + ':cpf', cpf);
    const protectedPhone = await protectSensitive(env, 'customer:' + owner + ':' + customerId + ':phone', phone);

    await db.batch([
      db.prepare(
        `INSERT INTO customers (owner, id, name, email, email_verified, cpf, phone, password_hash, password_salt, status, marketing_consent, whatsapp_consent, privacy_accepted_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`,
      ).bind(owner, customerId, protectedName, email, protectedCpf, protectedPhone, hash, salt, marketing, whatsapp, now, now, now),
      db.prepare(
        `INSERT INTO customer_consents (id, owner, customer_id, consent_type, granted, policy_version, ip_hash, created_at)
         VALUES (?, ?, ?, 'privacy_policy', 1, '2.0', ?, ?)`,
      ).bind('con-' + crypto.randomUUID(), owner, customerId, ipHash, now),
      db.prepare(
        `INSERT INTO customer_consents (id, owner, customer_id, consent_type, granted, policy_version, ip_hash, created_at)
         VALUES (?, ?, ?, 'marketing', ?, '2.0', ?, ?)`,
      ).bind('con-' + crypto.randomUUID(), owner, customerId, marketing, ipHash, now),
      db.prepare(
        `INSERT INTO customer_tokens (id, owner, customer_id, purpose, token_hash, expires_at, created_at)
         VALUES (?, ?, ?, 'verify_email', ?, ?, ?)`,
      ).bind('tok-' + crypto.randomUUID(), owner, customerId, verifyTokenHash, verifyExpires, now),
    ]);

    const origin = (env.KORE_STORE_ORIGIN || url.origin).replace(/\/$/, '');
    await sendNotification(db, env, {
      owner,
      template: 'welcome',
      recipient: email,
      data: { name, verifyUrl: `${origin}/conta#verify=${verifyTokenRaw}` },
      referenceType: 'customer',
      referenceId: customerId,
      isDemo: demo,
    });

    const ses = await createSessionForCustomer(request, db, env, owner, customerId);
    const clearCartCookie = await mergeGuestCartOnLogin(request, db, owner, customerId);
    const cookies = [ses.cookie, ...(clearCartCookie ? [clearCartCookie] : [])];
    return Response.json({
      ok: true,
      customer: { id: customerId, name, email, emailVerified: false, cpf, phone },
      csrfToken: ses.csrfToken,
    }, { status: 201, headers: appendCookies(privateHeaders, cookies) });
  }

  if (path === '/api/store/auth/login' && request.method === 'POST') {
    verifySameOrigin(request);
    const ipHash = await clientIpHash(request);
    const body = await readJsonBody(request, 8192);
    const email = normalizeEmail(body.email);
    await checkRateLimit(db, `auth_login:${owner}:${ipHash}:${await sha256Hex(email)}`, 10, 300);

    const customer = await db.prepare(
      `SELECT id, name, email, email_verified AS emailVerified, cpf, phone, password_hash AS passwordHash, password_salt AS passwordSalt, status
       FROM customers WHERE owner = ? AND email = ?`,
    ).bind(owner, email).first();

    if (!customer || customer.status !== 'active' || !(await verifyPassword(body.password, customer.passwordHash, customer.passwordSalt))) {
      throw new InputError('E-mail ou senha inválidos.', 401);
    }

    if (passwordNeedsUpgrade(customer.passwordSalt)) {
      const upgraded = await hashPassword(body.password);
      await db.prepare('UPDATE customers SET password_hash = ?, password_salt = ?, updated_at = ? WHERE owner = ? AND id = ?')
        .bind(upgraded.hash, upgraded.salt, new Date().toISOString(), owner, customer.id).run();
    }

    customer.name = await revealSensitive(env, 'customer:' + owner + ':' + customer.id + ':name', customer.name);
    customer.cpf = await revealSensitive(env, 'customer:' + owner + ':' + customer.id + ':cpf', customer.cpf);
    customer.phone = await revealSensitive(env, 'customer:' + owner + ':' + customer.id + ':phone', customer.phone);

    const ses = await createSessionForCustomer(request, db, env, owner, customer.id);
    const clearCartCookie = await mergeGuestCartOnLogin(request, db, owner, customer.id);
    const cookies = [ses.cookie, ...(clearCartCookie ? [clearCartCookie] : [])];
    return Response.json({
      ok: true,
      customer: {
        id: customer.id,
        name: customer.name,
        email: customer.email,
        emailVerified: Boolean(customer.emailVerified),
        cpf: customer.cpf,
        phone: customer.phone,
      },
      csrfToken: ses.csrfToken,
    }, { headers: appendCookies(privateHeaders, cookies) });
  }

  if (path === '/api/store/auth/logout' && request.method === 'POST') {
    verifySameOrigin(request);
    const session = await getCustomerSession(request, db, env, owner);
    if (session) {
      requireCsrf(request, session);
      await db.prepare('UPDATE customer_sessions SET revoked_at = ? WHERE id = ?').bind(new Date().toISOString(), session.sessionId).run();
    }
    const clear = buildCookie(SESSION_COOKIE, '', { maxAge: 0, httpOnly: true, secure: secureCookie, sameSite: 'Lax' });
    return Response.json({ ok: true }, { headers: appendCookies(privateHeaders, [clear]) });
  }

  if (path === '/api/store/auth/forgot-password' && request.method === 'POST') {
    verifySameOrigin(request);
    const ipHash = await clientIpHash(request);
    await checkRateLimit(db, `auth_forgot:${owner}:${ipHash}`, 5, 600);
    const body = await readJsonBody(request, 4096);
    const email = normalizeEmail(body.email);
    const customer = await db.prepare(`SELECT id, name, email, status FROM customers WHERE owner = ? AND email = ?`).bind(owner, email).first();
    if (customer && customer.status === 'active') {
      const rawTok = randomToken(32);
      const tokHash = await sha256Hex(rawTok);
      const now = new Date().toISOString();
      const exp = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      await db.prepare(
        `INSERT INTO customer_tokens (id, owner, customer_id, purpose, token_hash, expires_at, created_at)
         VALUES (?, ?, ?, 'reset_password', ?, ?, ?)`,
      ).bind('tok-' + crypto.randomUUID(), owner, customer.id, tokHash, exp, now).run();
      const origin = (env.KORE_STORE_ORIGIN || url.origin).replace(/\/$/, '');
      await sendNotification(db, env, {
        owner,
        template: 'reset_password',
        recipient: customer.email,
        data: { name: customer.name, resetUrl: `${origin}/conta#reset=${rawTok}` },
        referenceType: 'customer',
        referenceId: customer.id,
        isDemo: demo,
      });
    }
    return Response.json({ ok: true, message: 'Se o e-mail estiver cadastrado, enviaremos as instruções de recuperação.' }, { headers: privateHeaders });
  }

  if (path === '/api/store/auth/reset-password' && request.method === 'POST') {
    verifySameOrigin(request);
    const body = await readJsonBody(request, 4096);
    const rawToken = str(body.token, 'token de recuperação', 128, true);
    const tokHash = await sha256Hex(rawToken);
    const now = new Date().toISOString();
    const tokenClaim = `${now}:${crypto.randomUUID()}`;
    const row = await db.prepare(
      `SELECT id, customer_id AS customerId FROM customer_tokens
       WHERE owner = ? AND purpose = 'reset_password' AND token_hash = ? AND used_at IS NULL AND expires_at > ?`,
    ).bind(owner, tokHash, now).first();
    if (!row) throw new InputError('Link de recuperação inválido ou expirado.', 400);

    const { hash, salt } = await hashPassword(body.password);
    const consumed = await db.batch([
      db.prepare(`UPDATE customer_tokens SET used_at = ? WHERE id = ? AND owner = ? AND purpose = 'reset_password' AND token_hash = ? AND used_at IS NULL AND expires_at > ?`)
        .bind(tokenClaim, row.id, owner, tokHash, now),
      db.prepare(`UPDATE customers SET password_hash = ?, password_salt = ?, updated_at = ? WHERE owner = ? AND id = ?
        AND EXISTS (SELECT 1 FROM customer_tokens WHERE id = ? AND owner = ? AND customer_id = ? AND used_at = ?)`)
        .bind(hash, salt, now, owner, row.customerId, row.id, owner, row.customerId, tokenClaim),
      db.prepare(`UPDATE customer_tokens SET used_at = ? WHERE owner = ? AND customer_id = ? AND purpose = 'reset_password' AND used_at IS NULL
        AND EXISTS (SELECT 1 FROM customer_tokens WHERE id = ? AND owner = ? AND customer_id = ? AND used_at = ?)`)
        .bind(now, owner, row.customerId, row.id, owner, row.customerId, tokenClaim),
      db.prepare(`UPDATE customer_sessions SET revoked_at = ? WHERE owner = ? AND customer_id = ? AND revoked_at IS NULL
        AND EXISTS (SELECT 1 FROM customer_tokens WHERE id = ? AND owner = ? AND customer_id = ? AND used_at = ?)`)
        .bind(now, owner, row.customerId, row.id, owner, row.customerId, tokenClaim),
    ]);
    if (!consumed[1].meta.changes) throw new InputError('Link de recuperação inválido ou expirado.', 400);
    return Response.json({ ok: true }, { headers: privateHeaders });
  }

  if (path === '/api/store/auth/verify-email' && request.method === 'POST') {
    verifySameOrigin(request);
    const body = await readJsonBody(request, 4096);
    const rawToken = str(body.token, 'token de verificação', 128, true);
    const tokHash = await sha256Hex(rawToken);
    const now = new Date().toISOString();
    const tokenClaim = `${now}:${crypto.randomUUID()}`;
    const row = await db.prepare(
      `SELECT id, customer_id AS customerId FROM customer_tokens
       WHERE owner = ? AND purpose = 'verify_email' AND token_hash = ? AND used_at IS NULL AND expires_at > ?`,
    ).bind(owner, tokHash, now).first();
    if (!row) throw new InputError('Link de verificação inválido ou expirado.', 400);
    const consumed = await db.batch([
      db.prepare(`UPDATE customer_tokens SET used_at = ? WHERE id = ? AND owner = ? AND purpose = 'verify_email' AND token_hash = ? AND used_at IS NULL AND expires_at > ?`)
        .bind(tokenClaim, row.id, owner, tokHash, now),
      db.prepare(`UPDATE customers SET email_verified = 1, updated_at = ? WHERE owner = ? AND id = ?
        AND EXISTS (SELECT 1 FROM customer_tokens WHERE id = ? AND owner = ? AND customer_id = ? AND used_at = ?)`)
        .bind(now, owner, row.customerId, row.id, owner, row.customerId, tokenClaim),
    ]);
    if (!consumed[1].meta.changes) throw new InputError('Link de verificação inválido ou expirado.', 400);
    return Response.json({ ok: true }, { headers: privateHeaders });
  }

  // ---- CART ----
  if (path === '/api/store/cart') {
    const session = await getCustomerSession(request, db, env, owner);
    if (request.method === 'GET') {
      const { cart } = await resolveActiveCart(request, db, owner, session);
      const details = await computeCartDetails(db, owner, cart?.id);
      return Response.json(publicCartPayload(details), { headers: privateHeaders });
    }
    if (request.method === 'POST') {
      verifySameOrigin(request);
      if (session) requireCsrf(request, session);
      const body = await readJsonBody(request, 8192);
      const resolved = await resolveActiveCart(request, db, owner, session, { createIfMissing: true });
      const cart = resolved.cart;
      const setCookies = resolved.newGuestToken
        ? [buildCookie(CART_COOKIE, resolved.newGuestToken, { maxAge: CART_TTL_SECONDS, httpOnly: true, secure: secureCookie, sameSite: 'Lax' })]
        : [];
      const now = new Date().toISOString();

      if (body.action === 'clear') {
        await db.prepare('DELETE FROM cart_items WHERE owner = ? AND cart_id = ?').bind(owner, cart.id).run();
      } else if (body.action === 'remove') {
        const productId = id(body.productId);
        await db.prepare('DELETE FROM cart_items WHERE owner = ? AND cart_id = ? AND product_id = ?').bind(owner, cart.id, productId).run();
      } else if (body.action === 'set' || body.action === 'add') {
        const slugOrId = str(body.productId || body.slug, 'produto', 140, true);
        const product = await db.prepare(
          `SELECT id, sale_price AS salePrice, status, store_enabled AS storeEnabled, own_stock AS ownStock, reserved_stock AS reservedStock
           FROM products WHERE owner = ? AND (id = ? OR slug = ?) LIMIT 1`,
        ).bind(owner, slugOrId, slugOrId).first();
        if (!product || product.status !== 'active' || product.storeEnabled !== 1) {
          throw new InputError('Este produto não está disponível para venda no momento.', 404);
        }
        const qty = Number(body.quantity);
        if (!Number.isSafeInteger(qty) || qty < 0 || qty > 100) {
          throw new InputError('Informe uma quantidade entre 1 e 100.');
        }
        if (qty === 0) {
          await db.prepare('DELETE FROM cart_items WHERE owner = ? AND cart_id = ? AND product_id = ?').bind(owner, cart.id, product.id).run();
        } else {
          const existing = await db.prepare('SELECT quantity FROM cart_items WHERE owner = ? AND cart_id = ? AND product_id = ?')
            .bind(owner, cart.id, product.id).first();
          const finalQty = body.action === 'add' ? Math.min(100, (existing?.quantity || 0) + qty) : qty;
          await db.prepare(
            `INSERT INTO cart_items (owner, cart_id, product_id, quantity, unit_price_snapshot, added_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (owner, cart_id, product_id) DO UPDATE SET
               quantity = excluded.quantity,
               unit_price_snapshot = excluded.unit_price_snapshot,
               updated_at = excluded.updated_at`,
          ).bind(owner, cart.id, product.id, finalQty, product.salePrice, now, now).run();
        }
      } else {
        throw new InputError('Ação do carrinho inválida.');
      }

      await db.prepare('UPDATE carts SET updated_at = ? WHERE owner = ? AND id = ?').bind(now, owner, cart.id).run();
      const details = await computeCartDetails(db, owner, cart.id);
      return Response.json(publicCartPayload(details), { headers: appendCookies(privateHeaders, setCookies) });
    }
    throw new InputError('Método indisponível.', 405);
  }

  // ---- SHIPPING QUOTE ----
  if (path === '/api/store/shipping/quote' && request.method === 'POST') {
    verifySameOrigin(request);
    const session = await getCustomerSession(request, db, env, owner);
    const body = await readJsonBody(request, 4096);
    const { cart } = await resolveActiveCart(request, db, owner, session);
    const details = await computeCartDetails(db, owner, cart?.id);
    if (!details.items.length) throw new InputError('Seu carrinho está vazio.');
    const quote = await quoteShipping(env, {
      zipcode: body.zipcode,
      items: details.items,
      hasSupplierItems: details.hasSupplierItems,
      isDemo: demo,
    });
    return Response.json(quote, { headers: privateHeaders });
  }

  // ---- CHECKOUT ----
  if (path === '/api/store/checkout' && request.method === 'POST') {
    const session = await getCustomerSession(request, db, env, owner);
    if (!session) throw new InputError('Entre na sua conta para finalizar o pedido.', 401);
    requireCsrf(request, session);
    const ipHash = await clientIpHash(request);
    await checkRateLimit(db, `checkout:${owner}:${session.customerId}:${ipHash}`, 12, 300);

    const body = await readJsonBody(request, 16384);
    const idempotencyKey = id(body.idempotencyKey);

    const existingOrder = await db.prepare(
      `SELECT id, number, order_status AS orderStatus, payment_status AS paymentStatus, total
       FROM orders WHERE owner = ? AND idempotency_key = ? AND customer_id = ?`,
    ).bind(owner, idempotencyKey, session.customerId).first();
    if (existingOrder) {
      const payment = await db.prepare('SELECT * FROM payments WHERE owner = ? AND order_id = ? ORDER BY created_at DESC LIMIT 1')
        .bind(owner, existingOrder.id).first();
      return Response.json({ ok: true, deduplicated: true, order: existingOrder, payment }, { headers: privateHeaders });
    }

    const { cart } = await resolveActiveCart(request, db, owner, session);
    const cartDetails = await computeCartDetails(db, owner, cart?.id);
    if (!cartDetails.items.length) throw new InputError('Seu carrinho está vazio.');
    if (cartDetails.hasUnavailable) throw new InputError('Remova os itens indisponíveis antes de continuar.', 409);

    const cpf = normalizeCpf(body.cpf || session.cpf);
    const phone = normalizePhone(body.phone || session.phone);

    let address;
    if (body.addressId) {
      const addrId = id(body.addressId);
      address = await db.prepare(
        `SELECT id, recipient_name AS recipientName, zipcode, street, number, complement, district, city, state
         FROM customer_addresses WHERE owner = ? AND id = ? AND customer_id = ?`,
      ).bind(owner, addrId, session.customerId).first();
      if (!address) throw new InputError('Endereço selecionado não encontrado.', 404);
      for (const [property, column] of Object.entries({
        recipientName: 'recipient_name', zipcode: 'zipcode', street: 'street', number: 'number', complement: 'complement',
        district: 'district', city: 'city', state: 'state',
      })) {
        address[property] = await revealSensitive(env, 'address:' + owner + ':' + session.customerId + ':' + address.id + ':' + column, address[property]);
      }
    } else {
      address = validateAddressInput(body.address || {});
    }

    const quote = await quoteShipping(env, {
      zipcode: address.zipcode,
      items: cartDetails.items,
      hasSupplierItems: cartDetails.hasSupplierItems,
      isDemo: demo,
    });
    const selectedOption = quote.options.find(opt => opt.id === body.shippingOptionId);
    if (!selectedOption || body.reviewedFreight !== selectedOption.freightCents ||
        body.reviewedTotal !== cartDetails.subtotal + selectedOption.freightCents ||
        JSON.stringify(body.reviewedItems) !== JSON.stringify(basketReview(cartDetails.items))) {
      throw new InputError('O carrinho ou a entrega mudou. Revise os itens e selecione o frete novamente.', 409);
    }

    if (selectedOption.id === 'manual-quote') {
      throw new InputError('O frete ainda não tem valor confirmado. Configure uma cotação ou selecione a retirada antes de pagar.', 409);
    }
    const paymentMethod = String(body.paymentMethod || 'pix');
    if (!['pix', 'credit_card', 'debit_card'].includes(paymentMethod)) {
      throw new InputError('Forma de pagamento inválida.');
    }
    if (!cartDetails.requiresSupplierConfirmation) {
      const methods = paymentConfig(env, demo);
      if (!methods.configured || !methods.supportedMethods.includes(paymentMethod)) {
        throw new InputError('A forma de pagamento não está disponível neste ambiente.', 503);
      }
    }

    const now = new Date().toISOString();
    const orderId = 'ord-' + crypto.randomUUID();
    const orderNumber = 'KR-' + now.slice(2, 10).replaceAll('-', '') + '-' + orderId.slice(4, 10).toUpperCase();
    const subtotal = cartDetails.subtotal;
    const freight = selectedOption.freightCents;
    const discount = 0;
    const total = subtotal - discount + freight;

    const ownItems = cartDetails.items.filter(item => item.fulfillmentSource === 'own_stock');
    const reservationExpiry = new Date(Date.now() + 30 * 60 * 1000).toISOString();



    const initialOrderStatus = cartDetails.requiresSupplierConfirmation ? 'awaiting_confirmation' : 'pending_payment';
    const notes = str(body.notes, 'observações do pedido', 500);
    const protectedCustomerCpf = await protectSensitive(env, 'customer:' + owner + ':' + session.customerId + ':cpf', cpf);
    const protectedCustomerPhone = await protectSensitive(env, 'customer:' + owner + ':' + session.customerId + ':phone', phone);
    const protectedOrderName = await protectSensitive(env, 'order:' + owner + ':' + orderId + ':customer_name', session.name);
    const protectedOrderCpf = await protectSensitive(env, 'order:' + owner + ':' + orderId + ':customer_cpf', cpf);
    const protectedOrderPhone = await protectSensitive(env, 'order:' + owner + ':' + orderId + ':customer_phone', phone);
    const protectedOrderAddress = await protectSensitiveJson(env, 'order:' + owner + ':' + orderId + ':shipping_address_json', address);

    await reserveOwnStockForOrder(db, owner, orderId, ownItems, reservationExpiry);
    try {
      const statements = [
        db.prepare(
          `UPDATE customers SET cpf = ?, phone = ?, updated_at = ? WHERE owner = ? AND id = ?`,
        ).bind(protectedCustomerCpf, protectedCustomerPhone, now, owner, session.customerId),
        db.prepare(
          `INSERT INTO orders (
            owner, id, number, idempotency_key, customer_id, customer_name, customer_email, customer_cpf, customer_phone,
            shipping_address_json, channel, order_status, payment_status, fiscal_status, shipping_status, return_status,
            subtotal, discount, freight, fees, total, payment_method, shipping_method, shipping_carrier, shipping_service,
            shipping_days, requires_supplier_confirmation, notes, ordered_day, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'storefront', ?, 'pending', 'none', 'pending', 'none', ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          owner, orderId, orderNumber, idempotencyKey, session.customerId, protectedOrderName, session.email, protectedOrderCpf, protectedOrderPhone,
          protectedOrderAddress, initialOrderStatus, subtotal, discount, freight, total, paymentMethod,
          selectedOption.method, selectedOption.carrier, selectedOption.service, selectedOption.estimatedDays,
          cartDetails.requiresSupplierConfirmation ? 1 : 0, notes, today(), now, now,
        ),
        ...cartDetails.items.map((item, index) => db.prepare(
          `INSERT INTO order_items (
            owner, id, order_id, product_id, sku, product_name, quantity, unit_price, unit_cost, discount, tax_amount, total,
            fulfillment_source, supplier_id, supplier_confirmed, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?)`,
        ).bind(
          owner, `${orderId}-item-${index + 1}`, orderId, item.productId, item.sku, item.name, item.quantity,
          item.unitPrice, item._supplierCost || 0, item.lineTotal, item.fulfillmentSource, item._supplierId,
          item.fulfillmentSource === 'own_stock' ? 1 : 0, now,
        )),
        db.prepare(
          `INSERT INTO order_status_history (id, owner, order_id, domain, from_status, to_status, reason, actor_type, actor_id, created_at)
           VALUES (?, ?, ?, 'order', '', ?, ?, 'customer', ?, ?)`,
        ).bind('osh-' + crypto.randomUUID(), owner, orderId, initialOrderStatus,
          cartDetails.requiresSupplierConfirmation ? 'Pedido criado aguardando confirmação de fornecedor' : 'Pedido criado no checkout',
          session.customerId, now),
        db.prepare(`UPDATE carts SET status = 'converted', updated_at = ? WHERE owner = ? AND id = ?`).bind(now, owner, cart.id),
      ];

      await db.batch(statements);
    } catch (error) {
      await releaseOrderReservations(db, owner, orderId, 'Falha na gravação do pedido', 'system', 'released');
      throw error;
    }

    const orderRow = await db.prepare('SELECT * FROM orders WHERE owner = ? AND id = ?').bind(owner, orderId).first();
    let payment = null;
    if (!cartDetails.requiresSupplierConfirmation) {
      try {
        payment = await createPaymentCharge(db, env, {
          owner,
          order: orderRow,
          method: paymentMethod,
          installments: body.installments || 1,
          cardToken: str(body.cardToken, 'token do cartão', 256),
          paymentMethodId: str(body.paymentMethodId, 'bandeira do cartão', 40),
          origin: env.KORE_STORE_ORIGIN || url.origin,
          idempotencyKey: 'pay-' + idempotencyKey,
          isDemo: demo,
        });
      } catch (payError) {
        // Keep order in pending_payment so customer can retry payment or view explicit error
        payment = { error: payError.message, status: 'failed' };
      }
    }

    await sendNotification(db, env, {
      owner,
      template: cartDetails.requiresSupplierConfirmation ? 'awaiting_confirmation' : 'order_received',
      recipient: session.email,
      data: { name: session.name, orderNumber, totalFormatted: formatBrl(total) },
      referenceType: 'order',
      referenceId: orderId,
      idempotencyKey: `order_created:${orderId}`,
      isDemo: demo,
    });

    return Response.json({
      ok: true,
      order: {
        id: orderId,
        number: orderNumber,
        orderStatus: orderRow.order_status,
        paymentStatus: orderRow.payment_status,
        requiresSupplierConfirmation: Boolean(orderRow.requires_supplier_confirmation),
        subtotal,
        freight,
        total,
        shippingOption: selectedOption,
      },
      payment,
    }, { status: 201, headers: privateHeaders });
  }

  // ---- AUTHENTICATED CUSTOMER ACCOUNT ROUTES ----
  const session = await getCustomerSession(request, db, env, owner);
  if (!session) throw new InputError('Entre na sua conta para acessar esta área.', 401);

  if (path === '/api/store/account/profile' && request.method === 'POST') {
    requireCsrf(request, session);
    const body = await readJsonBody(request, 8192);
    const name = str(body.name, 'nome completo', 120, true);
    const cpf = body.cpf ? normalizeCpf(body.cpf, false) : '';
    const phone = body.phone ? normalizePhone(body.phone, false) : '';
    const marketing = body.marketingConsent === true ? 1 : 0;
    const whatsapp = body.whatsappConsent === true ? 1 : 0;
    const now = new Date().toISOString();
    const ipHash = await clientIpHash(request);
    const protectedName = await protectSensitive(env, 'customer:' + owner + ':' + session.customerId + ':name', name);
    const protectedCpf = await protectSensitive(env, 'customer:' + owner + ':' + session.customerId + ':cpf', cpf);
    const protectedPhone = await protectSensitive(env, 'customer:' + owner + ':' + session.customerId + ':phone', phone);
    await db.batch([
      db.prepare(
        `UPDATE customers SET name = ?, cpf = ?, phone = ?, marketing_consent = ?, whatsapp_consent = ?, updated_at = ?
         WHERE owner = ? AND id = ?`,
      ).bind(protectedName, protectedCpf, protectedPhone, marketing, whatsapp, now, owner, session.customerId),
      db.prepare(
        `INSERT INTO customer_consents (id, owner, customer_id, consent_type, granted, policy_version, ip_hash, created_at)
         VALUES (?, ?, ?, 'marketing', ?, '2.0', ?, ?)`,
      ).bind('con-' + crypto.randomUUID(), owner, session.customerId, marketing, ipHash, now),
    ]);
    return Response.json({ ok: true }, { headers: privateHeaders });
  }

  if (path === '/api/store/account/sessions') {
    if (request.method === 'GET') {
      const rows = await db.prepare(
        `SELECT id, user_agent AS userAgent, created_at AS createdAt, last_seen_at AS lastSeenAt, expires_at AS expiresAt
         FROM customer_sessions WHERE owner = ? AND customer_id = ? AND revoked_at IS NULL AND expires_at > ?
         ORDER BY last_seen_at DESC`,
      ).bind(owner, session.customerId, new Date().toISOString()).all();
      return Response.json({
        sessions: rows.results.map(r => ({ ...r, current: r.id === session.sessionId })),
      }, { headers: privateHeaders });
    }
    if (request.method === 'POST') {
      requireCsrf(request, session);
      const body = await readJsonBody(request, 4096);
      const now = new Date().toISOString();
      if (body.allOthers) {
        await db.prepare(
          `UPDATE customer_sessions SET revoked_at = ? WHERE owner = ? AND customer_id = ? AND id <> ? AND revoked_at IS NULL`,
        ).bind(now, owner, session.customerId, session.sessionId).run();
      } else {
        const targetId = id(body.sessionId);
        await db.prepare(
          `UPDATE customer_sessions SET revoked_at = ? WHERE owner = ? AND customer_id = ? AND id = ?`,
        ).bind(now, owner, session.customerId, targetId).run();
      }
      return Response.json({ ok: true }, { headers: privateHeaders });
    }
  }

  if (path === '/api/store/account/addresses') {
    if (request.method === 'GET') {
      const rows = await db.prepare(
        `SELECT id, label, recipient_name AS recipientName, zipcode, street, number, complement, district, city, state, is_default AS isDefault
         FROM customer_addresses WHERE owner = ? AND customer_id = ? ORDER BY is_default DESC, updated_at DESC`,
      ).bind(owner, session.customerId).all();
      const addresses = await Promise.all(rows.results.map(async address => {
        for (const [property, column] of Object.entries({
          label: 'label', recipientName: 'recipient_name', zipcode: 'zipcode', street: 'street', number: 'number',
          complement: 'complement', district: 'district', city: 'city', state: 'state',
        })) address[property] = await revealSensitive(env, 'address:' + owner + ':' + session.customerId + ':' + address.id + ':' + column, address[property]);
        return address;
      }));
      return Response.json({ addresses }, { headers: privateHeaders });
    }
    if (request.method === 'POST') {
      requireCsrf(request, session);
      const body = await readJsonBody(request, 8192);
      const now = new Date().toISOString();
      if (body.action === 'delete') {
        const addrId = id(body.addressId);
        await db.prepare('DELETE FROM customer_addresses WHERE owner = ? AND id = ? AND customer_id = ?')
          .bind(owner, addrId, session.customerId).run();
        return Response.json({ ok: true }, { headers: privateHeaders });
      }
      const data = validateAddressInput(body);
      const addrId = body.id ? id(body.id) : 'adr-' + crypto.randomUUID();
      const encrypted = {};
      for (const [property, column] of Object.entries({
        label: 'label', recipientName: 'recipient_name', zipcode: 'zipcode', street: 'street', number: 'number',
        complement: 'complement', district: 'district', city: 'city', state: 'state',
      })) encrypted[property] = await protectSensitive(env, 'address:' + owner + ':' + session.customerId + ':' + addrId + ':' + column, data[property]);
      const statements = [];
      if (data.isDefault) {
        statements.push(db.prepare('UPDATE customer_addresses SET is_default = 0 WHERE owner = ? AND customer_id = ?').bind(owner, session.customerId));
      }
      if (body.id) {
        statements.push(db.prepare(
          `UPDATE customer_addresses SET label = ?, recipient_name = ?, zipcode = ?, street = ?, number = ?, complement = ?, district = ?, city = ?, state = ?, is_default = ?, updated_at = ?
           WHERE owner = ? AND id = ? AND customer_id = ?`,
        ).bind(encrypted.label, encrypted.recipientName, encrypted.zipcode, encrypted.street, encrypted.number, encrypted.complement, encrypted.district, encrypted.city, encrypted.state, data.isDefault, now, owner, addrId, session.customerId));
      } else {
        statements.push(db.prepare(
          `INSERT INTO customer_addresses (owner, id, customer_id, label, recipient_name, zipcode, street, number, complement, district, city, state, is_default, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(owner, addrId, session.customerId, encrypted.label, encrypted.recipientName, encrypted.zipcode, encrypted.street, encrypted.number, encrypted.complement, encrypted.district, encrypted.city, encrypted.state, data.isDefault, now, now));
      }
      await db.batch(statements);
      return Response.json({ ok: true, id: addrId }, { headers: privateHeaders });
    }
  }

  if (path === '/api/store/account/orders' && request.method === 'GET') {
    const rows = await db.prepare(
      `SELECT id, number, order_status AS orderStatus, payment_status AS paymentStatus, fiscal_status AS fiscalStatus,
              shipping_status AS shippingStatus, return_status AS returnStatus, subtotal, freight, total,
              payment_method AS paymentMethod, shipping_carrier AS shippingCarrier, shipping_service AS shippingService,
              requires_supplier_confirmation AS requiresSupplierConfirmation, ordered_day AS day, created_at AS createdAt
       FROM orders WHERE owner = ? AND customer_id = ? ORDER BY created_at DESC LIMIT 100`,
    ).bind(owner, session.customerId).all();
    return Response.json({ orders: rows.results }, { headers: privateHeaders });
  }

  const orderMatch = path.match(/^\/api\/store\/account\/orders\/([^/]+)(?:\/(pay|cancel|return))?$/);
  if (orderMatch) {
    const orderNumber = decodeURIComponent(orderMatch[1]);
    const subAction = orderMatch[2] || '';
    const order = await db.prepare(
      `SELECT * FROM orders WHERE owner = ? AND number = ? AND customer_id = ?`,
    ).bind(owner, orderNumber, session.customerId).first();
    if (!order) throw new InputError('Pedido não encontrado.', 404);

    if (!subAction && request.method === 'GET') {
      const [items, history, payments, shipments, events, invoice, returns] = await db.batch([
        db.prepare(
          `SELECT id, product_id AS productId, sku, product_name AS productName, quantity, unit_price AS unitPrice,
                  total, fulfillment_source AS fulfillmentSource
           FROM order_items WHERE owner = ? AND order_id = ?`,
        ).bind(owner, order.id),
        db.prepare(
          `SELECT domain, from_status AS fromStatus, to_status AS toStatus, reason, created_at AS createdAt
           FROM order_status_history WHERE owner = ? AND order_id = ? ORDER BY created_at DESC`,
        ).bind(owner, order.id),
        db.prepare(
          `SELECT id, provider, method, status, amount, installments, pix_copy_paste AS pixCopyPaste,
                  pix_qr_code_base64 AS pixQrCodeBase64, checkout_url AS checkoutUrl, expires_at AS expiresAt, paid_at AS paidAt, created_at AS createdAt
           FROM payments WHERE owner = ? AND order_id = ? ORDER BY created_at DESC`,
        ).bind(owner, order.id),
        db.prepare(
          `SELECT id, carrier, service, method, tracking_code AS trackingCode, status, estimated_days AS estimatedDays, shipped_at AS shippedAt, delivered_at AS deliveredAt
           FROM shipments WHERE owner = ? AND order_id = ? ORDER BY created_at ASC`,
        ).bind(owner, order.id),
        db.prepare(
          `SELECT e.shipment_id AS shipmentId, e.status, e.description, e.location, e.occurred_at AS occurredAt
           FROM shipment_events e JOIN shipments s ON s.owner = e.owner AND s.id = e.shipment_id
           WHERE e.owner = ? AND s.order_id = ? ORDER BY e.occurred_at DESC`,
        ).bind(owner, order.id),
        db.prepare(
          `SELECT status, number, access_key AS accessKey, xml_path AS xmlPath, danfe_path AS danfePath, environment
           FROM order_invoices WHERE owner = ? AND order_id = ? AND status = 'authorized' AND environment = ? ORDER BY updated_at DESC LIMIT 1`,
        ).bind(owner, order.id, env.FOCUS_NFE_ENV === 'producao' ? 'producao' : 'homologacao'),
        db.prepare(
          `SELECT id, reason, status, resolution_notes AS resolutionNotes, refund_amount AS refundAmount, created_at AS createdAt
           FROM order_returns WHERE owner = ? AND order_id = ? ORDER BY created_at DESC`,
        ).bind(owner, order.id),
      ]);
      const inv = invoice.results[0];
      return Response.json({
        order: {
          id: order.id,
          number: order.number,
          orderStatus: order.order_status,
          paymentStatus: order.payment_status,
          fiscalStatus: order.fiscal_status,
          shippingStatus: order.shipping_status,
          returnStatus: order.return_status,
          subtotal: order.subtotal,
          discount: order.discount,
          freight: order.freight,
          total: order.total,
          paymentMethod: order.payment_method,
          shippingMethod: order.shipping_method,
          shippingCarrier: order.shipping_carrier,
          shippingService: order.shipping_service,
          shippingDays: order.shipping_days,
          requiresSupplierConfirmation: Boolean(order.requires_supplier_confirmation),
          shippingAddress: await revealSensitiveJson(env, 'order:' + owner + ':' + order.id + ':shipping_address_json', order.shipping_address_json),
          orderedDay: order.ordered_day,
          createdAt: order.created_at,
        },
        items: items.results,
        history: history.results,
        payments: payments.results,
        shipments: shipments.results,
        shipmentEvents: events.results,
        invoice: inv ? {
          status: inv.status,
          number: inv.number,
          accessKey: inv.accessKey,
          hasXml: Boolean(inv.xmlPath),
          hasDanfe: Boolean(inv.danfePath),
        } : null,
        returns: returns.results,
        paymentConfigured: paymentConfig(env, demo).configured,
        paymentMethods: paymentConfig(env, demo).supportedMethods,
      }, { headers: privateHeaders });
    }

    if (subAction === 'pay' && request.method === 'POST') {
      requireCsrf(request, session);
      const body = await readJsonBody(request, 8192);
      const payment = await createPaymentCharge(db, env, {
        owner,
        order,
        method: String(body.paymentMethod || order.payment_method || 'pix'),
        installments: body.installments || 1,
        cardToken: str(body.cardToken, 'token do cartão', 256),
        paymentMethodId: str(body.paymentMethodId, 'bandeira', 40),
        origin: env.KORE_STORE_ORIGIN || url.origin,
        idempotencyKey: id(body.idempotencyKey),
        isDemo: demo,
      });
      return Response.json({ ok: true, payment }, { headers: privateHeaders });
    }

    if (subAction === 'cancel' && request.method === 'POST') {
      requireCsrf(request, session);
      const body = await readJsonBody(request, 4096);
      const reason = str(body.reason, 'motivo do cancelamento', 240) || 'Cancelado pelo cliente';
      const now = new Date().toISOString();
      if (['paid','partially_refunded','refunded'].includes(order.payment_status))
        throw new InputError('Pagamento recebido. Entre em contato com a equipe para revisar o pedido.', 409);
      if (['pending_payment', 'awaiting_confirmation'].includes(order.order_status)) {
        await db.batch([
          db.prepare(`UPDATE orders SET order_status = 'cancelled', payment_status = 'cancelled', shipping_status = 'cancelled', updated_at = ? WHERE owner = ? AND id = ?`)
            .bind(now, owner, order.id),
          db.prepare(`UPDATE payments SET status = 'cancelled', updated_at = ? WHERE owner = ? AND order_id = ? AND status IN ('pending', 'processing')`)
            .bind(now, owner, order.id),
          db.prepare(
            `INSERT INTO order_status_history (id, owner, order_id, domain, from_status, to_status, reason, actor_type, actor_id, created_at)
             VALUES (?, ?, ?, 'order', ?, 'cancelled', ?, 'customer', ?, ?)`,
          ).bind('osh-' + crypto.randomUUID(), owner, order.id, order.order_status, reason, session.customerId, now),
        ]);
        await releaseOrderReservations(db, owner, order.id, reason, session.customerId, 'released');
        return Response.json({ ok: true, orderStatus: 'cancelled' }, { headers: privateHeaders });
      }
      throw new InputError('Pedidos já pagos ou em expedição devem solicitar devolução/cancelamento pela equipe de atendimento.', 409);
    }

    if (subAction === 'return' && request.method === 'POST') {
      requireCsrf(request, session);
      const body = await readJsonBody(request, 4096);
      if (!['confirmed', 'preparing', 'shipped', 'delivered'].includes(order.order_status)) {
        throw new InputError('Este pedido não é elegível para solicitação de devolução ou cancelamento.', 409);
      }
      const reason = str(body.reason, 'motivo da solicitação', 500, true);
      const returnId = 'ret-' + crypto.randomUUID();
      const now = new Date().toISOString();
      await db.batch([
        db.prepare(
          `INSERT INTO order_returns (owner, id, order_id, customer_id, reason, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'requested', ?, ?)`,
        ).bind(owner, returnId, order.id, session.customerId, reason, now, now),
        db.prepare(`UPDATE orders SET return_status = 'requested', updated_at = ? WHERE owner = ? AND id = ?`).bind(now, owner, order.id),
        db.prepare(
          `INSERT INTO order_status_history (id, owner, order_id, domain, from_status, to_status, reason, actor_type, actor_id, created_at)
           VALUES (?, ?, ?, 'return', ?, 'requested', ?, 'customer', ?, ?)`,
        ).bind('osh-' + crypto.randomUUID(), owner, order.id, order.return_status, reason, session.customerId, now),
      ]);
      return Response.json({ ok: true, id: returnId }, { status: 201, headers: privateHeaders });
    }
  }

  if (path === '/api/store/account/privacy-export' && request.method === 'GET') {
    const [addresses, consents, orders] = await db.batch([
      db.prepare('SELECT id, label, recipient_name AS recipientName, zipcode, street, number, complement, district, city, state FROM customer_addresses WHERE owner = ? AND customer_id = ?')
        .bind(owner, session.customerId),
      db.prepare('SELECT consent_type AS consentType, granted, policy_version AS policyVersion, created_at AS createdAt FROM customer_consents WHERE owner = ? AND customer_id = ? ORDER BY created_at DESC')
        .bind(owner, session.customerId),
      db.prepare('SELECT number, order_status AS orderStatus, payment_status AS paymentStatus, total, ordered_day AS day, created_at AS createdAt FROM orders WHERE owner = ? AND customer_id = ? ORDER BY created_at DESC')
        .bind(owner, session.customerId),
    ]);
    const exportedAddresses = await Promise.all(addresses.results.map(async address => {
      const result = { ...address };
      for (const column of ['label', 'recipientName', 'zipcode', 'street', 'number', 'complement', 'district', 'city', 'state']) {
        const dbColumn = ({ recipientName: 'recipient_name' })[column] || column;
        result[column] = await revealSensitive(env, 'address:' + owner + ':' + session.customerId + ':' + address.id + ':' + dbColumn, address[column]);
      }
      return result;
    }));
    return Response.json({
      exportedAt: new Date().toISOString(),
      profile: {
        name: session.name,
        email: session.email,
        emailVerified: Boolean(session.emailVerified),
        cpf: session.cpf,
        phone: session.phone,
        privacyAcceptedAt: session.privacyAcceptedAt,
      },
      addresses: exportedAddresses,
      consents: consents.results,
      orders: orders.results,
    }, { headers: privateHeaders });
  }

  if (path === '/api/store/account/anonymize' && request.method === 'POST') {
    requireCsrf(request, session);
    const body = await readJsonBody(request, 2048);
    if (body.confirm !== 'ANONIMIZAR') {
      throw new InputError('Digite ANONIMIZAR para confirmar a exclusão dos seus dados pessoais.');
    }
    const now = new Date().toISOString();
    const anonEmail = `anon-${session.customerId}@anonymized.kore.local`;
    await db.batch([
      db.prepare(
        `UPDATE customers SET name = 'Cliente anonimizado', email = ?, cpf = '', phone = '', password_hash = 'revoked', password_salt = 'revoked',
         status = 'anonymized', marketing_consent = 0, whatsapp_consent = 0, updated_at = ?
         WHERE owner = ? AND id = ?`,
      ).bind(anonEmail, now, owner, session.customerId),
      db.prepare('DELETE FROM customer_addresses WHERE owner = ? AND customer_id = ?').bind(owner, session.customerId),
      db.prepare('UPDATE customer_sessions SET revoked_at = ? WHERE owner = ? AND customer_id = ? AND revoked_at IS NULL').bind(now, owner, session.customerId),
    ]);
    const clear = buildCookie(SESSION_COOKIE, '', { maxAge: 0, httpOnly: true, secure: secureCookie, sameSite: 'Lax' });
    return Response.json({ ok: true }, { headers: appendCookies(privateHeaders, [clear]) });
  }

  throw new InputError('Rota de conta ou carrinho não encontrada.', 404);
}
