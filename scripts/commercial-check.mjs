import assert from 'node:assert/strict';
import { localDatabase } from './local-db.mjs';
import { financeReport } from '../server/finance-report.mjs';
import { retryOrderMail, sendNotification } from '../server/notifications.mjs';
import { reserveOwnStockForOrder } from '../server/stock.mjs';
import { applyPaymentStatusTransition } from '../server/payments.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(),'kore-commercial-'));
const file = join(dir,'db.sqlite');
let db = localDatabase(file);
const run = (sql,...args) => db.prepare(sql).bind(...args).run();
const one = (sql,...args) => db.prepare(sql).bind(...args).first();
const now = '2026-12-01T03:00:00.000Z';
const previous = '2026-12-01T02:59:59.999Z';
const report = q => financeReport(db,{},'local',new URLSearchParams(q));
const fetchOriginal = globalThis.fetch;
try {
  for (const owner of ['local','other']) {
    run(`INSERT INTO orders(owner,id,number,customer_name,customer_email,order_status,payment_status,subtotal,total,payment_method,ordered_day,created_at,updated_at)
      VALUES (?,'ord','KR-XYZ','Cliente','qa@example.test','pending_payment','pending',1000,1000,'pix','2026-12-01',?,?)`,owner,now,now);
    for (let i=0;i<203;i++) {
      const status = i===202?'pending':i===201?'expired':i===200?'refunded':i<101?'partially_refunded':'paid';
      run(`INSERT INTO payments(owner,id,order_id,provider,method,status,amount,fee_amount,created_at,updated_at)
        VALUES (?,?,'ord','sandbox','pix',?,1000,10,?,?)`,owner,'p'+i,status,i===0?previous:now,now);
      if (i<101 || i===200) run(`INSERT INTO refunds(owner,id,order_id,payment_id,amount,status,created_at,updated_at)
        VALUES (?,?,'ord',?,?,'completed',?,?)`,owner,'r'+i,'p'+i,i===200?1000:100,now,now);
    }
  }
  // Reapply the new indexes to populated pre-0009 data.
  for(const index of ['payments_created_report','refunds_payment_status','reconciliation_report']) run('DROP INDEX '+index);
  run("DELETE FROM local_migrations WHERE name='0009_commercial_reports.sql'");
  db.close();
  db=localDatabase(file);
  const {stats,payments,pages}=await report('');
  assert.equal(stats.total,203);
  assert.equal(pages,5);
  assert.equal(payments.length,50);
  assert.equal(stats.grossTotal,201000);
  assert.equal(stats.feesTotal,2010);
  assert.equal(stats.refundedTotal,11100);
  assert.equal(stats.receivedTotal,187890);
  assert.equal(stats.pixExpired,1);
  assert.equal(stats.receivableTotal,1000);
  assert.equal((await report('page=5')).payments.length,3);
  assert.equal((await report('from=2026-12-01&to=2026-12-01')).stats.total,202);
  assert.equal((await report('to=2026-11-30')).stats.total,1);
  assert.equal((await report('status=paid&method=pix&provider=sandbox&q=kr-xyz')).stats.total,99);
  assert.equal((await report('provider=asaas')).stats.total,0);
  await assert.rejects(report('from=2026-02-30'));
  await assert.rejects(report('from=2026-12-01&to=2026-11-01'));
  console.log('OK financeiro, paginação, 2 organizações, 406 pagamentos, 204 estornos, migração');
  run("INSERT INTO products(owner,id,name,sku,sale_price,created_at,own_stock) VALUES ('local','part','Produto','QA',1000,?,1)",now);
  const reserve=(order,n=1)=>reserveOwnStockForOrder(db,'local',order,Array.from({length:n},()=>({productId:'part',quantity:1})),'2099-01-01T00:00:00Z');
  await assert.rejects(reserve('rollback',2),/Estoque insuficiente/);
  assert.equal(one('SELECT reserved_stock FROM products').reserved_stock,0);
  const attempts=await Promise.allSettled([reserve('first'),reserve('second')]);
  assert.equal(attempts.filter(a=>a.status==='fulfilled').length,1);
  assert.equal(one('SELECT count(*) AS n FROM stock_reservations').n,1);
  assert.equal(one('SELECT reserved_stock FROM products').reserved_stock,1);
  console.log('OK disputa de estoque e rollback');
  const env={KORE_ENV:'development',RESEND_API_KEY:'fake',KORE_EMAIL_FROM:'qa@example.test'};
  let calls=0;
  globalThis.fetch=async()=>new Response('',{status:++calls<=2?503:200});
  for (const template of ['order_received','reset_password']) {
    await sendNotification(db,env,{owner:'local',recipient:'qa@example.test',referenceType:'order',referenceId:'ord',template,
      data:{name:'Cliente',orderNumber:'KR-XYZ',totalFormatted:'R$ 10,00'},idempotencyKey:template});
  }
  assert.equal(await retryOrderMail(db,env,'local'),0);
  run('UPDATE notifications SET next_attempt_at=?',previous);
  await Promise.all([retryOrderMail(db,env,'local'),retryOrderMail(db,env,'local')]);
  assert.equal(calls,3);
  assert.equal(one("SELECT status FROM notifications WHERE template='order_received'").status,'sent');
  assert.equal(one("SELECT attempts FROM notifications WHERE template='reset_password'").attempts,1);
  console.log('OK recuperação de e-mail e exclusão de tokens');
  const late = one("SELECT * FROM payments WHERE owner='local' AND id='p201'");
  await applyPaymentStatusTransition(db,{},late,'paid');
  assert.equal(one("SELECT status FROM reconciliations WHERE payment_id='p201'").status,'divergent');
  assert.equal(one("SELECT order_status FROM orders WHERE owner='local'").order_status,'pending_payment');
  console.log('OK aprovação tardia encaminhada para revisão');
} finally {
  globalThis.fetch=fetchOriginal;
  db.close();
  rmSync(dir,{recursive:true,force:true});
}
