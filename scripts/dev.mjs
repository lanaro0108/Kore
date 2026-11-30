import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { mkdirSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { buildSite } from './build.mjs';
import { localDatabase } from './local-db.mjs';

const { values } = parseArgs({ options: {
  host: { type: 'string', default: '127.0.0.1' },
  port: { type: 'string', default: '4173' },
  strictPort: { type: 'boolean' },
} });

await buildSite();
const worker = (await import('../dist/server/index.js')).default;
const stateDir = new URL('../.local/', import.meta.url);
mkdirSync(stateDir, { recursive: true });
const database = localDatabase(fileURLToPath(new URL('supplyflow.sqlite', stateDir)));

createServer(async (incoming, outgoing) => {
  try {
    const headers = new Headers(incoming.headers);
    headers.set('oai-authenticated-user-id', 'local-preview');
    const options = { method: incoming.method, headers };
    if (!['GET', 'HEAD'].includes(incoming.method)) {
      options.body = Readable.toWeb(incoming);
      options.duplex = 'half';
    }
    const request = new Request(new URL(incoming.url, 'http://' + incoming.headers.host), options);
    const response = await worker.fetch(request, { DB: database });
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body && incoming.method !== 'HEAD') Readable.fromWeb(response.body).pipe(outgoing);
    else outgoing.end();
  } catch (error) {
    console.error(error.message);
    if (!outgoing.headersSent) outgoing.writeHead(500);
    outgoing.end();
  }
}).listen(Number(values.port), values.host, () => {
  console.log('KORE em http://' + values.host + ':' + values.port);
});
