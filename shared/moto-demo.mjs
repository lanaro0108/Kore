export const demoSupplier = 'torque-moto';

export const exampleParts = [
  { id: 'moto-pads', sku: 'FRE-001', name: 'Pastilha de freio dianteira', category: 'Freios', sale: 9990, previous: 6400, current: 5800, stock: 18 },
  { id: 'moto-oil', sku: 'MOT-001', name: 'Filtro de óleo', category: 'Motor', sale: 3790, previous: 1950, current: 2180, stock: 36 },
  { id: 'moto-drive', sku: 'TRA-001', name: 'Kit relação 428', category: 'Transmissão', sale: 24990, previous: 13500, current: 14900, stock: 14 },
  { id: 'moto-plug', sku: 'IGN-001', name: 'Vela de ignição', category: 'Ignição', sale: 3290, previous: 1530, current: 1530, stock: 52 },
  { id: 'moto-air', sku: 'MOT-002', name: 'Filtro de ar', category: 'Motor', sale: 5790, previous: 3200, current: null, stock: 12 },
];

export function motoExampleRows(current) {
  return exampleParts.flatMap(({ sku, name, previous, current: present, stock }) => {
    const amount = current ? present : previous;
    return amount == null ? [] : [[sku, name, (amount / 100).toFixed(2).replace('.', ','), stock]];
  });
}
