import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { financials } from '../client/model.mjs';
import { shiftDay, today } from '../server/dates.mjs';
import { localDatabase } from './local-db.mjs';
import { guessColumns, previewQuotes, readQuotesFile } from '../client/spreadsheet.mjs';

const worker = (await import('../dist/server/index.js')).default;
const scratch = mkdtempSync(join(tmpdir(), 'kore-check-'));
const filename = join(scratch, 'check.sqlite');
let db = localDatabase(filename);

async function request(path, { user = 'tester', body, status = 200, config = {} } = {}) {
  const headers = new Headers();
  if (user) headers.set('oai-authenticated-user-id', user);
  if (body) headers.set('content-type', 'application/json');
  const response = await worker.fetch(new Request('https://check.sites.test' + path, {
    method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined,
  }), { ...config, DB: db });
  const payload = await response.json();
  assert.equal(response.status, status, JSON.stringify(payload));
  return payload;
}

const write = (action, data, requestId, status) =>
  request('/api/workspace?mode=live', { body: { action, data, requestId }, status });

try {
  const date = today();
  await request('/api/workspace', { user: null, status: 401 });
  const demo = await request('/api/workspace?mode=demo');
  assert.equal(demo.products.length, 16);
  assert.equal(demo.offers.length, 20);
  assert.equal(demo.changes.length, 139);
  assert.ok(demo.products.some(item => item.name === 'Kit relação 428'));
  assert.equal(demo.missingQuotes[0].productId, 'moto-air');
  assert.equal(demo.dayImports[0].count, 4);
  const oldOwner = JSON.stringify(['tester', 'demo']);
  db.prepare('INSERT INTO workspaces (owner, initialized_at) VALUES (?, ?)').bind(oldOwner, date).run();
  db.prepare(`INSERT INTO suppliers (owner, id, name, created_at) VALUES (?, ?, ?, ?)`)
    .bind(oldOwner, 'legacy-supplier', 'Fornecedor anterior', date).run();
  assert.equal((await request('/api/workspace?mode=demo')).legacyDemo, true);
  assert.equal((await request('/api/workspace?mode=demo-legacy')).suppliers[0].name, 'Fornecedor anterior');
  assert.equal((await request('/api/workspace')).products.length, 0);
  const supplier = { name: 'Fornecedor de teste', status: 'active' };
  await write('supplier.create', supplier, 'supplier-test');
  await write('supplier.create', supplier, 'supplier-test');
  await write('product.create', {
    name: 'Produto de teste', sku: 'TEST-001', amount: 10000, salePrice: 17500, stock: 10,
    day: shiftDay(date, -1), status: 'active', supplierId: 'supplier-test',
  }, 'product-test');
  await write('product.create', { name: 'Duplicado', sku: 'test-001', status: 'active', salePrice: 17500 }, 'wrong-sku', 409);
  const price = { productId: 'product-test', supplierId: 'supplier-test', amount: 12345, stock: 8, day: date };
  await Promise.all([write('price.record', price, 'price-test'), write('price.record', price, 'price-test')]);
  assert.equal((await request('/api/history?product=product-test&supplier=supplier-test')).entries.length, 2);

  await write('sale.create', {
    customer: 'Cliente de teste', productId: 'product-test', supplierId: 'supplier-test', quantity: 2,
    unitPrice: 17500, unitCost: 12345, freight: 950, fees: 500, status: 'received', day: date,
  }, 'sale-test');
  await write('sale.update', { id: 'sale-test', status: 'shipped', tracking: 'TESTE001' }, 'sale-state');
  await write('price.record', { ...price, amount: 15000 }, 'price-test-next');
  await write('price.record', { ...price, productId: 'missing' }, 'price-invalid', 409);
  db.close();
  db = localDatabase(filename);

  const live = await request('/api/workspace');
  assert.equal(live.suppliers.length, 1);
  assert.equal(live.offers[0].amount, 15000);
  assert.equal(live.changes[0].previous, 10000);
  assert.equal(live.changes[0].previousDay, shiftDay(date, -1));
  assert.equal((await request('/api/workspace?from=' + date + '&to=' + date)).changes.length, 1);
  assert.equal(live.changes[0].amount, 15000);
  assert.equal(live.sales[0].tracking, 'TESTE001');
  assert.equal(live.sales[0].status, 'shipped');
  assert.equal(financials(live.sales[0]).profit, 8860);
  assert.equal((await request('/api/workspace', { user: 'other' })).sales.length, 0);
  assert.equal((await request('/api/history?product=product-test&supplier=supplier-test', { user: 'other' })).entries.length, 0);
  await request('/api/workspace?from=2026-02-30', { status: 400 });
  const csv = new File(['Código;Preço de compra;Estoque\r\nABC;123,45;0\r\n'], 'fornecedor.csv');
  const parsed = await readQuotesFile(csv);
  const candidates = previewQuotes(parsed, guessColumns(parsed.headers), [{ id: 'product-test', sku: 'ABC' }], [], {});
  assert.deepEqual(candidates.map(({ amount, stock, issue }) => [amount, stock, issue]), [[12345, 0, '']]);

  await write('product.create', {
    name: 'Peça sem cotação', sku: 'TEST-002', amount: 6400, salePrice: 9990, stock: 10,
    day: shiftDay(date, -1), status: 'active', supplierId: 'supplier-test',
  }, 'product-absent');
  const path = '/api/imports?mode=live';
  const sheet = { supplierId: 'supplier-test', day: date, fileName: 'precario.csv', complete: false,
    rows: [{ code: 'FOR-001', productId: 'product-test', amount: 10000, stock: 0 }] };
  await request(path, { body: sheet, status: 401, user: null });
  await request(path, { body: sheet, status: 404, user: 'other' });
  const partial = await request(path, { body: sheet });
  assert.equal(partial.replay, false);
  assert.equal((await request('/api/workspace')).missingQuotes.length, 0);
  assert.equal((await request('/api/workspace')).changes[0].previous, 10000);
  const complete = { ...sheet, complete: true };
  const [uploaded, replay] = await Promise.all([
    request(path, { body: complete }),
    request(path, { body: { ...complete, fileName: 'renomeado.csv' } }),
  ]);
  assert.equal(uploaded.id, replay.id);
  assert.deepEqual([uploaded.replay, replay.replay].sort(), [false, true]);
  const result = await request('/api/workspace?from=' + date + '&to=' + date);
  assert.equal(result.changes[0].amount, 10000);
  assert.equal(result.changes[0].stock, 0);
  assert.equal(result.imports.length, 2);
  assert.equal(result.supplierCodes[0].code, 'FOR-001');
  assert.equal(result.missingQuotes[0].productId, 'product-absent');
  assert.equal(result.missingQuotes[0].previous, 6400);
  assert.equal((await request('/api/history?product=product-test&supplier=supplier-test')).entries.length, 5);
  await request(path, { body: { ...sheet, rows: [{ ...sheet.rows[0], productId: 'product-absent' }] }, status: 409 });
  await request(path, { body: { ...sheet, rows: [...sheet.rows, ...sheet.rows] }, status: 400 });
  await write('price.record', { ...price, productId: 'product-absent', amount: 6400 }, 'price-recovered');
  assert.equal((await request('/api/workspace')).missingQuotes.length, 0);

  const fiscal = '/api/invoices?mode=live&sale=sale-test&env=homologacao';
  const draft = {
    name: 'Destinatário fictício', document: '00000000001', street: 'Rua de Teste', number: '10', district: 'Bairro de Teste',
    city: 'São Paulo', state: 'SP', zipcode: '01001000', ieType: '9', nature: 'Venda de teste', destination: '1',
    finalConsumer: '1', presence: '2', payment: '20', freightMode: '9', freight: '0,00', total: '350,00',
    unit: 'UN', ncm: '84718000', cfop: '5102', origin: '0', icms: '102', pis: '07', cofins: '07',
  };
  const savedInvoice = await request(fiscal, { body: { action: 'save', draft } });
  assert.equal(savedInvoice.invoice.status, 'draft');
  assert.equal(savedInvoice.configured, false);
  await request(fiscal, { body: { action: 'send', revision: savedInvoice.invoice.revision }, status: 409 });
  await request(fiscal, { user: 'other', status: 404 });
  const demoFiscal = '/api/invoices?mode=demo&sale=demo-sale-0';
  const savedDemo = await request(demoFiscal, { body: { action: 'save', draft } });
  assert.equal(savedDemo.invoice.status, 'draft');

  const config = { FOCUS_NFE_CNPJ: '00000000000100', FOCUS_NFE_IE: '123456789', FOCUS_NFE_TOKEN_HOMOLOGACAO: 'test-token' };
  await request(demoFiscal, { body: { action: 'send', revision: savedDemo.invoice.revision }, config, status: 409 });
  const originalFetch = globalThis.fetch;
  let calls = 0;
  let sent, providerRef, requestHeaders;
  globalThis.fetch = async (url, options) => {
    calls++;
    requestHeaders = options.headers;
    const target = new URL(url);
    assert.equal(target.origin, 'https://homologacao.focusnfe.com.br');
    if (options.method === 'POST') {
      sent = JSON.parse(options.body);
      providerRef = target.searchParams.get('ref');
      assert.match(providerRef, /^kore[0-9a-f]{32}$/);
      await new Promise(resolve => setTimeout(resolve, 20));
      return Response.json({ status: 'processando_autorizacao', ref: providerRef }, { status: 202 });
    }
    assert.equal(target.pathname, '/v2/nfe/' + providerRef);
    return Response.json({ status: 'autorizado', ref: providerRef, numero: '42',
      chave_nfe: 'NFeTESTE', caminho_xml_nota_fiscal: '/arquivos/nota.xml', caminho_danfe: '/arquivos/nota.pdf' });
  };
  try {
    const body = { action: 'send', revision: savedInvoice.invoice.revision };
    const first = request(fiscal, { body, config });
    await new Promise(resolve => setTimeout(resolve, 3));
    await request(fiscal, { body, config, status: 409 });
    assert.equal((await first).invoice.status, 'processing');
    assert.equal(calls, 1, 'Envios simultâneos compartilham a mesma referência');
    assert.equal(sent.items[0].valor_bruto, '350.00');
    assert.equal(sent.nome_destinatario, 'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL');
    assert.equal(requestHeaders.Authorization, 'Basic ' + btoa('test-token:'));
    const authorized = await request(fiscal, { body: { action: 'refresh' }, config });
    assert.equal(authorized.invoice.number, '42');
    assert.equal(authorized.invoice.xml, true);
    assert.equal(authorized.invoice.danfe, true);
    await request(fiscal, { body: { action: 'send', revision: authorized.invoice.revision }, config, status: 409 });
    assert.equal(calls, 2);
    const invoiceList = (await request('/api/workspace')).invoices;
    assert.equal(invoiceList[0].status, 'authorized');
    assert.equal(Object.hasOwn(invoiceList[0], 'draft'), false);
  } finally { globalThis.fetch = originalFetch; }
  console.log('Validados: catálogo de moto, leitura de CSV, importação idempotente, cotações ausentes, isolamento e NF-e simulada.');
} finally {
  db.close();
  rmSync(scratch, { force: true, recursive: true });
}
