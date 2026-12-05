import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { financials } from '../client/model.mjs';
import { shiftDay, today } from '../server/dates.mjs';
import { localDatabase } from './local-db.mjs';
import { guessColumns, previewQuotes, readQuotesFile } from '../client/spreadsheet.mjs';

const worker = (await import('../dist/server/index.js')).default;
const cloudflare = (await import('../dist/server/cloudflare.js')).default;
const publicDemo = (await import('../dist/server/public-demo.js')).default;
const scratch = mkdtempSync(join(tmpdir(), 'kore-check-'));
const filename = join(scratch, 'check.sqlite');
let db = localDatabase(filename);
const objects = new Map();
const imageBucket = {
  async put(key, value) { objects.set(key, new Uint8Array(value)); },
  async get(key) { const value = objects.get(key); return value ? { body: new Response(value).body } : null; },
  async delete(key) { objects.delete(key); },
};
const storeOwner = JSON.stringify(['tester', 'live']);
const publicEnv = () => ({ DB: db, KORE_STORE_OWNER: storeOwner, PRODUCT_IMAGES: imageBucket, KORE_WHATSAPP_PHONE: '+5511999999999' });

async function request(path, { user = 'tester', body, status = 200, config = {} } = {}) {
  const headers = new Headers();
  if (user) headers.set('oai-authenticated-user-id', user);
  if (body) headers.set('content-type', 'application/json');
  const response = await worker.fetch(new Request('https://check.sites.test' + path, {
    method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined,
  }), { ...publicEnv(), ...config, DB: db });
  const payload = await response.json();
  assert.equal(response.status, status, JSON.stringify(payload));
  return payload;
}

