import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { createReadStream, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildSite } from './build.mjs';
import { localDatabase } from './local-db.mjs';

const { values } = parseArgs({ options: {
  host: { type: 'string', default: '127.0.0.1' },
  port: { type: 'string', default: '4173' },
  strictPort: { type: 'boolean' },
  'state-dir': { type: 'string' },
} });

await buildSite();
const worker = (await import('../dist/server/index.js')).default;
const stateDir = values['state-dir'] ? resolve(values['state-dir']) : fileURLToPath(new URL('../.local/', import.meta.url));
mkdirSync(stateDir, { recursive: true });
const localKeyId = process.env.KORE_DATA_ACTIVE_KEY_ID || 'local-v1';
const keyringPath = resolve(stateDir, 'data-protection-key.json');
let localKeyring = process.env.KORE_DATA_KEYS;
if (!localKeyring) {
  if (existsSync(keyringPath)) localKeyring = JSON.parse(readFileSync(keyringPath, 'utf8')).keys;
  else {
    localKeyring = JSON.stringify({ [localKeyId]: randomBytes(32).toString('base64') });
    writeFileSync(keyringPath, JSON.stringify({ keys: localKeyring }), { mode: 0o600 });
  }
}
const database = localDatabase(resolve(stateDir, 'supplyflow.sqlite'));
const imageDirectory = resolve(stateDir, 'product-images');
const imageRoot = resolve(imageDirectory) + sep;
mkdirSync(imageDirectory, { recursive: true });
const imageKeyPattern = /^products\/[a-f0-9]{16}\/[0-9a-f-]{36}\.(?:jpg|png|webp)$/;
const imageBucket = {
  async put(key, value) {
    if (!imageKeyPattern.test(key)) throw new Error('Invalid local image key');
    const target = resolve(imageRoot, ...key.split('/'));
    if (!target.startsWith(imageRoot)) throw new Error('Invalid local image path');
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, value);
  },
  async get(key) {
    if (!imageKeyPattern.test(key)) return null;
    const target = resolve(imageRoot, ...key.split('/'));
    if (!target.startsWith(imageRoot) || !existsSync(target)) return null;
    return { body: Readable.toWeb(createReadStream(target)) };
  },
  async delete(key) {
    if (!imageKeyPattern.test(key)) return;
    try { unlinkSync(resolve(imageRoot, ...key.split('/'))); } catch { /* An already removed local object is safe to ignore. */ }
  },
};

createServer(async (incoming, outgoing) => {
  try {
    const headers = new Headers(incoming.headers);
    if (!headers.get('oai-authenticated-user-id')) {
      headers.set('oai-authenticated-user-id', 'local-preview');
      headers.set('oai-authenticated-user-email', 'operador@kore.local');
      headers.set('oai-authenticated-user-name', 'Operador Local');
    }
    const options = { method: incoming.method, headers };
    if (!['GET', 'HEAD'].includes(incoming.method)) {
      options.body = Readable.toWeb(incoming);
      options.duplex = 'half';
    }
    const request = new Request(new URL(incoming.url, 'http://' + incoming.headers.host), options);
    const response = await worker.fetch(request, {
      DB: database,
      PRODUCT_IMAGES: imageBucket,
      KORE_STORE_OWNER: process.env.KORE_STORE_OWNER || JSON.stringify(['local-preview', 'live']),
      KORE_STORE_ORIGIN: 'http://' + (incoming.headers.host || '127.0.0.1:4173'),
      KORE_WHATSAPP_PHONE: process.env.KORE_WHATSAPP_PHONE || '',
      KORE_PAYMENT_PROVIDER: process.env.KORE_PAYMENT_PROVIDER || 'sandbox',
      KORE_ENV: process.env.KORE_ENV || 'development',
      KORE_DATA_ACTIVE_KEY_ID: localKeyId,
      KORE_DATA_KEYS: localKeyring,
      MELHOR_ENVIO_TOKEN: process.env.MELHOR_ENVIO_TOKEN || '',
      MELHOR_ENVIO_ENV: process.env.MELHOR_ENVIO_ENV || 'sandbox',
      KORE_ORIGIN_CEP: process.env.KORE_ORIGIN_CEP || '',
    });
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body && incoming.method !== 'HEAD') Readable.fromWeb(response.body).pipe(outgoing);
    else outgoing.end();
  } catch (error) {
    console.error(error.message);
    if (!outgoing.headersSent) outgoing.writeHead(500);
    outgoing.end();
  }
}).listen(Number(values.port), values.host, () => {
  console.log('Loja KORE em http://' + values.host + ':' + values.port + ' · painel em /admin');
});
