import { shiftDay, today } from './dates.mjs';
import { demoSupplier, exampleParts } from '../shared/moto-demo.mjs';

const suppliers = [
  [demoSupplier, 'Torque Motopeças', 'Camila Lopes', 3],
  ['rota-dois', 'Rota 2 Distribuição', 'Daniel Ramos', 5],
  ['eixo-sul', 'Eixo Sul Atacado', 'Julia Costa', 4],
  ['via-moto', 'Via Moto Suprimentos', 'Rafael Dias', 2],
  ['marcha-certa', 'Marcha Certa', 'Ana Ribeiro', 3],
  ['pista-norte', 'Pista Norte Motopeças', 'Pedro Almeida', 7],
  ['giro-leste', 'Giro Leste Distribuidora', 'Bruno Silva', 4],
  ['box-moto', 'Box Moto Atacado', 'Sofia Martins', 5],
];

const products = [
  ...exampleParts.map(part => [part.id, part.name, part.sku, part.category, part.sale, demoSupplier, part.previous]),
  ['moto-disc', 'Disco de freio dianteiro', 'FRE-002', 'Freios', 21990, 'rota-dois', 10950],
  ['moto-clutch', 'Cabo de embreagem', 'CAB-001', 'Cabos e comandos', 4290, 'eixo-sul', 1970],
  ['moto-lever', 'Manete de freio', 'FRE-003', 'Freios', 4990, 'via-moto', 2330],
  ['moto-mirror', 'Par de retrovisores', 'ACE-001', 'Acessórios', 7990, 'marcha-certa', 3990],
  ['moto-bearing', 'Rolamento de roda', 'ROD-001', 'Rodas e pneus', 3990, 'pista-norte', 1870],
  ['moto-gasket', 'Junta da tampa do motor', 'MOT-003', 'Motor', 2490, 'giro-leste', 1190],
  ['moto-light', 'Lâmpada de farol', 'ELE-001', 'Elétrica', 3490, 'box-moto', 1690],
  ['moto-gear', 'Pinhão 15 dentes', 'TRA-002', 'Transmissão', 5490, 'rota-dois', 2790],
  ['moto-tube', 'Câmara de ar aro 18', 'ROD-002', 'Rodas e pneus', 6490, 'pista-norte', 3490],
  ['moto-battery', 'Bateria de moto 12 V', 'ELE-002', 'Elétrica', 28990, 'giro-leste', 15990],
  ['moto-chain', 'Corrente de transmissão 428', 'TRA-003', 'Transmissão', 10990, 'box-moto', 5490],
];

const customers = ['Mariana Oliveira', 'Eduardo Nunes', 'Laura Costa', 'Felipe Gomes', 'Renata Silva', 'Lucas Pereira', 'Camila Santos', 'André Souza'];
const orderStatuses = ['delivered', 'shipped', 'paid', 'delivered', 'ordered', 'received', 'delivered', 'shipped'];

function insertRows(db, table, columns, rows) {
  const limit = Math.floor(95 / columns.length);
  const placeholders = '(' + columns.map(() => '?').join(',') + ')';
  const statements = [];
  for (let start = 0; start < rows.length; start += limit) {
    const chunk = rows.slice(start, start + limit);
    statements.push(db.prepare(
      'INSERT OR IGNORE INTO ' + table + ' (' + columns.join(',') + ') VALUES ' +
      chunk.map(() => placeholders).join(','),
    ).bind(...chunk.flat()));
  }
  return statements;
}

