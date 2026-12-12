import { id, InputError, str } from './input.mjs';
import { sendNotification } from './notifications.mjs';
import { protectSensitiveJson, revealSensitive, revealSensitiveJson } from './data-protection.mjs';

const hosts = {
  homologacao: 'https://homologacao.focusnfe.com.br',
  producao: 'https://api.focusnfe.com.br',
};
const providerStates = {
  autorizado: 'authorized',
  processando_autorizacao: 'processing',
  erro_autorizacao: 'rejected',
  cancelado: 'cancelled',
  denegado: 'denied',
};
const editable = new Set(['draft', 'rejected']);
const submitted = new Set(['sending', 'processing', 'authorized', 'cancelled', 'denied']);
const sellerPaid = new Set(['paid', 'ordered', 'shipped', 'delivered']);
const orderPaid = new Set(['paid', 'partially_refunded']);
const states = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));
const privateHeaders = { 'Cache-Control': 'private, no-store' };

function safeFiscalMessage(value) {
  return value ? 'O emissor retornou uma mensagem. Consulte o painel fiscal do provedor para ver os detalhes.' : '';
}

export const draftFields = {
  name: ['Nome do destinatário', 60],
  document: ['CPF ou CNPJ', 22],
  email: ['E-mail do destinatário', 60],
  street: ['Logradouro', 60],
  number: ['Número', 60],
  district: ['Bairro', 60],
  city: ['Município', 60],
  state: ['UF', 2],
  zipcode: ['CEP', 10],
  ieType: ['Indicador da inscrição estadual', 1],
  recipientIE: ['Inscrição estadual', 14],
  nature: ['Natureza da operação', 60],
  destination: ['Destino', 1],
  finalConsumer: ['Consumidor final', 1],
  presence: ['Presença do comprador', 1],
  freightMode: ['Modalidade do frete', 1],
  freight: ['Frete cobrado', 16],
  total: ['Valor total fiscal', 16],
  payment: ['Forma de pagamento', 2],
  paymentIntegration: ['Integração do pagamento', 1],
  paymentAcquirer: ['CNPJ da credenciadora', 18],
  paymentAuth: ['Autorização do pagamento', 128],
  unit: ['Unidade comercial', 6],
  ncm: ['NCM', 8],
  cfop: ['CFOP', 4],
  origin: ['Origem do produto', 1],
  icms: ['CST ou CSOSN do ICMS', 12],
  pis: ['CST do PIS', 2],
  cofins: ['CST da Cofins', 2],
  extraItem: ['Campos tributários do item', 4000],
  extraTotals: ['Totais tributários da nota', 4000],
  extraInfo: ['Informações complementares', 2000],
};

function config(env, environment) {
  const issuer = String(env.FOCUS_NFE_CNPJ || '').replace(/\D/g, '');
  const issuerIE = String(env.FOCUS_NFE_IE || '').replace(/\D/g, '');
  const token = environment === 'producao' ? env.FOCUS_NFE_TOKEN_PRODUCAO : env.FOCUS_NFE_TOKEN_HOMOLOGACAO;
  const ready = /^[0-9]{14}$/.test(issuer) && /^[0-9]{2,14}$/.test(issuerIE) && /^[A-Za-z0-9_.-]+$/.test(token || '');
  return { origin: hosts[environment], issuer, issuerIE, token, ready };
}

export function fiscalInfo(env, mode) {
  const environment = mode === 'live' && env.FOCUS_NFE_ENV === 'producao' ? 'producao' : 'homologacao';
  return { environment, configured: mode === 'live' && config(env, environment).ready };
}

export function invoiceSummaries(db, owner) {
  return db.prepare(`SELECT sale_id AS saleId, environment, status, number, updated_at AS updatedAt
    FROM invoices WHERE owner = ? ORDER BY updated_at DESC`).bind(owner);
}

async function load(db, env, owner, saleId, environment) {
  const row = await db.prepare(`SELECT * FROM invoices WHERE owner = ? AND sale_id = ? AND environment = ?`)
    .bind(owner, saleId, environment).first();
  if (row) row.draft = await revealSensitive(env, 'invoice:' + owner + ':' + saleId + ':' + environment + ':draft', row.draft);
  return row;
}

function details(row) {
  return row ? {
    status: row.status, number: row.number, key: row.access_key, draft: JSON.parse(row.draft),
    message: row.message, updatedAt: row.updated_at, revision: row.revision,
    xml: Boolean(row.xml_path), danfe: Boolean(row.danfe_path),
  } : null;
}

function readDraft(form) {
  if (!form || typeof form !== 'object' || Array.isArray(form)) throw new InputError('Dados fiscais inválidos.');
  return Object.fromEntries(Object.entries(draftFields).map(([key, [label, limit]]) => [key, str(form[key], label, limit)]));
}

function choices(value, allowed, label) {
  if (!allowed.includes(value)) throw new InputError('Confira ' + label + '.');
  return Number(value);
}

