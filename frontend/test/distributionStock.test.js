import test from 'node:test';
import assert from 'node:assert/strict';
import { distributionStockImportError, stockLocationLabel, stockToDistributionInputs } from '../src/utils/distributionStock.js';

const stock = { itemId: 'item', unitsPerBox: 6, readAt: '2026-12-03T12:00:00Z' };
const location = { locationId: 'deposit', locationName: 'Central', type: 'warehouse', status: 'active', isLocal: false, usableForSimulation: true, boxes: 40, units: 4 };
const simple = { mode: 'simple', unitsPerBox: 6 };

test('simple reemplaza cajas y sueltas sin convertirlas dos veces', () => {
  const imported = stockToDistributionInputs(stock, location, simple);
  assert.equal(imported.closedBoxes, '40');
  assert.deepEqual(imported.looseUnits, { '["",""]': '4' });
  assert.equal(imported.source.unassignedUnits, 0);
  assert.equal(Number(imported.closedBoxes) * simple.unitsPerBox + Number(imported.looseUnits['["",""]']), 244);
});

test('escala importa cajas y deja las sueltas pendientes de reparto', () => {
  const imported = stockToDistributionInputs(stock, location, { mode: 'scale', unitsPerBox: 6 });
  assert.deepEqual(imported.looseUnits, {});
  assert.equal(imported.source.unassignedUnits, 4);
  assert.equal(imported.source.locationName, 'Central');
});

test('manual no supone contenido de las cajas ni asigna sueltas a una variante', () => {
  const imported = stockToDistributionInputs({ ...stock, unitsPerBox: null }, location, { mode: 'manual', unitsPerBox: 48 });
  assert.equal(imported.closedBoxes, '40');
  assert.deepEqual(imported.looseUnits, {});
  assert.deepEqual(imported.manualRows, [{ color: '', size: '', units: '0', counted: false }]);
  assert.equal(imported.source.unassignedUnits, 4);
  assert.equal(imported.source.manual, true);
});

test('bloquea ubicaciones inválidas, configuración faltante y cantidades fuera de límite', () => {
  for (const changes of [{ isLocal: true }, { type: 'external' }, { type: 'externalOrigin' }, { status: 'inactive' }, { status: 'missing' }, { usableForSimulation: false }]) {
    assert.match(distributionStockImportError(stock, { ...location, ...changes }, simple), /depósitos activos/);
  }
  assert.match(distributionStockImportError(stock, location, null), /configuración válida/);
  for (const changes of [{ boxes: 1000001 }, { units: 1000001 }, { boxes: -1 }, { units: 1.5 }]) {
    assert.match(distributionStockImportError(stock, { ...location, ...changes }, simple), /1.000.000/);
  }
});

test('simple y escala exigen la misma capacidad de caja solo cuando hay cajas', () => {
  for (const mode of ['simple', 'scale']) {
    assert.match(distributionStockImportError(stock, location, { mode, unitsPerBox: 48 }), /Revisá esa diferencia/);
    assert.match(distributionStockImportError({ ...stock, unitsPerBox: null }, location, { mode, unitsPerBox: 6 }), /no tiene unidades por caja/);
    assert.equal(distributionStockImportError({ ...stock, unitsPerBox: null }, { ...location, boxes: 0 }, { mode, unitsPerBox: 6 }), '');
  }
});

test('la tabla distingue locales, ubicaciones externas y ubicaciones eliminadas', () => {
  assert.equal(stockLocationLabel(location), 'Depósito');
  assert.equal(stockLocationLabel({ ...location, isLocal: true }), 'Local');
  assert.equal(stockLocationLabel({ ...location, type: 'external', status: 'inactive' }), 'Externa · Inactiva');
  assert.equal(stockLocationLabel({ ...location, type: null, status: 'missing' }), 'Ubicación desconocida');
});
