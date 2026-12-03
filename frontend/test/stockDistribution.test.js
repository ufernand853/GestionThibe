import test from 'node:test';
import assert from 'node:assert/strict';
import { matrixFromScale, matrixToScale, distributionFormError, hasDistributionSuggestions,
  matrixFromSuggestions, initialDistributionMatrix, mergeDistributionSuggestions,
  detectedDistributionOptions, initialDistributionForm, prefillDistributionUnitsPerBox } from '../src/utils/stockDistribution.js';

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

test('usa las combinaciones del catálogo sin dividir etiquetas ni inferir cantidades', () => {
  const suggestions = [
    { color: 'Azul/Blanco', size: 'S-M' }, { color: 'Azul/Blanco', size: 'L' },
    { color: 'Negro', size: 'S-M' }, { color: 'Negro', size: 'L' }
  ];
  assert.deepEqual(matrixFromSuggestions(suggestions), {
    colors: ['Azul/Blanco', 'Negro'], sizes: ['S-M', 'L'], values: [['0', '0'], ['0', '0']]
  });
  assert.equal(hasDistributionSuggestions(suggestions), true);
  assert.equal(hasDistributionSuggestions([{ color: '', size: '' }]), false);
});

test('inicia sin escala con los ejes inferidos pero conserva una escala propia o heredada completa', () => {
  const suggestions = [{ color: 'Nuevo', size: 'XL' }];
  const config = { mode: 'scale', unitsPerBox: 18, scale: [{ color: 'Anterior', size: 'M', units: 18 }] };
  assert.deepEqual(initialDistributionMatrix(config, suggestions), {
    colors: ['Anterior'], sizes: ['M'], values: [['18']]
  });
  for (const mode of ['simple', 'manual']) {
    assert.deepEqual(initialDistributionMatrix({ mode, unitsPerBox: 48, scale: [] }, suggestions), {
      colors: ['Nuevo'], sizes: ['XL'], values: [['0']]
    });
  }
  assert.deepEqual(initialDistributionMatrix(null, suggestions).values, [['0']]);
});

test('une ejes por NFC, mayúsculas y espacios conservando etiquetas, cantidades y combinaciones anteriores', () => {
  const matrix = { colors: ['Marrón', 'Negro'], sizes: ['M'], values: [['3'], ['7']] };
  const suggestions = [{ color: ' MARRO\u0301N ', size: 'm' }, { color: 'Azul', size: 'L' }];
  assert.deepEqual(mergeDistributionSuggestions(matrix, suggestions), {
    colors: ['Marrón', 'Negro', 'Azul'], sizes: ['M', 'L'], values: [['3', '0'], ['7', '0'], ['0', '0']]
  });
  assert.deepEqual(matrix.values, [['3'], ['7']]);
});

test('conserva una dimensión vacía anterior y sus cantidades al incorporar nuevas opciones', () => {
  const matrix = { colors: [''], sizes: ['M'], values: [['12']] };
  assert.deepEqual(mergeDistributionSuggestions(matrix, [{ color: 'Azul', size: 'M' }]), {
    colors: ['', 'Azul'], sizes: ['M'], values: [['12'], ['0']]
  });
});

test('rechaza uniones de más de 50 celdas y ejes duplicados sin mutar la matriz', () => {
  const matrix = { colors: Array.from({ length: 10 }, (_, i) => `Color ${i}`), sizes: ['S', 'M', 'L', 'XL', 'XXL'], values: Array.from({ length: 10 }, () => ['1', '1', '1', '1', '1']) };
  const before = JSON.stringify(matrix);
  assert.throws(() => mergeDistributionSuggestions(matrix, [{ color: 'Otro', size: 'M' }]), /supera las 50/);
  assert.equal(JSON.stringify(matrix), before);
  assert.throws(() => mergeDistributionSuggestions({ colors: ['Azul', ' azul '], sizes: ['M'], values: [['2'], ['3']] }, [{ color: 'Negro', size: 'M' }]), /repetidos/);
});

test('24GM237 muestra Beige y Negro sin inventar talles y conserva Simple15 frente a ficha84', () => {
  const suggestions = [{ color: 'Beige', size: '' }, { color: 'Negro', size: '' }];
  const saved = { mode: 'simple', unitsPerBox: 15, safetyStock: 1, lowStockThreshold: 2, scale: [] };
  assert.deepEqual(detectedDistributionOptions(suggestions), { colors: ['Beige', 'Negro'], sizes: [], combinationCount: 2 });
  assert.deepEqual(initialDistributionForm(saved, suggestions, 84), {
    mode: 'simple', unitsPerBox: '15', safetyStock: '1', lowStockThreshold: '2'
  });
  assert.deepEqual(initialDistributionMatrix(saved, suggestions).values, [['0'], ['0']]);
  assert.equal(saved.unitsPerBox, 15);
});

test('solo las configuraciones nuevas proponen escala para varias combinaciones y toman uPB de ficha', () => {
  const suggestions = [{ color: 'Beige', size: '' }, { color: 'Negro', size: '' }];
  assert.deepEqual(initialDistributionForm(null, suggestions, 84), {
    mode: 'scale', unitsPerBox: '84', safetyStock: '0', lowStockThreshold: '2'
  });
  for (const options of [[], [{ color: '', size: '' }], [{ color: 'Beige', size: '' }]]) {
    assert.equal(initialDistributionForm(null, options).mode, 'simple');
  }
  const inherited = { mode: 'manual', unitsPerBox: 12, safetyStock: 0, lowStockThreshold: 4, scale: [] };
  assert.equal(initialDistributionForm(inherited, suggestions, 84).mode, 'manual');
  assert.equal(initialDistributionForm(inherited, suggestions, 84).unitsPerBox, '12');
});

test('una ficha tardía completa solo uPB vacío sin regla efectiva ni edición manual', () => {
  const empty = initialDistributionForm(null);
  assert.equal(prefillDistributionUnitsPerBox(empty, { hasEffectiveConfig: false, edited: false, unitsPerBox: 84 }).unitsPerBox, '84');
  for (const changes of [{ hasEffectiveConfig: true }, { edited: true }, { unitsPerBox: null }, { unitsPerBox: 0 }]) {
    assert.strictEqual(prefillDistributionUnitsPerBox(empty, { hasEffectiveConfig: false, edited: false, unitsPerBox: 84, ...changes }), empty);
  }
  const written = { ...empty, unitsPerBox: '15' };
  assert.strictEqual(prefillDistributionUnitsPerBox(written, { hasEffectiveConfig: false, edited: false, unitsPerBox: 84 }), written);
});
