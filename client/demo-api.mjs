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

export async function demoFetch(path, options) {
  const url = new URL(path, window.location.origin);
  url.searchParams.set('mode', 'demo');
  const request = new Request(url, options);
  request.headers.set('oai-authenticated-user-id', 'public-demo');
  const db = await database;
  request.signal.throwIfAborted?.();
  if (url.pathname.startsWith('/api/store/')) {
    const owner = JSON.stringify(['public-demo', 'demo-motos']);
    await ensureDemo(db, owner);
    return handleStoreApi(request, { DB: db, KORE_STORE_OWNER: owner }, { demo: true });
  }
  return handleApi(request, { DB: db });
}
