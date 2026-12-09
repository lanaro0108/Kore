import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { expect, test } from '@playwright/test';
import { today } from '../server/dates.mjs';

const origin = 'http://127.0.0.1:4174';
const own = { id: 'qa-own', name: 'Filtro de ensaio KORE', ownStock: 1 };
const supplier = { id: 'qa-supplier', name: 'Pastilha de ensaio KORE', ownStock: 0 };
const pickup = /Retirada no balcão/;
let stateDir;
let server;
let api;

test.use({ baseURL: origin, launchOptions: { executablePath: process.env.KORE_CHROMIUM_EXECUTABLE } });

async function write(action, data, requestId) {
  await expect(await api.post('/api/workspace?mode=live', { data: { action, data, requestId } })).toBeOK();
}

function productData(product, salePrice) {
  return { name: product.name, sku: product.id.toUpperCase(), salePrice, status: 'active' };
}

function publish(product, salePrice, requestId) {
  return write('product.update', {
    ...productData(product, salePrice), id: product.id, ownStock: product.ownStock, storeEnabled: true, category: 'Ensaio',
    oemCodes: ['OEM-ENSAIO'], fitments: [{ make: 'Honda', model: 'CG 160', version: 'Fan', yearFrom: 2020, yearTo: 2023 }],
  }, requestId);
}

