export { shiftDay, today } from '../server/dates.mjs';

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const decimal = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const dayFormatter = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' });
const longFormatter = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
const integer = new Intl.NumberFormat('pt-BR');

export const money = cents => cents == null ? '—' : brl.format(cents / 100);
export const moneyInput = cents => cents == null ? '' : (cents / 100).toFixed(2).replace('.', ',');
export const formatInt = value => integer.format(value);
export const dayLabel = day => day ? dayFormatter.format(new Date(day + 'T12:00:00Z')) : '—';
export const longDayLabel = day => longFormatter.format(new Date(day + 'T12:00:00Z'));
export const shortDay = day => dayLabel(day).slice(0, 5);
export const normalize = value => String(value ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
export const quantityLabel = (n, singular, plural) => formatInt(n) + ' ' + (n === 1 ? singular : plural);
export const financials = sale => {
  const revenue = sale.unitPrice * sale.quantity;
  const cost = sale.unitCost * sale.quantity + sale.freight + sale.fees;
  return { revenue, cost, profit: revenue - cost, margin: revenue > 0 ? (revenue - cost) / revenue : null };
};
export const percent = ratio => ratio == null ? '—' : decimal.format(ratio * 100) + '%';

export function priceDirection(change) {
  if (change.missing) return 'missing';
  if (change.previous == null) return 'first';
  if (change.amount > change.previous) return 'up';
  if (change.amount < change.previous) return 'down';
  return 'same';
}

export const saleStatus = {
  received: { text: 'Recebido', color: '#94A3B8', tone: 'neutral' },
  paid: { text: 'Pagamento confirmado', color: '#60A5FA', tone: 'blue' },
  ordered: { text: 'Compra no fornecedor', color: '#F5AC5C', tone: 'amber' },
  shipped: { text: 'Enviado', color: '#A394F6', tone: 'violet' },
  delivered: { text: 'Entregue', color: '#6366F1', tone: 'green' },
  cancelled: { text: 'Cancelado', color: '#F28A97', tone: 'red' },
};

export function centsFromInput(value, label) {
  const trimmed = value.trim();
  const normalized = trimmed.includes(',') ? trimmed.replaceAll('.', '').replace(',', '.') : trimmed;
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
    throw new Error('Informe um valor válido para ' + label + '.');
  }
  const [whole, decimalPart = ''] = normalized.split('.');
  const cents = Number(whole) * 100 + Number(decimalPart.padEnd(2, '0'));
  if (cents > 999999999) throw new Error('O valor de ' + label + ' excede o limite.');
  return cents;
}

export function model(data) {
  const bySupplier = Object.fromEntries(data.suppliers.map(record => [record.id, record]));
  const byProduct = Object.fromEntries(data.products.map(record => [record.id, record]));
  const offersByProduct = new Map();
  const offersBySupplier = new Map();
  for (const offer of data.offers) {
    if (!offersByProduct.has(offer.productId)) offersByProduct.set(offer.productId, []);
    if (!offersBySupplier.has(offer.supplierId)) offersBySupplier.set(offer.supplierId, []);
    offersByProduct.get(offer.productId).push(offer);
    offersBySupplier.get(offer.supplierId).push(offer);
  }
  return { ...data, byProduct, bySupplier, offersByProduct, offersBySupplier };
}
