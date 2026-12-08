import { InputError } from './input.mjs';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const envelopePrefix = 'kore.enc.v1.';

function decodeBase64(value) {
  const normalized = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(normalized);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function encodeBase64(value) {
  let binary = '';
  for (const byte of new Uint8Array(value)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function keySet(env) {
  const activeId = String(env?.KORE_DATA_ACTIVE_KEY_ID || '').trim();
  let keys;
  try { keys = JSON.parse(env?.KORE_DATA_KEYS || '{}'); } catch {
    throw new InputError('A configuração de proteção de dados está inválida.', 503);
  }
  if (!activeId || !/^[A-Za-z0-9_-]{1,32}$/.test(activeId) || !keys || typeof keys !== 'object' || Array.isArray(keys)) {
    throw new InputError('A proteção de dados não está configurada.', 503);
  }
  const active = keys[activeId];
  if (typeof active !== 'string') throw new InputError('A chave ativa de proteção de dados está ausente.', 503);
  let raw;
  try { raw = decodeBase64(active); } catch { throw new InputError('A chave de proteção de dados está inválida.', 503); }
  if (raw.byteLength !== 32) throw new InputError('A chave de proteção de dados deve ter 32 bytes.', 503);
  return { activeId, keys };
}

export function activeDataKeyId(env) {
  return keySet(env).activeId;
}

async function importKey(value) {
  let raw;
  try { raw = decodeBase64(value); } catch { throw new InputError('A chave de proteção de dados está inválida.', 503); }
  if (raw.byteLength !== 32) throw new InputError('A chave de proteção de dados deve ter 32 bytes.', 503);
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

function associatedData(context) {
  return encoder.encode('KORE|PII|v1|' + String(context));
}

function parseEnvelope(value) {
  const parts = String(value).split('.');
  if (parts.length !== 6 || parts[0] !== 'kore' || parts[1] !== 'enc' || parts[2] !== 'v1' || !/^[A-Za-z0-9_-]{1,32}$/.test(parts[3])) {
    throw new InputError('Os dados protegidos estão inválidos.', 503);
  }
  return { keyId: parts[3], iv: parts[4], cipher: parts[5] };
}

async function decryptEnvelope(env, context, envelope) {
  const { keys } = keySet(env);
  const secret = keys[envelope.keyId];
  if (typeof secret !== 'string') throw new InputError('Uma chave histórica de proteção de dados está ausente.', 503);
  try {
    const key = await importKey(secret);
    const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decodeBase64(envelope.iv), additionalData: associatedData(context), tagLength: 128 },
      key, decodeBase64(envelope.cipher));
    return decoder.decode(clear);
  } catch {
    throw new InputError('Não foi possível autenticar os dados protegidos.', 503);
  }
}

export function isProtectedValue(value) {
  return typeof value === 'string' && value.startsWith(envelopePrefix);
}

export async function protectSensitive(env, context, value) {
  if (value == null || value === '') return '';
  const clear = String(value);
  const { activeId, keys } = keySet(env);
  if (isProtectedValue(clear)) {
    const envelope = parseEnvelope(clear);
    if (envelope.keyId === activeId) return clear;
    return protectSensitive(env, context, await decryptEnvelope(env, context, envelope));
  }
  const key = await importKey(keys[activeId]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: associatedData(context), tagLength: 128 }, key, encoder.encode(clear));
  return envelopePrefix + activeId + '.' + encodeBase64(iv) + '.' + encodeBase64(cipher);
}

export async function revealSensitive(env, context, value) {
  if (value == null || value === '') return '';
  if (!isProtectedValue(value)) {
    if (env?.KORE_ENV === 'production') {
      throw new InputError('Há dados pessoais legados sem proteção; execute a rotina de proteção antes de continuar.', 503);
    }
    return String(value);
  }
  return decryptEnvelope(env, context, parseEnvelope(value));
}

export async function protectSensitiveJson(env, context, value) {
  return protectSensitive(env, context, JSON.stringify(value ?? {}));
}

export async function revealSensitiveJson(env, context, value) {
  const clear = await revealSensitive(env, context, value);
  if (!clear) return {};
  try { return JSON.parse(clear); } catch { throw new InputError('Os dados pessoais do pedido estão inválidos.', 503); }
}
