import test from 'node:test';
import assert from 'node:assert/strict';
import { mapDistributionScale } from '../src/utils/distributionScale.js';

const config = { mode: 'scale', unitsPerBox: 6, scale: [
  { color: 'Azul', size: 'M', units: 2 },
  { color: 'Azul', size: 'L', units: 4 }
] };
const variants = [{ itemId: 'sku-l', color: 'AZUL', size: 'L' }, { itemId: 'sku-m', color: ' Azul ', size: 'm' }];

test('asigna la escala por color y talle al ID existente, independientemente del orden', () => {
  const snapshot = JSON.stringify(config);
  assert.deepEqual(mapDistributionScale(config, variants, 6), { 'sku-l': 4, 'sku-m': 2 });
  assert.equal(JSON.stringify(config), snapshot);
});

test('rechaza otras presentaciones, variantes faltantes o repetidas y escalas parciales', () => {
  assert.throws(() => mapDistributionScale(config, variants, 12), /presentación/);
  assert.throws(() => mapDistributionScale(config, variants.slice(0, 1), 6), /cubrir todas/);
  assert.throws(() => mapDistributionScale(config, [variants[0], variants[0]], 6), /coincidir/);
  assert.throws(() => mapDistributionScale(config, [{ ...variants[0], size: 'XL' }], 6), /coincidir/);
  assert.throws(() => mapDistributionScale({ ...config, scale: [{ ...config.scale[0], units: 6 }] }, variants, 6), /coincidir/);
});

test('modo manual exige conteo y nunca se convierte automáticamente en escala', () => {
  assert.throws(() => mapDistributionScale({ mode: 'manual' }, variants, 6), /unidades contadas/);
  assert.throws(() => mapDistributionScale({ mode: 'simple' }, variants, 6), /no tiene una escala/);
});