function matches(value, pattern, label) {
  if (!pattern.test(value)) throw new InputError('Confira ' + label + '.');
  return value;
}

function brl(value, label) {
  const normalized = value.includes(',') ? value.replaceAll('.', '').replace(',', '.') : value;
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(normalized)) throw new InputError('Confira ' + label + '.');
  return Number(normalized).toFixed(2);
}

function extras(value, label, totals = false) {
  if (!value) return {};
  let fields;
  try { fields = JSON.parse(value); } catch { throw new InputError('Confira o JSON em ' + label + '.'); }
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw new InputError('Use um objeto JSON em ' + label + '.');
  const tax = /^(icms|fcp|ipi|pis|cofins|ibs_cbs|ibs|cbs|is)_[a-z0-9_]+$/;
  const totalsKeys = /^(valor_total_ii|valor_(icms|fcp|ipi|pis|cofins|ibs|cbs|seguro|outras_despesas|desconto|imposto_importacao)(_[a-z0-9_]+)?|base_calculo_(icms|ibs|cbs)(_[a-z0-9_]+)?)$/;
  for (const [key, amount] of Object.entries(fields)) {
    const allowed = totals ? totalsKeys.test(key) || tax.test(key) : tax.test(key) || ['cest', 'codigo_beneficio_fiscal', 'codigo_barras_comercial', 'codigo_barras_tributavel', 'valor_desconto',
      'valor_seguro', 'valor_outras_despesas'].includes(key);
    if (!allowed || !((typeof amount === 'string' && amount.length <= 120) || (typeof amount === 'number' && Number.isFinite(amount)))) {
      throw new InputError('Campo complementar inválido em ' + label + '.');
    }
  }
  return fields;
}

function payloadFor(form, sale, credentials, environment) {
  return buildNfePayload(form, [{
    sku: sale.sku,
    productName: sale.productName,
    quantity: sale.quantity,
    unitPrice: sale.unitPrice,
    discount: 0,
    ncm: form.ncm,
    cfop: form.cfop,
    origin: form.origin,
  }], credentials, environment);
}

