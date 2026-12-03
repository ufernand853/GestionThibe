import test from 'node:test';
import assert from 'node:assert/strict';
import { matrixFromScale, matrixToScale, distributionFormError } from '../src/utils/stockDistribution.js';

test('la matriz conserva curvas distintas por color, incluyendo una dimensión sin nombre', () => {
  const scale = [{ color: 'Negro', size: '', units: 18 }, { color: 'Celeste', size: '', units: 10 }];
  assert.deepEqual(matrixToScale(matrixFromScale(scale)), scale);
});

test('valida suma, enteros y etiquetas duplicadas normalizadas', () => {
  const form = { mode: 'scale', unitsPerBox: '2', safetyStock: '0', lowStockThreshold: '2' };
  const matrix = { colors: ['Azul'], sizes: ['M'], values: [['2']] };
  assert.equal(distributionFormError(form, matrix), '');
  assert.match(distributionFormError(form, { ...matrix, values: [['1']] }), /debe sumar/);
  assert.match(distributionFormError(form, { ...matrix, values: [['']] }), /enteros/);
  assert.match(distributionFormError(form, { colors: ['Azul', ' azul '], sizes: ['M'], values: [['1'], ['1']] }), /repetidos/);
});
