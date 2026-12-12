// Optional integration test. Uses only Miniflare's ephemeral D1, without a Cloudflare account.
import { Miniflare } from 'miniflare';
import { readdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { reserveOwnStockForOrder, commitOrderReservations } from '../server/stock.mjs';
import { financeReport } from '../server/finance-report.mjs';

const runtime = new Miniflare({
  modules: true, script: 'export default {fetch(){return new Response("local")}}',
  d1Databases: ['DB'], d1Persist: false, compatibilityDate: '2025-10-01',
});
try {
  const db = await runtime.getD1Database('DB');
  const dir = new URL('../drizzle/',import.meta.url);
  for (const name of readdirSync(dir).filter(n=>n.endsWith('.sql')).sort()) {
    const parts = readFileSync(new URL(name,dir),'utf8').split('--> statement-breakpoint');
    await db.batch(parts.map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)));
  }
  await db.prepare("INSERT INTO products(owner,id,name,sku,sale_price,created_at,own_stock) VALUES ('demo','part','Teste','QA',1000,?,1)").bind(new Date().toISOString()).run();
  const jobs = Array.from({length:8},(_,i)=>reserveOwnStockForOrder(db,'demo','order'+i,
    [{productId:'part',quantity:1}],'2099-01-01T00:00:00Z'));
  const results = await Promise.allSettled(jobs);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  for (const r of results) if (r.status==='rejected') assert.equal(r.reason.status,409,r.reason.message);
  const row = await db.prepare('SELECT order_id FROM stock_reservations').first();
  await Promise.all([1,2].map(()=>commitOrderReservations(db,'demo',row.order_id)));
  const product = await db.prepare('SELECT own_stock,reserved_stock FROM products').first();
  assert.equal(product.own_stock,0);
  assert.equal(product.reserved_stock,0);
  assert.equal((await db.prepare("SELECT count(*) n FROM stock_movements WHERE movement_type='out'").first()).n,1);
  assert.equal((await financeReport(db,{},'demo',new URLSearchParams())).stats.total,0);
  console.log('OK D1 local, migrations, 8 reservas concorrentes e uma única baixa');
} finally { await runtime.dispose(); }