function buildNfePayload(form, items, credentials, environment) {
  for (const [key, [label]] of Object.entries(draftFields)) {
    if (!['recipientIE', 'email', 'paymentIntegration', 'paymentAcquirer', 'paymentAuth', 'extraItem', 'extraTotals', 'extraInfo'].includes(key) && !form[key]) throw new InputError('Preencha ' + label + '.');
  }
  const document = matches(form.document.replace(/\D/g, ''), /^(\d{11}|\d{14})$/, 'o CPF ou CNPJ do destinatário');
  const ieType = choices(form.ieType, ['1', '2', '9'], 'o indicador da inscrição estadual');
  const cep = matches(form.zipcode.replace(/\D/g, ''), /^\d{8}$/, 'o CEP');
  const uf = form.state.toUpperCase();
  if (!states.has(uf)) throw new InputError('Confira a UF.');
  if (ieType === 1 || form.recipientIE) matches(form.recipientIE, /^\d{2,14}$/, 'a inscrição estadual do destinatário');
  const total = brl(form.total, 'o valor total fiscal');
  const freight = brl(form.freight, 'o frete cobrado');
  const freightCents = Math.round(Number(freight) * 100);
  const freightMode = choices(form.freightMode, ['0', '1', '2', '3', '4', '9'], 'a modalidade do frete');
  if (freightMode === 9 && Number(freight) > 0) throw new InputError('O valor do frete deve ser zero para a modalidade sem frete.');
  if (!['01', '02', '03', '04', '05', '10', '11', '12', '13', '15', '16', '17', '18', '19', '20', '21', '22'].includes(form.payment)) {
    throw new InputError('Confira a forma de pagamento.');
  }
  const payment = { forma_pagamento: form.payment, valor_pagamento: total };
  if (form.paymentIntegration || ['03', '04'].includes(form.payment)) {
    payment.tipo_integracao = choices(form.paymentIntegration, ['1', '2'], 'a integração do pagamento');
    if (form.paymentIntegration === '1') {
      payment.cnpj_credenciadora = matches(form.paymentAcquirer.replace(/\D/g, ''), /^\d{14}$/, 'o CNPJ da credenciadora');
      if (!form.paymentAuth) throw new InputError('Informe a autorização do pagamento integrado.');
      payment.numero_autorizacao = form.paymentAuth;
    }
  }
  const email = environment === 'producao' && form.email ?
    matches(form.email, /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/, 'o e-mail do destinatário') : '';
  const grossCents = items.reduce((acc, item) => acc + item.unitPrice * item.quantity, 0);
  const gross = (grossCents / 100).toFixed(2);
  let remainingFreight = freightCents;
  const nfeItems = items.map((item, idx) => {
    const itemGrossCents = item.unitPrice * item.quantity;
    const itemFreightCents = idx === items.length - 1
      ? remainingFreight
      : (grossCents > 0 ? Math.floor(freightCents * itemGrossCents / grossCents) : 0);
    remainingFreight -= itemFreightCents;
    const itemNcm = matches((item.ncm || form.ncm).replace(/\D/g, ''), /^\d{8}$/, `o NCM do item ${idx + 1}`);
    const itemCfop = matches(item.cfop || form.cfop, /^[56]\d{3}$/, `o CFOP de saída do item ${idx + 1}`);
    const itemOrigin = choices(item.origin || form.origin, ['0', '1', '2', '3', '4', '5', '6', '7', '8'], 'a origem do produto');
    const unitValue = (item.unitPrice / 100).toFixed(2);
    return {
      ...extras(form.extraItem, 'tributos do item'),
      numero_item: idx + 1,
      codigo_produto: String(item.sku || '').slice(0, 60),
      descricao: String(item.productName || '').slice(0, 120),
      codigo_ncm: itemNcm,
      cfop: itemCfop,
      unidade_comercial: form.unit.toUpperCase(),
      quantidade_comercial: item.quantity,
      valor_unitario_comercial: unitValue,
      unidade_tributavel: form.unit.toUpperCase(),
      quantidade_tributavel: item.quantity,
      valor_unitario_tributavel: unitValue,
      valor_bruto: (itemGrossCents / 100).toFixed(2),
      valor_frete: (itemFreightCents / 100).toFixed(2),
      ...(item.discount > 0 ? { valor_desconto: (item.discount / 100).toFixed(2) } : {}),
      inclui_no_total: 1,
      icms_origem: itemOrigin,
      icms_situacao_tributaria: matches(form.icms, /^\d{2,3}(?:_[a-z]{2,8})?$/, 'a situação tributária do ICMS'),
      pis_situacao_tributaria: matches(form.pis, /^\d{2}$/, 'a situação tributária do PIS'),
      cofins_situacao_tributaria: matches(form.cofins, /^\d{2}$/, 'a situação tributária da Cofins'),
    };
  });
  return {
    ...extras(form.extraTotals, 'totais tributários', true),
    cnpj_emitente: credentials.issuer,
    inscricao_estadual_emitente: credentials.issuerIE,
    natureza_operacao: form.nature,
    data_emissao: new Date().toISOString(),
    tipo_documento: 1,
    finalidade_emissao: 1,
    local_destino: choices(form.destination, ['1', '2'], 'o destino da operação'),
    consumidor_final: choices(form.finalConsumer, ['0', '1'], 'o tipo de consumidor'),
    presenca_comprador: choices(form.presence, ['0', '1', '2', '3', '4', '5', '9'], 'a presença do comprador'),
    modalidade_frete: freightMode,
    nome_destinatario: environment === 'homologacao' ? 'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL' : form.name,
    [document.length === 11 ? 'cpf_destinatario' : 'cnpj_destinatario']: document,
    logradouro_destinatario: form.street,
    numero_destinatario: form.number,
    bairro_destinatario: form.district,
    municipio_destinatario: form.city,
    uf_destinatario: uf,
    cep_destinatario: cep,
    indicador_inscricao_estadual_destinatario: ieType,
    ...(form.recipientIE ? { inscricao_estadual_destinatario: form.recipientIE } : {}),
    ...(email ? { email_destinatario: email } : {}),
    ...(form.extraInfo ? { informacoes_adicionais_contribuinte: form.extraInfo } : {}),
    valor_produtos: gross,
    valor_frete: freight,
    valor_total: total,
    formas_pagamento: [payment],
    items: nfeItems,
  };
}

async function provider(credentials, path, payload, method = null) {
  const httpMethod = method || (payload ? 'POST' : 'GET');
  return fetch(credentials.origin + path, {
    method: httpMethod,
    headers: { Accept: 'application/json', Authorization: 'Basic ' + btoa(credentials.token + ':'),
      ...(payload ? { 'Content-Type': 'application/json' } : {}) },
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
    ...(payload ? { body: JSON.stringify(payload) } : {}),
  });
}

function documentPath(value) {
  if (typeof value !== 'string' || !/^\/arquivos\/[A-Za-z0-9_./-]+$/.test(value) || value.includes('..')) return null;
  return value;
}