export async function ensureDemo(db, owner) {
  const exists = await db.prepare('SELECT owner FROM workspaces WHERE owner = ?').bind(owner).first();
  if (exists) return;

  const date = today();
  const timestamp = new Date().toISOString();
  const variants = [
    ...products.map(([id, , , , , supplier, cost]) => [id, supplier, cost]),
    ['moto-pads', 'rota-dois', 6850], ['moto-oil', 'pista-norte', 2390],
    ['moto-drive', 'marcha-certa', 15500], ['moto-plug', 'via-moto', 1690],
  ];
  const increases = [3, 7, 4, 9, 6, 12, 8];
  const reductions = [5, 4, 7, 5, 8, 6, 7];
  const prices = variants.flatMap(([product, supplier, amount], index) => {
    const entries = [];
    const example = supplier === demoSupplier ? exampleParts.find(part => part.id === product) : null;
    let current = amount;
    for (let day = 7; day >= 0; day--) {
      const position = (index + day * 7) % variants.length;
      if (day < 7 && position < increases[6 - day]) current += 250 + (index % 5) * 60;
      else if (day < 7 && position < increases[6 - day] + reductions[6 - day]) current -= 190 + (index % 4) * 50;
      if (day === 0 && example?.current === null) continue;
      const observed = shiftDay(date, -day);
      const stock = example ? example.stock : ((index + 1) * 7 + day * 3) % 98 + 5;
      const price = example && day <= 1 ? (day === 0 ? example.current : example.previous) : Math.max(100, current);
      entries.push([owner, product + '-' + supplier + '-' + observed, product, supplier, price, stock, observed, observed + 'T12:00:00Z']);
    }
    return entries;
  });

  const sales = Array.from({ length: 28 }, (_, index) => {
    const [product, , , , price, supplier, cost] = products[index % products.length];
    const day = shiftDay(date, -Math.floor(index / 4));
    return [owner, 'demo-sale-' + index, 'KR-' + (1048 - index), customers[index % customers.length],
      product, supplier, (index % 3) + 1, price, cost, 1590 + (index % 3) * 400,
      Math.round(price * ((index % 3) + 1) * 0.04), orderStatuses[index % orderStatuses.length],
      '', day, day + 'T' + String(17 - (index % 4)).padStart(2, '0') + ':00:00Z'];
  });

  await db.batch([
    ...insertRows(db, 'suppliers', ['owner', 'id', 'name', 'contact', 'email', 'lead_days', 'created_at'],
      suppliers.map(([id, name, contact, days]) => [owner, id, name, contact, id + '@demo.example', days, timestamp])),
    ...insertRows(db, 'products', ['owner', 'id', 'name', 'sku', 'category', 'sale_price', 'created_at'],
      products.map(([id, name, sku, category, price]) => [owner, id, name, sku, category, price, timestamp])),
    ...insertRows(db, 'offers', ['owner', 'product_id', 'supplier_id'],
      variants.map(([product, supplier]) => [owner, product, supplier])),
    ...insertRows(db, 'prices', ['owner', 'request_id', 'product_id', 'supplier_id', 'amount', 'stock', 'observed_day', 'created_at'], prices),
    ...insertRows(db, 'sales', ['owner', 'id', 'number', 'customer', 'product_id', 'supplier_id', 'quantity', 'unit_price', 'unit_cost', 'freight', 'fees', 'status', 'tracking', 'sold_day', 'created_at'], sales),
    db.prepare(`INSERT OR IGNORE INTO sheet_imports (owner, id, supplier_id, observed_day, digest, file_name, complete, count, created_at)
      VALUES (?, 'demo-motos-hoje', ?, ?, 'demo-pecas', 'torque-motopecas-exemplo.csv', 1, 4, ?)`)
      .bind(owner, demoSupplier, date, date + 'T12:00:00Z'),
    db.prepare('INSERT OR IGNORE INTO workspaces (owner, initialized_at) VALUES (?, ?)').bind(owner, timestamp),
  ]);
  await db.batch([
    ...exampleParts.slice(0, 4).map(part => db.prepare(`UPDATE products SET store_enabled = 1,
      description_short = 'Item fictício de demonstração. Consulte a aplicação antes de comprar.',
      description = 'Este cadastro é usado somente para demonstrar a loja KORE e não confirma dados de produto ou compatibilidade.',
      slug = ? WHERE owner = ? AND id = ?`).bind(
      part.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + part.sku.toLowerCase(),
      owner, part.id)),
    db.prepare(`INSERT INTO motorcycles (owner, id, make, model, version) VALUES (?, 'demo-honda-cg160-fan', 'Honda', 'CG 160', 'Fan')
      ON CONFLICT (owner, id) DO NOTHING`).bind(owner),
    db.prepare(`INSERT INTO product_fitments (owner, product_id, motorcycle_id, year_from, year_to, notes)
      VALUES (?, 'moto-pads', 'demo-honda-cg160-fan', 2016, 2020, 'Exemplo fictício apenas para a demonstração.')
      ON CONFLICT DO NOTHING`).bind(owner),
  ]);
}
