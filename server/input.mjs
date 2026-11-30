export class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function str(value, label, limit, required = false) {
  if (value == null && !required) return '';
  if (typeof value !== 'string') throw new InputError(label + ' inválido.');
  const clean = value.trim();
  if (required && !clean) throw new InputError('Preencha ' + label + '.');
  if (clean.length > limit) throw new InputError(label + ' deve ter até ' + limit + ' caracteres.');
  return clean;
}

export function id(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,90}$/.test(value)) {
    throw new InputError('Registro inválido.');
  }
  return value;
}