async function applyProvider(db, row, response, sending) {
  let parsed;
  try { parsed = await response.json(); } catch { parsed = {}; }
  if (!parsed || typeof parsed !== 'object') parsed = {};
  const providerStatus = typeof parsed.status === 'string' ? parsed.status : '';
  const knownStatus = Object.hasOwn(providerStates, providerStatus) ? providerStates[providerStatus] : null;
  let status = row.status;
  let message = typeof parsed.mensagem_sefaz === 'string' ? parsed.mensagem_sefaz :
    typeof parsed.mensagem === 'string' ? parsed.mensagem : null;

  if (knownStatus && (response.ok || knownStatus === 'rejected' && response.status === 422) && (!parsed.ref || parsed.ref === row.reference)) {
    status = knownStatus;
  } else if (sending && !String(parsed.codigo || '').startsWith('nfe_') &&
    ([400, 401, 403, 415].includes(response.status) || response.status === 422 && Array.isArray(parsed.erros))) {
    status = 'rejected';
    message ||= 'O emissor recusou a solicitação. Confira os dados e a configuração.';
  } else if (!sending && response.status === 404 && ['sending', 'processing'].includes(row.status)) {
    status = 'processing';
    const waited = Date.now() - Date.parse(row.updated_at) > 60000;
    if (waited) status = 'rejected';
    message = waited ? 'A referência não foi localizada. Você pode reenviar com a mesma referência.' : 'Referência ainda não localizada. Consulte novamente em instantes.';
  } else if (sending) {
    status = 'processing';
    message ||= 'Resposta inconclusiva. Consulte o status antes de qualquer reenvio.';
  } else {
    throw new InputError('O emissor não retornou um status de autorização. Tente consultar novamente.', 502);
  }

  const authorized = status === 'authorized';
  const text = (value, limit) => typeof value === 'string' || typeof value === 'number' ? String(value).slice(0, limit) : null;
  await db.prepare(`UPDATE invoices SET status = ?, number = ?, access_key = ?, xml_path = ?, danfe_path = ?,
    message = ?, revision = revision + 1, updated_at = ?
    WHERE owner = ? AND sale_id = ? AND environment = ? AND revision = ?`)
    .bind(status, authorized ? text(parsed.numero, 20) || row.number : row.number, authorized ? text(parsed.chave_nfe, 64) || row.access_key : row.access_key,
      authorized ? documentPath(parsed.caminho_xml_nota_fiscal) || row.xml_path : row.xml_path,
      authorized ? documentPath(parsed.caminho_danfe) || row.danfe_path : row.danfe_path,
      safeFiscalMessage(message) || null, status === row.status && response.status === 404 ? row.updated_at : new Date().toISOString(),
      row.owner, row.sale_id, row.environment, row.revision).run();
}

async function send(db, row, sale, credentials) {
  if (!row || !editable.has(row.status)) throw new InputError('Salve um rascunho antes de pedir a autorização.', 409);
  if (!sellerPaid.has(sale.status)) throw new InputError('Confirme o pagamento da venda primeiro.', 409);
  if (row.issuer && row.issuer !== credentials.issuer) throw new InputError('O CNPJ atual é diferente do emissor vinculado a esta referência.', 409);
  const payload = payloadFor(JSON.parse(row.draft), sale, credentials, row.environment);
  const now = new Date().toISOString();
  const lock = await db.prepare(`UPDATE invoices SET status = 'sending', issuer = ?, message = NULL, updated_at = ?, revision = revision + 1
    WHERE owner = ? AND sale_id = ? AND environment = ? AND revision = ? AND status IN ('draft', 'rejected')
    AND EXISTS (SELECT 1 FROM sales s WHERE s.owner = invoices.owner AND s.id = invoices.sale_id
      AND s.status IN ('paid', 'ordered', 'shipped', 'delivered'))`)
    .bind(credentials.issuer, now, row.owner, row.sale_id, row.environment, row.revision).run();
  if (!lock.meta.changes) throw new InputError('A nota já está sendo usada. Atualize seu status.', 409);
  const locked = { ...row, status: 'sending', updated_at: now, revision: row.revision + 1 };

  let response;
  try {
    response = await provider(credentials, '/v2/nfe?ref=' + locked.reference, payload);
  } catch {
    response = Response.json({ mensagem: 'Conexão interrompida. Consulte o status antes de reenviar.' }, { status: 502 });
  }
  await applyProvider(db, locked, response, true);
}

async function download(row, credentials, file) {
  if (row.status !== 'authorized') throw new InputError('O documento ainda não está autorizado.', 409);
  const path = documentPath(file === 'xml' ? row.xml_path : row.danfe_path);
  if (!path) throw new InputError('Arquivo indisponível. Atualize o status da nota.', 404);
  let response;
  try {
    response = await fetch(credentials.origin + path, {
      headers: { Authorization: 'Basic ' + btoa(credentials.token + ':') },
      redirect: 'error', signal: AbortSignal.timeout(12000),
    });
  } catch { throw new InputError('Não foi possível baixar o documento agora.', 502); }
  if (!response.ok) throw new InputError('O emissor não disponibilizou o documento.', 502);
  return new Response(response.body, { headers: {
    ...privateHeaders, 'Content-Type': file === 'xml' ? 'application/xml' : 'application/pdf',
    'Content-Disposition': 'attachment; filename="kore-' + row.reference + (file === 'xml' ? '.xml"' : '-danfe.pdf"'),
    'X-Content-Type-Options': 'nosniff',
  } });
}

