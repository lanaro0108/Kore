import Papa from 'papaparse';
import readXlsxFile from 'read-excel-file';
import { maxQuotesPerFile, supplierCode } from '../shared/quotes.mjs';
import { centsFromInput, normalize } from './model.mjs';

export async function readQuotesFile(file) {
  if (!/\.(csv|xlsx)$/i.test(file.name)) throw new Error('Selecione um arquivo CSV ou XLSX.');
  if (!file.size || file.size > 2 * 1024 * 1024) throw new Error('O arquivo deve ter até 2 MB e conter cotações.');

  let matrix;
  if (/\.xlsx$/i.test(file.name)) {
    try { matrix = await readXlsxFile(file, { sheet: 1 }); }
    catch { throw new Error('Não consegui ler a primeira aba do XLSX. Confira o arquivo.'); }
  } else {
    const bytes = await file.arrayBuffer();
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { text = new TextDecoder('windows-1252').decode(bytes); }
    const csv = Papa.parse(text, { skipEmptyLines: 'greedy', delimitersToGuess: [';', ',', '\t'] });
    if (csv.errors.length) throw new Error('Confira o formato do CSV e os separadores entre as colunas.');
    matrix = csv.data;
  }
  return prepareSheet(file.name, matrix);
}

export function prepareSheet(name, matrix) {
  const nonempty = matrix.filter(row => row.some(cell => cell != null && String(cell).trim()));
  if (nonempty.length < 2) throw new Error('A planilha precisa de cabeçalho e pelo menos uma cotação.');
  if (nonempty.length - 1 > maxQuotesPerFile) throw new Error('Use até ' + maxQuotesPerFile + ' cotações por arquivo.');
  const header = nonempty[0].map(value => String(value ?? '').trim().slice(0, 100));
  const headers = header.map((value, index) => value || 'Coluna ' + (index + 1));
  return { name: name.slice(0, 180), headers, rows: nonempty.slice(1) };
}

export function guessColumns(headers) {
  const fields = {
    code: ['sku', 'skufornecedor', 'cod', 'codigo', 'codpeca', 'codigodapeca', 'codigopeca', 'codigoproduto', 'codigofornecedor', 'referencia'],
    amount: ['preco', 'precocotado', 'precocompra', 'precodecompra', 'precoatual', 'precors', 'custo', 'custors', 'valor', 'valorrs', 'cotacao'],
    stock: ['estoque', 'estoquedisponivel', 'quantidade', 'saldo', 'qtd', 'unidades'],
  };
  const keys = headers.map(value => normalize(value).replace(/[^a-z0-9]/g, ''));
  return Object.fromEntries(Object.entries(fields).map(([field, options]) => {
    const index = keys.findIndex(key => options.includes(key));
    return [field, index < 0 ? '' : String(index)];
  }));
}

function price(value) {
  if (typeof value === 'number') {
    const cents = Math.round(value * 100);
    if (value < 0 || cents > 999999999 || !Number.isSafeInteger(cents)) throw new Error('Preço inválido');
    return cents;
  }
  const text = String(value ?? '').trim().replace(/^R\$\s*/i, '');
  if (/^\d{1,3}(\.\d{3})+$/.test(text)) return centsFromInput(text.replaceAll('.', ''), 'preço');
  if (!/^\d+(?:[,.]\d{1,2})?$/.test(text) && !/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(text)) throw new Error('Preço inválido');
  return centsFromInput(text, 'preço');
}

function inventory(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const count = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(count) || count > 9999999) throw new Error('Estoque inválido');
  return count;
}

export function previewQuotes(sheet, columns, products, savedCodes, selections) {
  if (!sheet || columns.code === '' || columns.amount === '') return [];
  const catalog = new Map(products.map(product => [supplierCode(product.sku), product.id]));
  const known = new Map(savedCodes.map(code => [code.code, code.productId]));
  const usedCodes = new Map();
  const usedPieces = new Map();

  const rows = sheet.rows.map((line, index) => {
    const rawCode = line[Number(columns.code)];
    const code = typeof rawCode === 'string' || typeof rawCode === 'number' ? supplierCode(rawCode) : '';
    const locked = known.has(code);
    const productId = known.get(code) || selections[code] || catalog.get(code) || '';
    let amount = null;
    let stock = null;
    let issue = '';
    try {
      amount = price(line[Number(columns.amount)]);
      if (columns.stock !== '') stock = inventory(line[Number(columns.stock)]);
    } catch (error) {
      issue = error.message.startsWith('Estoque') ? 'Estoque inválido' : 'Preço inválido';
    }
    if (!code || code.length > 90) issue = 'Código inválido';
    if (code) usedCodes.set(code, (usedCodes.get(code) || 0) + 1);
    if (productId) usedPieces.set(productId, (usedPieces.get(productId) || 0) + 1);
    return { index, code, productId, locked, amount, stock, issue };
  });
  return rows.map(row => ({
    ...row, issue: row.issue || (usedCodes.get(row.code) > 1 ? 'Código repetido' :
      usedPieces.get(row.productId) > 1 ? 'Peça repetida' : !row.productId ? 'Associe uma peça' : ''),
  }));
}
