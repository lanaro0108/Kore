import { InputError } from './input.mjs';
import { revealSensitive } from './data-protection.mjs';

function midnight(day, next = 0) {
  const date = new Date(day + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(+date) || date.toISOString().slice(0,10) !== day)
    throw new InputError('Data inválida.');
  return new Date(+date + next * 86400000 + 10800000).toISOString();
}

export async function financeReport(db, env, owner, params) {
  const page = Number(params.get('page') || 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000000) throw new InputError('Página inválida.');
  const from = params.get('from'), to = params.get('to');
  if (from && to && from > to) throw new InputError('Período inválido.');
  const filters = ['p.owner = ?'], args = [owner];
  function add(condition, value) { filters.push(condition); args.push(value); }
  if (from) add('p.created_at >= ?', midnight(from));
  if (to) add('p.created_at < ?', midnight(to, 1));
  for (const field of ['method','status','provider']) {
    if (params.get(field)) add('p.' + field + ' = ?', params.get(field));
  }
  const q = params.get('q')?.trim();
  if (q) add("instr(lower(o.number || ' ' || p.provider_payment_id || ' ' || p.provider), lower(?)) > 0", q);
  const source = ' FROM payments p JOIN orders o ON o.owner=p.owner AND o.id=p.order_id WHERE ' + filters.join(' AND ');
  const [rows, totals] = await db.batch([
    db.prepare(`SELECT p.id,p.order_id,p.method,p.status,p.provider,p.provider_payment_id,p.amount,p.fee_amount,
      CASE WHEN p.status='refunded' THEN -p.fee_amount
        WHEN p.status IN ('paid','partially_refunded') THEN p.amount-p.fee_amount-
          (SELECT coalesce(sum(r.amount),0) FROM refunds r WHERE r.owner=p.owner AND r.payment_id=p.id AND r.status='completed')
        ELSE 0 END AS net_amount,
      p.created_at,p.paid_at,o.number AS orderNumber,o.customer_name AS customerName
      ${source} ORDER BY p.created_at DESC,p.id DESC LIMIT 50 OFFSET ?`).bind(...args,(page-1)*50),
    db.prepare(`WITH filtered AS (SELECT p.*, p.status IN ('paid','partially_refunded','refunded') AS captured ${source})
      SELECT count(*) AS total, count(*) FILTER(WHERE method='pix') AS pixTotal,
      count(*) FILTER(WHERE method='pix' AND status='paid') AS pixPaid,
      count(*) FILTER(WHERE method='pix' AND status IN ('pending','processing')) AS pixPending,
      count(*) FILTER(WHERE method='pix' AND status='expired') AS pixExpired,
      count(*) FILTER(WHERE status='failed') AS failedCount,
      count(*) FILTER(WHERE captured) AS paidCount,
      coalesce(sum(amount) FILTER(WHERE captured),0) AS grossTotal,
      coalesce(sum(fee_amount) FILTER(WHERE captured),0) AS feesTotal,
      coalesce(sum(amount) FILTER(WHERE status IN ('pending','processing')),0) AS receivableTotal,
      coalesce(sum(CASE WHEN status='refunded' THEN amount ELSE
        (SELECT coalesce(sum(r.amount),0) FROM refunds r WHERE r.owner=f.owner AND r.payment_id=f.id AND r.status='completed') END),0) AS refundedTotal,
      (SELECT count(*) FROM reconciliations c JOIN filtered t ON t.owner=c.owner AND t.id=c.payment_id WHERE c.status='divergent') AS divergentCount
      FROM filtered f`).bind(...args),
  ]);
  const stats = totals.results[0];
  stats.receivedTotal = stats.grossTotal - stats.feesTotal - stats.refundedTotal;
  for (const p of rows.results) {
    p.customerName = await revealSensitive(env, 'order:' + owner + ':' + p.order_id + ':customer_name', p.customerName);
  }
  return { payments: rows.results, stats, page, pages: Math.max(1, Math.ceil(stats.total/50)) };
}
