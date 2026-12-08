import initSql from 'sql.js/dist/sql-asm.js';
import { handleApi } from '../server/api.mjs';
import { ensureDemo } from '../server/demo.mjs';
import { handleStoreApi } from '../server/store.mjs';
import schema from 'virtual:demo-schema';

const database = initSql().then(({ Database }) => {
  const sqlite = new Database();
  sqlite.run('PRAGMA foreign_keys = ON');
  sqlite.run(schema);

  function prepare(sql, params = []) {
    function execute() {
      const statement = sqlite.prepare(sql, params);
      try {
        const results = [];
        while (statement.step()) results.push(statement.getAsObject());
        return { results, meta: { changes: sqlite.getRowsModified() }, success: true };
      } finally {
        statement.free();
      }
    }
    return {
      bind: (...values) => prepare(sql, values),
      all: execute,
      first: () => execute().results[0] ?? null,
      run: execute,
    };
  }

  return {
    prepare,
    batch(statements) {
      sqlite.run('BEGIN');
      try {
        const results = statements.map(statement => statement.run());
        sqlite.run('COMMIT');
        return results;
      } catch (error) {
        sqlite.run('ROLLBACK');
        throw error;
      }
    },
  };
});

const demoCookieJar = new Map();

export async function demoFetch(path, options) {
  const url = new URL(path, window.location.origin);
  url.searchParams.set('mode', 'demo');
  const headers = new Headers(options?.headers || {});
  if (demoCookieJar.size) {
    headers.set('cookie', Array.from(demoCookieJar.entries()).map(([k, v]) => `${k}=${v}`).join('; '));
  }
  const request = new Request(url, { ...options, headers });
  request.headers.set('oai-authenticated-user-id', 'public-demo');
  const db = await database;
  request.signal.throwIfAborted?.();
  let response;
  if (url.pathname.startsWith('/api/store/')) {
    const owner = JSON.stringify(['public-demo', 'demo-motos']);
    await ensureDemo(db, owner);
    response = await handleStoreApi(request, { DB: db, KORE_STORE_OWNER: owner, KORE_PAYMENT_PROVIDER: 'sandbox', KORE_ENV: 'demo' }, { demo: true });
  } else {
    response = await handleApi(request, { DB: db, KORE_PAYMENT_PROVIDER: 'sandbox', KORE_ENV: 'demo' });
  }
  const setCookies = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : (response.headers.get('set-cookie') ? [response.headers.get('set-cookie')] : []);
  for (const raw of setCookies) {
    const pair = raw.split(';')[0];
    const eq = pair.indexOf('=');
    if (eq > 0) {
      const k = pair.slice(0, eq).trim();
      const v = pair.slice(eq + 1).trim();
      if (raw.toLowerCase().includes('max-age=0')) demoCookieJar.delete(k);
      else demoCookieJar.set(k, v);
    }
  }
  return response;
}
