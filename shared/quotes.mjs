export const maxQuotesPerFile = 500;

export function supplierCode(value) {
  return String(value ?? '').normalize('NFKC').trim().toUpperCase();
}