test.beforeAll(async ({ playwright }) => {
  stateDir = await mkdtemp(join(tmpdir(), 'kore-browser-'));
  server = spawn(process.execPath, ['scripts/dev.mjs', '--port', '4174', '--state-dir', stateDir], {
    env: {
      ...process.env,
      KORE_ENV: 'test', KORE_PAYMENT_PROVIDER: 'sandbox', KORE_STORE_OWNER: JSON.stringify(['local-preview', 'live']),
      KORE_DATA_ACTIVE_KEY_ID: '', KORE_DATA_KEYS: '', KORE_WHATSAPP_PHONE: '+5511999999999',
      MELHOR_ENVIO_TOKEN: '', KORE_PUBLIC_DEMO: '1',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const output = createInterface({ input: server.stdout });
  let listening = false;
  for await (const line of output) {
    if (!line.startsWith('Loja KORE em ' + origin)) continue;
    listening = true;
    break;
  }
  expect(listening, 'O servidor local deve iniciar na porta 4174.').toBe(true);

  api = await playwright.request.newContext({ baseURL: origin });
  for (const product of [own, supplier]) {
    await write('product.create', productData(product, 5990), product.id);
    await publish(product, 5990, product.id + '-publish');
  }
  await write('supplier.create', { name: 'Fornecedor de ensaio', status: 'active' }, 'qa-supplier-org');
  await write('price.record', { productId: supplier.id, supplierId: 'qa-supplier-org', amount: 2600, stock: 5, day: today() }, 'qa-price');
});

test.afterAll(async () => {
  await api?.dispose();
  if (server && server.exitCode == null && server.signalCode == null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
  if (stateDir) await rm(stateDir, { recursive: true, force: true });
});

async function prepareCheckout(page, product, email) {
  await page.goto('/');
  await page.getByRole('link', { name: product.name, exact: true }).first().click();
  await expect(page.getByText('OEM-ENSAIO', { exact: true })).toBeVisible();
  await expect(page.getByText(/CG 160/)).toBeVisible();
  await page.locator('.store-product-detail').getByRole('button', { name: 'Adicionar ao carrinho' }).click();
  await page.getByRole('link', { name: 'Ver carrinho', exact: true }).click();
  await expect(page.getByRole('link', { name: product.name, exact: true })).toBeVisible();
  await page.getByPlaceholder('CEP para frete (00000-000)').fill('01001-000');
  await page.getByRole('button', { name: 'Calcular', exact: true }).click();
  await expect(page.getByText('KORE Motopeças — Retirada no balcão', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Ir para o checkout' }).click();

  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  for (const [label, value] of Object.entries({
    'Nome completo': 'Cliente de Ensaio', 'E-mail': email, Senha: 'Kore-ensaio!1234',
    'CPF (opcional, exigido no checkout)': '529.982.247-25', 'Telefone / WhatsApp': '11987654321',
  })) {
    await page.getByLabel(label, { exact: true }).fill(value);
  }
  await page.getByRole('checkbox', { name: /Li e concordo/ }).check();
  await page.locator('form').getByRole('button', { name: 'Criar conta', exact: true }).click();
  for (const [label, value] of Object.entries({
    'Nome do destinatário': 'Cliente de Ensaio', UF: 'SP', Logradouro: 'Rua de Ensaio',
    Número: '100', Bairro: 'Centro', Cidade: 'São Paulo', CEP: '01001-000',
  })) {
    await page.getByLabel(label, { exact: true }).fill(value);
  }
  await expect(page.getByRole('radio', { name: pickup })).toBeChecked();
}

async function submitCheckout(page, button) {
  const response = page.waitForResponse(result =>
    result.url() === origin + '/api/store/checkout' && result.request().method() === 'POST');
  await button.click();
  return response;
}

async function simulatePixConfirmation(paymentId) {
  const data = JSON.stringify({ id: 'browser-' + paymentId, providerPaymentId: paymentId, status: 'paid' });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', 'kore-sandbox-webhook-secret').update(`${timestamp}.${data}`).digest('hex');
  const response = await api.post('/api/webhooks/payments/sandbox', {
    data, headers: { 'Content-Type': 'application/json', 'x-kore-timestamp': timestamp, 'x-kore-signature': signature },
  });
  await expect(response).toBeOK();
  return response.json();
}

test('revisa o valor do pedido, reserva estoque próprio e confirma Pix simulado', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareCheckout(page, own, 'desktop@example.test');
  const pay = page.getByRole('button', { name: 'Confirmar pedido e pagar' });
  await expect(page.getByRole('radio', { name: /Frete a confirmar/ })).toBeDisabled();
  await expect(page.locator('.sale-totals').last()).toContainText('Grátis');
  await page.getByLabel('CEP', { exact: true }).fill('01001-00');
  await expect(pay).toBeDisabled();
  await page.getByLabel('CEP', { exact: true }).fill('01001-000');
  await expect(pay).toBeEnabled();

  await publish(own, 6490, 'qa-own-price-changed');
  const changed = await submitCheckout(page, pay);
  expect(changed.status()).toBe(409);
  await expect(page.getByRole('alert')).toContainText('O valor dos itens mudou');
  await expect(page.locator('.sale-totals').last()).toContainText(/R\$\s*64,90/);
  const created = await submitCheckout(page, pay);
  expect(created.status()).toBe(201);
  const { order, payment } = await created.json();
  expect(order).toMatchObject({ freight: 0, total: 6490 });
  expect(payment.status).toBe('pending');
  await expect(page.getByRole('heading', { name: 'Aguardando pagamento' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copiar Pix' })).toBeVisible();
  const catalog = await (await api.get('/api/store/catalog?q=QA-OWN')).json();
  expect(catalog.items[0].availability).toBe('confirm');

  expect(await simulatePixConfirmation(payment.provider_payment_id)).toMatchObject({ changed: true });
  expect(await simulatePixConfirmation(payment.provider_payment_id)).toMatchObject({ deduplicated: true });
  await page.getByRole('button', { name: 'Atualizar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pagamento confirmado' })).toBeVisible();
  await page.getByRole('button', { name: 'Voltar aos pedidos' }).click();
  await expect(page.getByText(order.number)).toBeVisible();
});

test('registra e cancela pedido de fornecedor no celular', async ({ browser }) => {
  const context = await browser.newContext({ baseURL: origin, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const page = await context.newPage();
    await prepareCheckout(page, supplier, 'mobile@example.test');
    await expect(page.getByText(/nenhuma cobrança será gerada agora/)).toBeVisible();
    const created = await submitCheckout(page, page.getByRole('button', { name: 'Solicitar confirmação do pedido' }));
    expect(created.status()).toBe(201);
    const { order, payment } = await created.json();
    expect(order.requiresSupplierConfirmation).toBe(true);
    expect(payment).toBeNull();
    await expect(page.getByRole('heading', { name: 'Aguardando confirmação de fornecedor' })).toBeVisible();
    await page.getByRole('button', { name: 'Cancelar pedido' }).click();
    await expect(page.getByRole('heading', { name: 'Cancelado' })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('mantém as páginas dentro da viewport e permite pular a navegação pelo teclado', async ({ page }) => {
  for (const width of [320, 390, 768, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ['/', '/conta', '/carrinho']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth, `${path} a ${width} px`).toBeLessThanOrEqual(width);
    }
  }
  await page.goto('/');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Pular para o conteúdo' })).toBeFocused();
});