async function publicRequest(path, { status = 200, method = 'GET', headers = {}, body, env = publicEnv() } = {}) {
  const response = await worker.fetch(new Request('https://loja.kore.test' + path, { method, headers, body }), env);
  const payload = response.headers.get('content-type')?.includes('application/json') ? await response.json() : await response.text();
  assert.equal(response.status, status, typeof payload === 'string' ? payload : JSON.stringify(payload));
  return { response, payload };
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
  await write('product.update', {
    id: 'product-test', name: 'Produto de teste', sku: 'TEST-001', category: 'Freios', salePrice: 17500,
    status: 'active', descriptionShort: 'Peça de demonstração para validar o catálogo.', description: 'Descrição de teste.',
    manufacturer: 'Marca de teste', manufacturerCode: 'FAB-01', ownStock: 0, storeEnabled: true, storeFeatured: true,
    oemCodes: ['OEM-ABC', 'OEM-XYZ'],
    fitments: [
      { make: 'Honda', model: 'CG 160', version: 'Fan', yearFrom: 2016, yearTo: 2020, notes: 'Confirmar encaixe.' },
      { make: 'Yamaha', model: 'Fazer 250', version: 'ABS', yearFrom: 2019, yearTo: 2022, notes: '' },
    ],
  }, 'product-update-test');
  const foundByOem = (await publicRequest('/api/store/catalog?q=OEM-ABC')).payload;
  assert.equal(foundByOem.total, 1);
  assert.equal(foundByOem.items[0].sku, 'TEST-001');
  assert.equal(foundByOem.items[0].availability, 'supplier');
  assert.equal(foundByOem.items[0].availabilityDay, date);
  assert.equal(Object.hasOwn(foundByOem.items[0], 'unitCost'), false);
  assert.equal(Object.hasOwn(foundByOem.items[0], 'supplierId'), false);
  assert.equal((await publicRequest('/api/store/catalog?category=Freios&brand=Marca%20de%20teste')).payload.total, 1);
  assert.equal((await publicRequest('/api/store/catalog?minPrice=17500&maxPrice=17500')).payload.total, 1);
  assert.equal((await publicRequest('/api/store/catalog?minPrice=17501')).payload.total, 0);
  await publicRequest('/api/store/catalog?minPrice=20000&maxPrice=10000', { status: 400 });
  assert.equal((await publicRequest('/api/store/catalog?availability=supplier')).payload.total, 1);
  await write('product.create', { name: 'Item proprio de teste', sku: 'OWN-001', status: 'active', salePrice: 8800 }, 'own-product');
  await write('product.update', {
    id: 'own-product', name: 'Item proprio de teste', sku: 'OWN-001', category: 'Acessorios', salePrice: 8800,
    status: 'active', ownStock: 2, storeEnabled: true,
  }, 'own-product-publish');
  const ownCatalog = (await publicRequest('/api/store/catalog?availability=own')).payload;
  assert.equal(ownCatalog.total, 1);
  assert.equal(ownCatalog.items[0].availability, 'own');
  assert.equal(Object.hasOwn(ownCatalog.items[0], 'ownStock'), false);
  assert.equal((await publicRequest('/api/store/catalog?availability=confirm')).payload.total, 0);
  assert.equal((await publicRequest('/api/store/catalog?make=Honda&model=CG+160&version=Fan&year=2016')).payload.total, 1);
  assert.equal((await publicRequest('/api/store/catalog?make=Honda&model=CG+160&version=Fan&year=2020')).payload.total, 1);
  assert.equal((await publicRequest('/api/store/catalog?make=Honda&model=CG+160&version=Fan&year=2021')).payload.total, 0);
  await publicRequest('/api/store/catalog?year=1884', { status: 400 });
  await publicRequest('/api/store/catalog?q=' + encodeURIComponent('Ã¡'.repeat(30)), { status: 400 });
  assert.equal((await publicRequest('/api/store/catalog?make=Yamaha&model=Fazer+250&version=ABS&year=2022')).payload.total, 1);
  assert.equal((await publicRequest('/api/store/catalog?featured=1')).payload.total, 1);
  assert.equal((await publicRequest('/api/store/catalog?sort=newest')).payload.items[0].sku, 'OWN-001');
  await publicRequest('/api/store/catalog', { env: { ...publicEnv(), KORE_STORE_OWNER: JSON.stringify(['tester', 'demo-motos']) }, status: 503 });
  const replayProduct = { name: 'Peça de teste para repetição', sku: 'REPLAY-001', salePrice: 2000, status: 'active',
    oemCodes: ['OEM-REPLAY'], fitments: [{ make: 'Honda', model: 'CG 160', version: 'Fan', yearFrom: 2020, yearTo: 2021 }] };
  await Promise.all([write('product.create', replayProduct, 'product-replay'), write('product.create', replayProduct, 'product-replay')]);
  const replayRecord = (await request('/api/workspace')).products.find(item => item.id === 'product-replay');
  assert.equal(replayRecord.fitments.length, 1);
  assert.deepEqual(replayRecord.oemCodes, ['OEM-REPLAY']);
  const productSlug = foundByOem.items[0].slug;
  const productDetails = (await publicRequest('/api/store/products/' + productSlug)).payload;
  assert.deepEqual(productDetails.oemCodes, ['OEM-ABC', 'OEM-XYZ']);
  assert.equal(productDetails.fitments[0].yearFrom, 2016);
  assert.equal(Object.hasOwn(productDetails, 'description'), true);
  await write('product.update', {
    id: 'product-test', name: 'Produto de teste', sku: 'TEST-001', category: 'Freios', salePrice: 17500,
    status: 'active', descriptionShort: '', description: '', manufacturer: '', manufacturerCode: '', ownStock: 0,
    storeEnabled: true, oemCodes: [],
    fitments: [{ make: 'Honda', model: 'CG 160', version: 'Fan', yearFrom: 2021, yearTo: 2020, notes: '' }],
  }, 'product-invalid-fitment', 400);

  const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nmT8AAAAASUVORK5CYII=', 'base64'));
  const uploadResponse = await worker.fetch(new Request('https://check.sites.test/api/product-image?mode=live&product=product-test', {
    method: 'POST', headers: { 'oai-authenticated-user-id': 'tester', 'content-type': 'image/png', 'content-length': String(png.byteLength) }, body: png,
  }), publicEnv());
  assert.equal(uploadResponse.status, 200, await uploadResponse.text());
  const afterUpload = await request('/api/workspace');
  const savedImage = afterUpload.products.find(item => item.id === 'product-test');
  assert.ok(savedImage.imageKey);
  const imageResponse = await worker.fetch(new Request('https://loja.kore.test' + '/api/store/images/' + savedImage.imageKey), publicEnv());
  assert.equal(imageResponse.status, 200);
  assert.equal(imageResponse.headers.get('content-type'), 'image/png');
  assert.equal(imageResponse.headers.get('cache-control'), 'no-store');

  const imageEndpoint = 'https://check.sites.test/api/product-image?mode=live&product=product-test';
  const imageHeaders = { 'oai-authenticated-user-id': 'tester', 'content-type': 'image/png', 'content-length': String(png.byteLength) };
  const uploadGallery = extraHeaders => worker.fetch(new Request(imageEndpoint + '&slot=gallery', {
    method: 'POST', headers: { ...imageHeaders, ...extraHeaders }, body: png,
  }), publicEnv());
  assert.equal((await uploadGallery({ origin: 'https://loja.kore.test' })).status, 415);
  const galleryKeys = [];
  for (let index = 0; index < 5; index++) {
    const response = await uploadGallery();
    assert.equal(response.status, 200);
    galleryKeys.push((await response.json()).imageKey);
  }
  assert.equal((await uploadGallery()).status, 409);
  assert.equal(objects.size, 6);
  assert.equal((await publicRequest('/api/store/products/' + productSlug)).payload.imageUrls.length, 6);
  const previewUrl = imageEndpoint + '&image=' + encodeURIComponent(galleryKeys[0]);
  for (const [identity, status] of [['tester', 200], ['other', 404]]) {
    const response = await worker.fetch(new Request(previewUrl, { headers: { 'oai-authenticated-user-id': identity } }), publicEnv());
    assert.equal(response.status, status);
  }
  const deleteImage = await worker.fetch(new Request(previewUrl, {
    method: 'DELETE', headers: { 'oai-authenticated-user-id': 'tester' },
  }), publicEnv());
  assert.equal(deleteImage.status, 200);
  assert.equal(objects.has(galleryKeys[0]), false);
  await publicRequest('/api/store/images/' + galleryKeys[0], { status: 404 });

  const origin = 'https://loja.kore.test';
  const indexableEnv = { ...publicEnv(), KORE_STORE_ORIGIN: origin, KORE_STORE_INDEX: '1' };
  const { payload: productPage } = await publicRequest('/produto/' + productSlug, { env: { ...indexableEnv, DB: db } });
  assert.match(productPage, /<title>Produto de teste \| KORE Motopeças<\/title>/);
  assert.ok(productPage.includes('href="' + origin + '/produto/' + productSlug + '"'));
  assert.ok(productPage.includes('content="' + origin + '/api/store/images/' + savedImage.imageKey + '"'));
  const jsonLd = productPage.match(/<script type="application\/ld\+json">(.+)<\/script>/)[1];
  assert.equal(JSON.parse(jsonLd).sku, 'TEST-001');
  assert.equal(JSON.parse(jsonLd).offers.price, '175.00');
  assert.match(productPage, /<h1>Produto de teste<\/h1>/);
  assert.equal((await publicRequest('/produto/' + productSlug)).response.headers.get('x-robots-tag'), 'noindex, nofollow');
  const badImageResponse = await worker.fetch(new Request('https://check.sites.test/api/product-image?mode=live&product=product-test', {
    method: 'POST', headers: { 'oai-authenticated-user-id': 'tester', 'content-type': 'image/png', 'content-length': '4' }, body: new Uint8Array([0, 1, 2, 3]),
  }), publicEnv());
  assert.equal(badImageResponse.status, 400);
  const noBucketResponse = await worker.fetch(new Request('https://check.sites.test/api/product-image?mode=live&product=product-test', {
    method: 'POST', headers: { 'oai-authenticated-user-id': 'tester', 'content-type': 'image/png', 'content-length': String(png.byteLength) }, body: png,
  }), { DB: db });
  assert.equal(noBucketResponse.status, 503);
  await write('product.update', {
    id: 'product-test', name: 'Produto de teste', sku: 'TEST-001', category: 'Freios', salePrice: 17500,
    status: 'active', descriptionShort: 'Peça de demonstração para validar o catálogo.', description: 'Descrição de teste.',
    manufacturer: 'Marca de teste', manufacturerCode: 'FAB-01', ownStock: 0, storeEnabled: false,
    oemCodes: ['OEM-ABC'], fitments: [],
  }, 'unpublish-test');
  assert.equal((await publicRequest('/api/store/catalog?q=TEST-001')).payload.total, 0);
  await publicRequest('/api/store/products/' + productSlug, { status: 404 });
  const privateImageResponse = await worker.fetch(new Request('https://loja.kore.test/api/store/images/' + savedImage.imageKey), publicEnv());
  assert.equal(privateImageResponse.status, 404);
  await publicRequest('/api/store/images/' + galleryKeys[1], { status: 404 });
  const hiddenPage = await publicRequest('/produto/' + productSlug, { status: 404, env: indexableEnv });
  assert.equal(hiddenPage.response.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(hiddenPage.payload, /<h1>Produto de teste<\/h1>/);
  await write('product.update', {
    id: 'product-test', name: 'Produto de teste', sku: 'TEST-001', category: 'Freios', salePrice: 17500,
    status: 'active', descriptionShort: 'Peça de demonstração para validar o catálogo.', description: 'Descrição de teste.',
    manufacturer: 'Marca de teste', manufacturerCode: 'FAB-01', ownStock: 0, storeEnabled: true,
    oemCodes: ['OEM-ABC'], fitments: [],
  }, 'republish-test');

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
  assert.equal(live.storeOwner, storeOwner);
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
  assert.equal((await publicRequest('/api/store/catalog?q=TEST-002')).payload.total, 0);
  const path = '/api/imports?mode=live';
  const sheet = { supplierId: 'supplier-test', day: date, fileName: 'precario.csv', complete: false,
    columns: { code: '0', amount: '1', stock: '2' }, rows: [{ code: 'FOR-001', productId: 'product-test', amount: 10000, stock: 0 }] };
  await request(path, { body: sheet, status: 401, user: null });
  await request(path, { body: sheet, status: 404, user: 'other' });
  const partial = await request(path, { body: sheet });
  assert.equal(partial.replay, false);
  assert.deepEqual((await request('/api/workspace')).importMappings[0], {
    supplierId: 'supplier-test', code: '0', amount: '1', stock: '2',
  });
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
  assert.equal((await publicRequest('/api/store/catalog?q=TEST-001')).payload.items[0].availability, 'confirm');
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
  const hostConfig = { ...publicEnv(), KORE_STORE_HOST: 'loja.kore.test', KORE_ADMIN_HOST: 'admin.kore.test' };
  const publicPage = await cloudflare.fetch(new Request('https://loja.kore.test/'), hostConfig);
  assert.equal(publicPage.status, 200);
  assert.match(await publicPage.text(), /store\.js/);
  const spoofedAdminApi = await cloudflare.fetch(new Request('https://loja.kore.test/api/workspace?mode=live', {
    headers: { 'oai-authenticated-user-id': 'attacker' },
  }), hostConfig);
  assert.equal(spoofedAdminApi.status, 404);
  const publicAdminPage = await cloudflare.fetch(new Request('https://loja.kore.test/admin'), hostConfig);
  assert.equal(publicAdminPage.status, 404);
  const spoofedProtectedApi = await cloudflare.fetch(new Request('https://admin.kore.test/api/workspace?mode=live', {
    headers: { 'oai-authenticated-user-id': 'attacker' },
  }), hostConfig);
  assert.equal(spoofedProtectedApi.status, 401);
  const robots = await worker.fetch(new Request('https://loja.kore.test/robots.txt'), publicEnv());
  assert.match(await robots.text(), /Disallow: \/admin/);
  await publicRequest('/sitemap.xml', { status: 404 });
  const sitemap = await publicRequest('/sitemap.xml', { env: { ...indexableEnv, DB: db } });
  assert.ok(sitemap.payload.includes(origin + '/produto/' + productSlug));
  const demoProduct = await publicDemo.fetch(new Request(origin + '/produto/' + productSlug), {});
  assert.equal(demoProduct.status, 200);
  assert.equal(demoProduct.headers.get('x-robots-tag'), 'noindex, nofollow');
  const demoRobots = await publicDemo.fetch(new Request(origin + '/robots.txt'), {});
  assert.match(await demoRobots.text(), /^Disallow: \/$/m);
  const rawAdmin = await worker.fetch(new Request(origin + '/admin'), publicEnv());
  assert.equal(rawAdmin.status, 401);
  console.log('Validados: painel, CSV, importação idempotente, vendas, NF-e simulada, catálogo, publicação, compatibilidade, galeria, autorização e SEO.');
} finally {
  db.close();
  rmSync(scratch, { force: true, recursive: true });
}