export async function handleInvoice(request, env, owner, mode) {
  const db = env.DB;
  const search = new URL(request.url).searchParams;
  if (search.has('order')) return handleOrderInvoice(request, env, owner, mode);
  const saleId = id(search.get('sale'));
  const settings = fiscalInfo(env, mode);
  const environment = search.get('env') || settings.environment;
  if (!Object.hasOwn(hosts, environment) || (mode !== 'live' && environment !== 'homologacao')) {
    throw new InputError('Ambiente fiscal inválido.');
  }
  const sale = await db.prepare(`SELECT s.status, s.quantity, s.unit_price AS unitPrice, p.name AS productName, p.sku
    FROM sales s JOIN products p ON p.owner = s.owner AND p.id = s.product_id
    WHERE s.owner = ? AND s.id = ?`).bind(owner, saleId).first();
  if (!sale) throw new InputError('Venda não encontrada.', 404);
  const row = await load(db, env, owner, saleId, environment);
  const creds = config(env, environment);
  const configured = mode === 'live' && creds.ready && (!row?.issuer || row.issuer === creds.issuer);
  const output = current => Response.json({ invoice: details(current), environment, configured,
    canSend: configured && environment === settings.environment && sellerPaid.has(sale.status) }, { headers: privateHeaders });

  if (request.method === 'GET' && !search.has('file')) return output(row);
  const file = search.get('file');
  if (request.method === 'GET' && (file === 'xml' || file === 'danfe')) {
    if (!configured || !row) throw new InputError('Documento indisponível.', 404);
    return download(row, creds, file);
  }

  if (request.method !== 'POST' || request.headers.get('sec-fetch-site') === 'cross-site' ||
    !request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    throw new InputError('Requisição fiscal inválida.', 405);
  }
  const raw = await request.text();
  if (raw.length > 16000) throw new InputError('Os dados fiscais excederam o limite.', 413);
  let body;
  try { body = JSON.parse(raw); } catch { throw new InputError('Dados fiscais inválidos.'); }

  if (body?.action === 'save') {
    if (sale.status === 'cancelled' || (row && !editable.has(row.status))) throw new InputError('Esta nota não pode ser editada.', 409);
    if (environment !== settings.environment) throw new InputError('Este não é o ambiente fiscal ativo.', 409);
    const form = readDraft(body.draft);
    const now = new Date().toISOString();
    if (row) {
      const updated = await db.prepare(`UPDATE invoices SET draft = ?, updated_at = ?, revision = revision + 1
        WHERE owner = ? AND sale_id = ? AND environment = ? AND revision = ? AND status IN ('draft', 'rejected')`)
        .bind(await protectSensitiveJson(env, 'invoice:' + owner + ':' + saleId + ':' + environment + ':draft', form), now, owner, saleId, environment, body.revision).run();
      if (!updated.meta.changes) throw new InputError('A nota mudou. Reabra o rascunho e revise os dados.', 409);
    } else {
      const reference = 'kore' + crypto.randomUUID().replaceAll('-', '');
      const created = await db.prepare(`INSERT INTO invoices (owner, sale_id, environment, reference, status, draft, updated_at)
        VALUES (?, ?, ?, ?, 'draft', ?, ?) ON CONFLICT (owner, sale_id, environment) DO NOTHING`)
        .bind(owner, saleId, environment, reference, await protectSensitiveJson(env, 'invoice:' + owner + ':' + saleId + ':' + environment + ':draft', form), now).run();
      if (!created.meta.changes) throw new InputError('Já existe um rascunho para esta venda.', 409);
    }
  } else if (body?.action === 'send' && row) {
    if (!configured || environment !== settings.environment) throw new InputError('Configure o emissor neste ambiente para autorizar a NF-e.', 409);
    if (body.revision !== row.revision) throw new InputError('A nota mudou. Reabra e revise o rascunho.', 409);
    await send(db, row, sale, creds);
  } else if (body?.action === 'refresh' && row && (submitted.has(row.status) || row.issuer)) {
    if (!configured) throw new InputError('Configure o emissor para consultar esta nota.', 409);
    if (row.status === 'sending' && Date.now() - Date.parse(row.updated_at) < 15000) {
      throw new InputError('O envio está em andamento. Consulte novamente em instantes.', 409);
    }
    let response;
    try { response = await provider(creds, '/v2/nfe/' + row.reference); }
    catch { throw new InputError('Não foi possível consultar o emissor agora.', 502); }
    await applyProvider(db, row, response, false);
  } else {
    throw new InputError('Ação fiscal indisponível.', 409);
  }
  return output(await load(db, env, owner, saleId, environment));
}


