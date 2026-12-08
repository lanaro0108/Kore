import { InputError } from './input.mjs';

const encoder = new TextEncoder();

export const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

export function randomToken(bytes = 32) {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return Array.from(buffer, b => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(String(value)));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

export async function hmacSha256Hex(secret, payload) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return Array.from(new Uint8Array(sig), b => b.toString(16).padStart(2, '0')).join('');
}

export function timingSafeEqual(a, b) {
  const left = encoder.encode(String(a || ''));
  const right = encoder.encode(String(b || ''));
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left[i] ^ right[i];
  return diff === 0;
}

export async function hashPassword(password, saltHex = randomToken(16)) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128 || encoder.encode(password).byteLength > 512) {
    throw new InputError('A senha deve ter entre 8 e 128 caracteres.');
  }
  const salt = randomToken(16);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: encoder.encode(salt), iterations: 600000, hash: 'SHA-256' },
    keyMaterial,
    256,
  );
  const hash = Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, '0')).join('');
  return { hash, salt: `pbkdf2-sha256$2$600000$${salt}` };
}

export async function verifyPassword(password, expectedHash, saltValue) {
  if (typeof password !== 'string' || password.length < 1 || password.length > 128 || encoder.encode(password).byteLength > 512 || !expectedHash || !saltValue) return false;
  const versioned = /^pbkdf2-sha256\$(\d+)\$(\d+)\$([a-f0-9]{32})$/.exec(saltValue);
  const iterations = versioned ? Number(versioned[2]) : 100000;
  const salt = versioned ? versioned[3] : saltValue;
  if (!Number.isInteger(iterations) || iterations < 100000 || iterations > 1000000 || !/^[a-f0-9]{32}$/i.test(salt)) return false;
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: encoder.encode(salt), iterations, hash: 'SHA-256' },
    keyMaterial,
    256,
  );
  const hash = Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, '0')).join('');
  return timingSafeEqual(hash, expectedHash);
}

export function passwordNeedsUpgrade(saltValue) {
  return !/^pbkdf2-sha256\$2\$600000\$[a-f0-9]{32}$/i.test(String(saltValue || ''));
}

export function parseCookies(request) {
  const header = request.headers.get('cookie') || '';
  const cookies = Object.create(null);
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    const raw = part.slice(index + 1).trim();
    try { cookies[name] = decodeURIComponent(raw); } catch { cookies[name] = raw; }
  }
  return cookies;
}

export function buildCookie(name, value, { maxAge, httpOnly = true, secure = false, sameSite = 'Lax', path = '/' } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, `SameSite=${sameSite}`];
  if (maxAge != null) parts.push(`Max-Age=${Math.max(0, Math.trunc(maxAge))}`);
  if (httpOnly) parts.push('HttpOnly');
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function verifySameOrigin(request) {
  const url = new URL(request.url);
  const secFetchSite = request.headers.get('sec-fetch-site');
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    throw new InputError('Origem da requisição não permitida.', 403);
  }
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) {
    throw new InputError('Origem da requisição inválida.', 403);
  }
}

export function normalizeEmail(value, required = true) {
  const clean = String(value || '').trim().toLowerCase();
  if (!clean && !required) return '';
  if (!clean || clean.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    throw new InputError('Informe um e-mail válido.');
  }
  return clean;
}

export function isValidCpf(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (!/^\d{11}$/.test(digits) || /^(\d)\1{10}$/.test(digits)) return false;
  for (let t = 9; t < 11; t++) {
    let sum = 0;
    for (let i = 0; i < t; i++) sum += Number(digits[i]) * (t + 1 - i);
    const digit = ((sum * 10) % 11) % 10;
    if (digit !== Number(digits[t])) return false;
  }
  return true;
}

export function normalizeCpf(value, required = true) {
  const digits = String(value || '').replace(/\D/g, '');
  if (!digits && !required) return '';
  if (!isValidCpf(digits)) throw new InputError('Informe um CPF válido.');
  return digits;
}

export function normalizeCep(value, required = true) {
  const digits = String(value || '').replace(/\D/g, '');
  if (!digits && !required) return '';
  if (!/^\d{8}$/.test(digits)) throw new InputError('Informe um CEP válido com 8 dígitos.');
  return digits;
}

export function normalizePhone(value, required = true) {
  const digits = String(value || '').replace(/\D/g, '');
  if (!digits && !required) return '';
  if (digits.length < 10 || digits.length > 13) throw new InputError('Informe um telefone válido com DDD.');
  return digits;
}

export function maskEmail(email) {
  const [user = '', domain = ''] = String(email || '').split('@');
  if (!domain) return '';
  return user.slice(0, 2) + '***@' + domain;
}

export function maskCpf(cpf) {
  const digits = String(cpf || '').replace(/\D/g, '');
  if (digits.length !== 11) return '';
  return '***.' + digits.slice(3, 6) + '.' + digits.slice(6, 9) + '-**';
}

export async function clientIpHash(request) {
  const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'local';
  return (await sha256Hex(ip.split(',')[0].trim())).slice(0, 16);
}

export async function checkRateLimit(db, key, limit, windowSeconds) {
  if (!db) return;
  const now = Math.floor(Date.now() / 1000);
  const resetAt = now + windowSeconds;
  await db.prepare(
    `INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.reset_at <= ? THEN 1 ELSE rate_limits.count + 1 END,
       reset_at = CASE WHEN rate_limits.reset_at <= ? THEN ? ELSE rate_limits.reset_at END`,
  ).bind(key, resetAt, now, now, resetAt).run();
  const row = await db.prepare('SELECT count, reset_at AS resetAt FROM rate_limits WHERE key = ?').bind(key).first();
  if (row && row.count > limit) {
    throw new InputError('Muitas tentativas em sequência. Aguarde alguns instantes e tente novamente.', 429);
  }
}

export async function readJsonBody(request, maxBytes = 32768) {
  const contentType = request.headers.get('content-type') || '';
  if (!contentType.toLowerCase().startsWith('application/json')) {
    throw new InputError('Formato de requisição inválido.', 415);
  }
  const raw = await request.text();
  if (raw.length > maxBytes) throw new InputError('A requisição excedeu o limite permitido.', 413);
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') throw new Error('Invalid');
    return parsed;
  } catch {
    throw new InputError('Dados JSON inválidos.');
  }
}
