import { activeDataKeyId, protectSensitive } from './data-protection.mjs';

export async function protectWorkspacePersonalData(db, env, owner, limit = 20) {
  const activeId = activeDataKeyId(env);
  const prefix = 'kore.enc.v1.' + activeId + '.';
  const safeLimit = Math.max(1, Math.min(20, Number(limit) || 20));
  const report = {};

  const tasks = [
    {
      table: 'customers', ids: ['id'], fields: ['name', 'cpf', 'phone'],
      context: (row, field) => 'customer:' + owner + ':' + row.id + ':' + field,
    },
    {
      table: 'customer_addresses', ids: ['id'], fields: ['label', 'recipient_name', 'zipcode', 'street', 'number', 'complement', 'district', 'city', 'state'],
      context: (row, field) => 'address:' + owner + ':' + row.customer_id + ':' + row.id + ':' + field,
    },
    {
      table: 'orders', ids: ['id'], fields: ['customer_name', 'customer_cpf', 'customer_phone', 'shipping_address_json'],
      context: (row, field) => 'order:' + owner + ':' + row.id + ':' + field,
    },
    {
      table: 'sales', ids: ['id'], fields: ['customer'],
      context: (row, field) => 'sale:' + owner + ':' + row.id + ':' + field,
    },
    {
      table: 'invoices', ids: ['sale_id', 'environment'], fields: ['draft'],
      context: (row, field) => 'invoice:' + owner + ':' + row.sale_id + ':' + row.environment + ':' + field,
    },
    {
      table: 'order_invoices', ids: ['order_id', 'environment'], fields: ['draft'],
      context: (row, field) => 'order-invoice:' + owner + ':' + row.order_id + ':' + row.environment + ':' + field,
    },
  ];

  for (const task of tasks) {
    const clauses = task.fields.map(field => `(${field} <> '' AND substr(${field}, 1, ?) <> ?)`);
    const binds = task.fields.flatMap(() => [prefix.length, prefix]);
    const rows = await db.prepare(
      `SELECT * FROM ${task.table} WHERE owner = ? AND (${clauses.join(' OR ')}) LIMIT ?`,
    ).bind(owner, ...binds, safeLimit).all();
    const updates = [];
    for (const row of rows.results) {
      const values = await Promise.all(task.fields.map(field => protectSensitive(env, task.context(row, field), row[field])));
      if (values.every((value, index) => value === row[task.fields[index]])) continue;
      const setSql = task.fields.map(field => `${field} = ?`).join(', ');
      const whereSql = task.ids.map(field => `${field} = ?`).join(' AND ');
      updates.push(db.prepare(`UPDATE ${task.table} SET ${setSql} WHERE owner = ? AND ${whereSql}`)
        .bind(...values, owner, ...task.ids.map(field => row[field])));
    }
    if (updates.length) await db.batch(updates);
    report[task.table] = updates.length;
  }

  return { owner, batchSize: safeLimit, processed: report };
}