async function recordFiscalEvent(db, { owner, orderId = null, saleId = null, environment, eventType, status, message = '', payload = {} }) {
  try {
    await db.prepare(
      `INSERT INTO fiscal_events (id, owner, order_id, sale_id, environment, event_type, status, message, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind('fev-' + crypto.randomUUID(), owner, orderId, saleId, environment, eventType, status, safeFiscalMessage(message).slice(0, 500), '{}', new Date().toISOString()).run();
  } catch (err) {
    console.error('Fiscal event log error', err.name);
  }
}

async function applyOrderProvider(db, env, row, order, response, sending, mode) {
  let parsed;
  try { parsed = await response.json(); } catch { parsed = {}; }
  if (!parsed || typeof parsed !== 'object') parsed = {};
  const providerStatus = typeof parsed.status === 'string' ? parsed.status : '';
  const knownStatus = Object.hasOwn(providerStates, providerStatus) ? providerStates[providerStatus] : null;
  let status = row.status;
  let message = typeof parsed.mensagem_sefaz === 'string' ? parsed.mensagem_sefaz :
    typeof parsed.mensagem === 'string' ? parsed.mensagem : null;

  if (knownStatus && (response.ok || knownStatus === 'rejected' && response.status === 422) && (!parsed.ref || parsed.ref === row.reference)) {
    status = knownStatus;
  } else if (sending && !String(parsed.codigo || '').startsWith('nfe_') &&
    ([400, 401, 403, 415].includes(response.status) || response.status === 422 && Array.isArray(parsed.erros))) {
    status = 'rejected';
    message ||= 'O emissor recusou a solicitação. Confira os dados e a configuração.';
  } else if (!sending && response.status === 404 && ['sending', 'processing'].includes(row.status)) {
    status = 'processing';
    const waited = Date.now() - Date.parse(row.updated_at) > 60000;
    if (waited) status = 'rejected';
    message = waited ? 'A referência não foi localizada. Você pode reenviar com a mesma referência.' : 'Referência ainda não localizada. Consulte novamente em instantes.';
  } else if (sending) {
    status = 'processing';
    message ||= 'Resposta inconclusiva. Consulte o status antes de qualquer reenvio.';
  } else {
    throw new InputError('O emissor não retornou um status de autorização. Tente consultar novamente.', 502);
  }

  const authorized = status === 'authorized';
  const now = new Date().toISOString();
  const text = (value, limit) => typeof value === 'string' || typeof value === 'number' ? String(value).slice(0, limit) : null;
  const nextNumber = authorized ? text(parsed.numero, 20) || row.number : row.number;
  const nextKey = authorized ? text(parsed.chave_nfe, 64) || row.access_key : row.access_key;
  const nextXml = authorized ? documentPath(parsed.caminho_xml_nota_fiscal) || row.xml_path : row.xml_path;
  const nextDanfe = authorized ? documentPath(parsed.caminho_danfe) || row.danfe_path : row.danfe_path;

  await db.batch([
    db.prepare(
      `UPDATE order_invoices SET status = ?, number = ?, access_key = ?, xml_path = ?, danfe_path = ?,
        message = ?, revision = revision + 1, updated_at = ?
       WHERE owner = ? AND order_id = ? AND environment = ? AND revision = ?`,
    ).bind(status, nextNumber, nextKey, nextXml, nextDanfe, safeFiscalMessage(message) || null,
      status === row.status && response.status === 404 ? row.updated_at : now,
      row.owner, row.order_id, row.environment, row.revision),
    db.prepare(`UPDATE orders SET fiscal_status = ?, updated_at = ? WHERE owner = ? AND id = ?`)
      .bind(status, now, row.owner, row.order_id),
  ]);

  await recordFiscalEvent(db, {
    owner: row.owner,
    orderId: row.order_id,
    environment: row.environment,
    eventType: sending ? 'send_response' : 'refresh_response',
    status,
    message: message || '',
    payload: { numero: nextNumber, chave_nfe: nextKey },
  });

  if (authorized && order?.customer_email && row.status !== 'authorized') {
    await sendNotification(db, env, {
      owner: row.owner,
      template: 'invoice_available',
      recipient: order.customer_email,
      data: { name: order.customer_name, orderNumber: order.number, invoiceNumber: nextNumber || '' },
      referenceType: 'order',
      referenceId: row.order_id,
      idempotencyKey: `nfe_auth:${row.order_id}:${row.environment}`,
      isDemo: mode !== 'live',
    });
  }
}

export async function handleOrderInvoice(request, env, owner, mode) {
  const db = env.DB;
  const search = new URL(request.url).searchParams;
  const orderId = id(search.get('order'));
  const settings = fiscalInfo(env, mode);
  const environment = search.get('env') || settings.environment;
  if (!Object.hasOwn(hosts, environment) || (mode !== 'live' && environment !== 'homologacao')) {
    throw new InputError('Ambiente fiscal inválido.');
  }

  const order = await db.prepare(
    `SELECT id, number, customer_name AS customerName, customer_email AS customerEmail, customer_cpf AS customerCpf,
            shipping_address_json AS shippingAddressJson, order_status AS orderStatus, payment_status AS paymentStatus,
            freight, discount, total
     FROM orders WHERE owner = ? AND id = ?`,
  ).bind(owner, orderId).first();
  if (!order) throw new InputError('Pedido não encontrado.', 404);

  order.customerName = await revealSensitive(env, 'order:' + owner + ':' + orderId + ':customer_name', order.customerName);
  order.customerCpf = await revealSensitive(env, 'order:' + owner + ':' + orderId + ':customer_cpf', order.customerCpf);
  order.shippingAddress = await revealSensitiveJson(env, 'order:' + owner + ':' + orderId + ':shipping_address_json', order.shippingAddressJson);
  order.customer_name = order.customerName;

  const itemsRes = await db.prepare(
    `SELECT oi.product_id AS productId, oi.sku, oi.product_name AS productName, oi.quantity, oi.unit_price AS unitPrice, oi.discount,
            p.ncm, p.cfop_default AS cfop, p.origin_code AS origin
     FROM order_items oi LEFT JOIN products p ON p.owner = oi.owner AND p.id = oi.product_id
     WHERE oi.owner = ? AND oi.order_id = ? ORDER BY oi.created_at ASC`,
  ).bind(owner, orderId).all();
  const orderItems = itemsRes.results;
  if (!orderItems.length) throw new InputError('O pedido não possui itens para faturamento.', 409);

  const loadOrderInvoice = async () => {
    const row = await db.prepare(
      `SELECT * FROM order_invoices WHERE owner = ? AND order_id = ? AND environment = ?`,
    ).bind(owner, orderId, environment).first();
    if (row) row.draft = await revealSensitive(env, 'order-invoice:' + owner + ':' + orderId + ':' + environment + ':draft', row.draft);
    return row;
  };

  const row = await loadOrderInvoice();
  const creds = config(env, environment);
  const configured = mode === 'live' && creds.ready && (!row?.issuer || row.issuer === creds.issuer);
  const canSend = configured && environment === settings.environment && orderPaid.has(order.paymentStatus) && ['confirmed','preparing','shipped','delivered'].includes(order.orderStatus);

  const output = current => Response.json({
    invoice: details(current),
    environment,
    configured,
    canSend,
    order: {
      id: order.id,
      number: order.number,
      customerName: order.customerName,
      customerEmail: order.customerEmail,
      customerCpf: order.customerCpf,
      shippingAddress: order.shippingAddress,
      freight: order.freight,
      total: order.total,
      items: orderItems,
    },
  }, { headers: privateHeaders });

  if (request.method === 'GET' && !search.has('file')) return output(row);
  const file = search.get('file');
  if (request.method === 'GET' && (file === 'xml' || file === 'danfe')) {
    if (!configured || !row) throw new InputError('Documento indisponível.', 404);
    return download(row, creds, file);
  }

  if (request.method !== 'POST' || request.headers.get('sec-fetch-site') === 'cross-site' ||
    !request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    throw new InputError('Requisição fiscal inválida.', 405);
  }
  const raw = await request.text();
  if (raw.length > 24000) throw new InputError('Os dados fiscais excederam o limite.', 413);
  let body;
  try { body = JSON.parse(raw); } catch { throw new InputError('Dados fiscais inválidos.'); }

  const now = new Date().toISOString();
  if (body?.action === 'save') {
    if (order.orderStatus === 'cancelled' || (row && !editable.has(row.status))) {
      throw new InputError('Esta nota não pode ser editada.', 409);
    }
    if (environment !== settings.environment) throw new InputError('Este não é o ambiente fiscal ativo.', 409);
    const form = readDraft(body.draft);
    if (row) {
      const updated = await db.prepare(
        `UPDATE order_invoices SET draft = ?, updated_at = ?, revision = revision + 1
         WHERE owner = ? AND order_id = ? AND environment = ? AND revision = ? AND status IN ('draft', 'rejected')`,
      ).bind(await protectSensitiveJson(env, 'order-invoice:' + owner + ':' + orderId + ':' + environment + ':draft', form), now, owner, orderId, environment, body.revision).run();
      if (!updated.meta.changes) throw new InputError('A nota mudou. Reabra o rascunho e revise os dados.', 409);
    } else {
      const reference = 'kore' + crypto.randomUUID().replaceAll('-', '');
      const created = await db.prepare(
        `INSERT INTO order_invoices (owner, order_id, environment, reference, status, draft, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'draft', ?, ?, ?) ON CONFLICT (owner, order_id, environment) DO NOTHING`,
      ).bind(owner, orderId, environment, reference, await protectSensitiveJson(env, 'order-invoice:' + owner + ':' + orderId + ':' + environment + ':draft', form), now, now).run();
      if (!created.meta.changes) throw new InputError('Já existe um rascunho para este pedido.', 409);
      await db.prepare(`UPDATE orders SET fiscal_status = 'draft', updated_at = ? WHERE owner = ? AND id = ?`).bind(now, owner, orderId).run();
    }
    await recordFiscalEvent(db, { owner, orderId, environment, eventType: 'draft_saved', status: 'draft' });
  } else if (body?.action === 'send' && row) {
    if (!configured || environment !== settings.environment) {
      throw new InputError('Configure o emissor neste ambiente para autorizar a NF-e.', 409);
    }
    if (!editable.has(row.status)) throw new InputError('Esta nota já foi enviada ou autorizada.', 409);
    if (!canSend) throw new InputError('Confirme o pedido e o pagamento primeiro.', 409);
    if (body.revision !== row.revision) throw new InputError('A nota mudou. Reabra e revise o rascunho.', 409);

    const payload = buildNfePayload(JSON.parse(row.draft), orderItems, creds, environment);
    const lock = await db.prepare(
      `UPDATE order_invoices SET status = 'sending', issuer = ?, message = NULL, updated_at = ?, revision = revision + 1
       WHERE owner = ? AND order_id = ? AND environment = ? AND revision = ? AND status IN ('draft', 'rejected')`,
    ).bind(creds.issuer, now, owner, orderId, environment, row.revision).run();
    if (!lock.meta.changes) throw new InputError('A nota já está sendo processada. Atualize o status.', 409);
    await db.prepare(`UPDATE orders SET fiscal_status = 'sending', updated_at = ? WHERE owner = ? AND id = ?`).bind(now, owner, orderId).run();

    const locked = { ...row, status: 'sending', updated_at: now, revision: row.revision + 1 };
    let response;
    try {
      response = await provider(creds, '/v2/nfe?ref=' + locked.reference, payload, 'POST');
    } catch {
      response = Response.json({ mensagem: 'Conexão interrompida. Consulte o status antes de reenviar.' }, { status: 502 });
    }
    await applyOrderProvider(db, env, locked, { ...order, customer_name: order.customerName, customer_email: order.customerEmail }, response, true, mode);
  } else if (body?.action === 'refresh' && row && (submitted.has(row.status) || row.issuer)) {
    if (!configured) throw new InputError('Configure o emissor para consultar esta nota.', 409);
    if (row.status === 'sending' && Date.now() - Date.parse(row.updated_at) < 15000) {
      throw new InputError('O envio está em andamento. Consulte novamente em instantes.', 409);
    }
    let response;
    try { response = await provider(creds, '/v2/nfe/' + row.reference); }
    catch { throw new InputError('Não foi possível consultar o emissor agora.', 502); }
    await applyOrderProvider(db, env, row, { ...order, customer_name: order.customerName, customer_email: order.customerEmail }, response, false, mode);
  } else if (body?.action === 'cancel' && row && row.status === 'authorized') {
    if (!configured) throw new InputError('Configure o emissor para cancelar esta nota.', 409);
    const justificativa = str(body.justificativa, 'justificativa de cancelamento', 255, true);
    if (justificativa.length < 15) throw new InputError('A justificativa fiscal deve ter pelo menos 15 caracteres.');
    let response;
    try { response = await provider(creds, '/v2/nfe/' + row.reference, { justificativa }, 'DELETE'); }
    catch { throw new InputError('Não foi possível cancelar a nota no emissor agora.', 502); }
    const parsed = await response.json().catch(() => ({}));
    if (!response.ok || parsed?.status !== 'cancelado') {
      throw new InputError(parsed?.mensagem || 'O emissor recusou o cancelamento da NF-e.', 422);
    }
    await db.batch([
      db.prepare(`UPDATE order_invoices SET status = 'cancelled', message = ?, revision = revision + 1, updated_at = ? WHERE owner = ? AND order_id = ? AND environment = ?`)
        .bind(justificativa, now, owner, orderId, environment),
      db.prepare(`UPDATE orders SET fiscal_status = 'cancelled', updated_at = ? WHERE owner = ? AND id = ?`).bind(now, owner, orderId),
    ]);
    await recordFiscalEvent(db, { owner, orderId, environment, eventType: 'cancelled', status: 'cancelled', message: justificativa });
  } else {
    throw new InputError('Ação fiscal indisponível.', 409);
  }

  return output(await loadOrderInvoice());
}

export async function downloadOrderInvoiceForCustomer(db, env, owner, orderNumber, customerId, file) {
  if (file !== 'xml' && file !== 'danfe') throw new InputError('Arquivo fiscal inválido.');
  const order = await db.prepare('SELECT id FROM orders WHERE owner = ? AND number = ? AND customer_id = ?')
    .bind(owner, orderNumber, customerId).first();
  if (!order) throw new InputError('Pedido não encontrado.', 404);
  const row = await db.prepare(
    `SELECT * FROM order_invoices WHERE owner = ? AND order_id = ? AND status = 'authorized' AND environment = ? ORDER BY updated_at DESC LIMIT 1`,
  ).bind(owner, order.id, fiscalInfo(env,'live').environment).first();
  if (!row) throw new InputError('Nota fiscal autorizada não encontrada para este pedido.', 404);
  const creds = config(env, row.environment);
  if (!creds.ready) throw new InputError('Documento indisponível no momento.', 503);
  return download(row, creds, file);
}
