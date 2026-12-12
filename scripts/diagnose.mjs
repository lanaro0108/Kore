const env = process.env;
const checks = [];
const add = (area, status, item, note) => checks.push({ area, status, item, note });
const present = key => typeof env[key] === 'string' && env[key].trim().length > 0;
function validCron(expression) {
  const ranges = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
  const fields = String(expression || '').trim().split(/\s+/);
  return fields.length === 5 && fields.every((field, index) => field.split(',').every(part => {
    const pieces = part.split('/');
    if (pieces.length > 2 || (pieces[1] != null && (!/^\d+$/.test(pieces[1]) || Number(pieces[1]) < 1 || Number(pieces[1]) > ranges[index][1] - ranges[index][0] + 1))) return false;
    if (pieces[0] === '*') return true;
    const bounds = pieces[0].split('-').map(Number);
    return bounds.length <= 2 && bounds.every(value => Number.isInteger(value) && value >= ranges[index][0] && value <= ranges[index][1]) &&
      (bounds.length === 1 || bounds[0] <= bounds[1]);
  }));
}

if (env.KORE_PUBLIC_DEMO === '0') {
  add('Build', /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(env.KORE_D1_DATABASE_ID || '') ? 'configured' : 'incomplete', 'D1 database ID', 'Build-time value; connectivity not checked.');
  add('Build', present('KORE_IMAGES_BUCKET') ? 'configured' : 'incomplete', 'R2 bucket name', 'Build-time value; bucket access not checked.');
  const cron = env.KORE_RECONCILIATION_CRON || '*/15 * * * *';
  add('Build', validCron(cron) ? 'configured' : 'invalid', 'Cron schedule', 'Build-time syntax check only; activation is confirmed in Cloudflare.');
} else {
  add('Build', 'demo', 'Public demo build', 'No commercial D1 or Cron Trigger is emitted.');
}

add('Store', present('KORE_STORE_OWNER') ? 'configured' : 'incomplete', 'Store owner', 'Runtime identity; never printed.');
add('Runtime', ['development', 'test', 'production'].includes(env.KORE_ENV) ? 'configured' : 'incomplete', 'KORE_ENV', 'Must match this environment; dashboard configuration is not visible to this local process.');
add('Store', /^https:\/\//i.test(env.KORE_STORE_ORIGIN || '') ? 'configured' : 'incomplete', 'Canonical store origin', 'Runtime value; DNS and TLS not checked.');
add('Access', present('KORE_ACCESS_ISSUER') === present('KORE_ACCESS_AUDIENCE') ? (present('KORE_ACCESS_ISSUER') ? 'configured' : 'unknown') : 'incomplete', 'Cloudflare Access identity', 'A managed Workers Access context can also supply identity; policy and MFA are not checked.');
add('Hostnames', present('KORE_STORE_HOST') && present('KORE_ADMIN_HOST') ? 'configured' : 'incomplete', 'Store/admin hostnames', 'Runtime routing; DNS and Access policy are not checked.');

let keyStatus = 'incomplete';
if (present('KORE_DATA_ACTIVE_KEY_ID') && present('KORE_DATA_KEYS')) try {
  const keys = JSON.parse(env.KORE_DATA_KEYS || '{}');
  const active = keys[env.KORE_DATA_ACTIVE_KEY_ID || ''];
  const bytes = Uint8Array.from(atob(active || ''), ch => ch.charCodeAt(0));
  keyStatus = bytes.byteLength === 32 ? 'configured' : 'invalid';
} catch { keyStatus = 'invalid'; }
add('Security', keyStatus, 'PII encryption keyring', 'Validates JSON shape and active key length only; key is never printed.');

const provider = String(env.KORE_PAYMENT_PROVIDER || '').toLowerCase();
if (provider === 'mercadopago') {
  add('Payments', present('MP_ACCESS_TOKEN') ? 'configured' : 'incomplete', 'Mercado Pago API', 'Credentials and connectivity are not tested.');
  add('Webhooks', present('MP_WEBHOOK_SECRET') ? 'configured' : 'incomplete', 'Mercado Pago signature secret', 'Webhook delivery and signature are not tested.');
} else if (provider === 'asaas') {
  add('Payments', present('ASAAS_API_KEY') ? 'configured' : 'incomplete', 'Asaas API', 'Credentials and connectivity are not tested.');
  add('Webhooks', present('ASAAS_WEBHOOK_TOKEN') ? 'configured' : 'incomplete', 'Asaas webhook token', 'Webhook delivery is not tested.');
} else {
  add('Payments', provider === 'sandbox' && env.KORE_ENV !== 'production' ? 'sandbox' : 'incomplete', 'Payment provider', 'Only local/sandbox behavior is inferred.');
}

const mailReady = present('KORE_EMAIL_FROM') && (present('RESEND_API_KEY') || present('MAILCHANNELS_API_KEY'));
add('Email', mailReady ? 'configured' : 'incomplete', 'Transactional email', 'DNS authentication and delivery are not tested.');
const fiscalMode = env.FOCUS_NFE_ENV === 'producao' ? 'production' : 'homologacao';
add('Fiscal', present('FOCUS_NFE_CNPJ') && present('FOCUS_NFE_IE') && present(fiscalMode === 'production' ? 'FOCUS_NFE_TOKEN_PRODUCAO' : 'FOCUS_NFE_TOKEN_HOMOLOGACAO') ? 'configured' : 'incomplete', 'Focus NFe', 'Issuer data format is not verified against the accounting setup; no NF-e request is sent.');
const logisticsReady = present('MELHOR_ENVIO_TOKEN') && /^\d{8}$/.test(String(env.KORE_ORIGIN_CEP || '').replace(/\D/g, ''));
add('Logistics', logisticsReady ? 'configured' : 'incomplete', 'Melhor Envio', 'Credentials, account permissions, and live rates are not checked.');

console.log('KORE configuration diagnosis (secret values are not displayed)');
for (const row of checks) console.log(`${row.status.padEnd(12)} ${row.area.padEnd(12)} ${row.item} — ${row.note}`);
console.log('Connectivity, vendor approval, MFA policy, and Cron activation require checks in the corresponding external dashboards.');

if (process.argv.includes('--staging')) {
  const issues = checks.filter(item => item.status !== 'configured').map(item => item.item);
  if (env.KORE_STORE_INDEX === '1') issues.push('Desativar indexação da homologação');
  if (env.KORE_ADMIN_HOST && env.KORE_ADMIN_HOST === env.KORE_STORE_HOST) issues.push('Separar host administrativo e loja');
  if (env.FOCUS_NFE_ENV === 'producao' || env.MELHOR_ENVIO_ENV === 'producao' ||
      (provider === 'asaas' && env.ASAAS_ENV === 'producao') ||
      (provider === 'mercadopago' && !env.MP_ACCESS_TOKEN?.startsWith('TEST-')))
    issues.push('Usar somente integrações de teste');
  if (issues.length) {
    console.error('Homologação bloqueada. Conferir ' + issues.join(', ') + '.');
    process.exitCode = 1;
  } else console.log('Configuração local preenchida. Confirmar contas sandbox, destinatários de teste e conectividade antes de operar.');
}
