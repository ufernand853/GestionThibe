import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSeasonalWithdrawalItemSummaries,
  computeSeasonalWithdrawalAlerts,
  getCurrentSeason,
  normalizeSeason
} from '../src/utils/seasonalWithdrawalAlerts.js';

test('determina la temporada para el hemisferio sur', () => {
  assert.equal(getCurrentSeason(new Date(2026, 6, 1)), 'Otoño/Invierno');
  assert.equal(getCurrentSeason(new Date(2026, 0, 1)), 'Primavera/Verano');
});

test('mantiene compatibilidad con las temporadas anteriores', () => {
  assert.equal(normalizeSeason('Otoño'), 'Otoño/Invierno');
  assert.equal(normalizeSeason('Verano'), 'Primavera/Verano');
});

test('avisa artículos de temporada activa sin retiros durante 30 días', () => {
  const now = new Date('2026-07-15T12:00:00Z');
  const items = [
    { id: 'old-winter', code: 'A', season: 'Otoño/Invierno', total: { boxes: 2 }, createdAt: '2026-01-01T00:00:00Z', boxStockSince: '2026-01-01T00:00:00Z' },
    { id: 'recent', code: 'B', season: 'Sin temporada', total: { boxes: 1 }, createdAt: '2026-01-01T00:00:00Z', boxStockSince: '2026-01-01T00:00:00Z' },
    { id: 'summer', code: 'C', season: 'Primavera/Verano', total: { units: 3 }, createdAt: '2026-01-01T00:00:00Z' },
    { id: 'new', code: 'D', season: 'Sin temporada', total: { units: 1 }, createdAt: '2026-07-01T00:00:00Z' },
    { id: 'depleted', code: 'E', season: 'Otoño/Invierno', total: { boxes: 0, units: 0 }, createdAt: '2026-01-01T00:00:00Z' }
  ];
  const requests = [
    { itemId: 'recent', type: 'egress', status: 'executed', executedAt: '2026-07-01T00:00:00Z' }
  ];
  const result = computeSeasonalWithdrawalAlerts(items, requests, { now });
  assert.equal(result.activeSeason, 'Otoño/Invierno');
  assert.deepEqual(result.alerts.map(item => item.id), ['old-winter']);
  assert.equal(result.alerts[0].lastWithdrawalAt, null);
});

test('incluye únicamente artículos con stock en cajas', () => {
  const result = computeSeasonalWithdrawalAlerts([
    { id: 'with-boxes', code: 'A', season: 'Sin temporada', total: { boxes: 2, units: 0 }, createdAt: '2026-01-01T00:00:00Z', boxStockSince: '2026-01-01T00:00:00Z' },
    { id: 'with-units', code: 'B', season: 'Sin temporada', total: { boxes: 0, units: 4 }, createdAt: '2026-01-01T00:00:00Z' },
    { id: 'depleted', code: 'C', season: 'Sin temporada', total: { boxes: 0, units: 0 }, createdAt: '2026-01-01T00:00:00Z' }
  ], [], { now: new Date('2026-07-15T12:00:00Z') });

  assert.deepEqual(result.alerts.map(item => item.id), ['with-boxes']);
});

const restockedItem = {
  id: 'restocked', code: 'R', season: 'Sin temporada',
  total: { boxes: 3, units: 0 }, createdAt: '2026-01-01T12:00:00Z',
  boxStockSince: '2026-06-15T12:00:00Z'
};

test('no cuenta los meses sin stock al reponer un artículo agotado', () => {
  const result = computeSeasonalWithdrawalAlerts([
    { ...restockedItem, boxStockSince: '2026-07-14T12:00:00Z' }
  ], [
    { itemId: 'restocked', type: 'egress', status: 'executed', executedAt: '2026-04-01T12:00:00Z' }
  ], { now: new Date('2026-07-15T12:00:00Z') });
  assert.deepEqual(result.alerts, []);
});

test('el plazo se cumple a los 30 días exactos desde la reposición', () => {
  assert.deepEqual(computeSeasonalWithdrawalAlerts([restockedItem], [], {
    now: new Date('2026-07-15T11:59:59Z')
  }).alerts, []);

  const [alert] = computeSeasonalWithdrawalAlerts([restockedItem], [], {
    now: new Date('2026-07-15T12:00:00Z')
  }).alerts;
  assert.equal(alert.daysWithoutWithdrawal, 30);
  assert.equal(alert.withdrawalReferenceAt, '2026-06-15T12:00:00.000Z');
  assert.equal(alert.lastWithdrawalAt, null);
});

test('un retiro posterior a la reposición inicia un nuevo plazo', () => {
  const requests = [
    { item: { id: 'restocked' }, type: 'egress', status: 'executed', executedAt: '2026-07-01T12:00:00Z' },
    { itemId: 'restocked', type: 'egress', status: 'executed', executedAt: '2026-06-20T12:00:00Z' },
    { itemId: 'restocked', type: 'egress', status: 'pending', requestedAt: '2026-07-30T12:00:00Z' },
    { itemId: 'restocked', type: 'ingress', status: 'executed', executedAt: '2026-07-30T12:00:00Z' }
  ];
  assert.deepEqual(computeSeasonalWithdrawalAlerts([restockedItem], requests, {
    now: new Date('2026-07-15T12:00:00Z')
  }).alerts, []);
  const [alert] = computeSeasonalWithdrawalAlerts([restockedItem], requests, {
    now: new Date('2026-07-31T12:00:00Z')
  }).alerts;
  assert.equal(alert.daysWithoutWithdrawal, 30);
  assert.equal(alert.lastWithdrawalAt, '2026-07-01T12:00:00Z');
  assert.equal(alert.withdrawalReferenceAt, '2026-07-01T12:00:00.000Z');
});

test('editar otros datos no reinicia el plazo y conserva la temporada activa', () => {
  const result = computeSeasonalWithdrawalAlerts([
    { ...restockedItem, updatedAt: '2026-07-15T12:00:00Z' },
    { ...restockedItem, id: 'summer', code: 'S', season: 'Primavera/Verano' },
    { ...restockedItem, id: 'empty', code: 'E', total: { boxes: 0, units: 4 } }
  ], [], { now: new Date('2026-07-15T12:00:00Z') });
  assert.deepEqual(result.alerts.map(item => item.id), ['restocked']);
  assert.equal(result.alerts[0].daysWithoutWithdrawal, 30);
});

test('sin reposición comprobada conserva la referencia y pertenencia anteriores', () => {
  const result = computeSeasonalWithdrawalAlerts([
    { ...restockedItem, boxStockSince: null }
  ], [{ itemId: 'restocked', type: 'egress', status: 'executed', executedAt: '2026-02-26T15:30:00Z' }], {
    now: new Date('2026-12-08T15:30:00Z')
  });
  assert.equal(result.alerts.length, 1);
  assert.equal(result.alerts[0].daysWithoutWithdrawal, 285);
  assert.equal(result.alerts[0].withdrawalReferenceAt, '2026-02-26T15:30:00.000Z');
  assert.equal(result.alerts[0].lastWithdrawalAt, '2026-02-26T15:30:00Z');
});

test('una reposición histórica recuperada descarta los 285 días del retiro anterior', () => {
  const result = computeSeasonalWithdrawalAlerts([
    { ...restockedItem, code: 'ST0402', boxStockSince: '2026-12-07T15:30:00Z', boxStockSinceStatus: 'reconstructed' },
    { ...restockedItem, id: 'second', code: 'ST0403', boxStockSince: '2026-12-07T15:30:00Z', boxStockSinceStatus: 'reconstructed' }
  ], ['restocked', 'second'].map(itemId => ({
    itemId, type: 'egress', status: 'executed', executedAt: '2026-02-26T15:30:00Z'
  })), { now: new Date('2026-12-08T15:30:00Z') });
  assert.deepEqual(result.alerts, []);
});

test('fechas inválidas o futuras no reinician el cálculo anterior', () => {
  const result = computeSeasonalWithdrawalAlerts([
    { ...restockedItem, boxStockSince: 'incorrecta' },
    { ...restockedItem, id: 'future', code: 'F', boxStockSince: '2027-01-01T12:00:00Z' }
  ], [], { now: new Date('2026-12-08T15:30:00Z') });
  assert.equal(result.alerts.length, 2);
  assert.ok(result.alerts.every(item => item.withdrawalReferenceAt === '2026-01-01T12:00:00.000Z'));
});

test('conserva los 300 artículos antiguos y su orden cuando no hay prueba de reposición', () => {
  const now = new Date('2026-12-08T15:30:00Z');
  const items = Array.from({ length: 300 }, (_, index) => ({
    ...restockedItem, id: `legacy-${index}`, code: `A${String(index).padStart(3, '0')}`,
    boxStockSince: null, boxStockSinceStatus: 'unknown'
  }));
  const requests = items.map(item => ({
    itemId: item.id, type: 'egress', status: 'executed', executedAt: '2026-02-26T15:30:00Z'
  }));
  const result = computeSeasonalWithdrawalAlerts([...items].reverse(), requests, { now });
  assert.deepEqual(result.alerts.map(item => item.code), items.map(item => item.code));
  assert.ok(result.alerts.every(item => item.daysWithoutWithdrawal === 285));

  const confirmed = computeSeasonalWithdrawalAlerts(items.map((item, index) => index === 0
    ? { ...item, boxStockSince: '2026-12-07T15:30:00Z', boxStockSinceStatus: 'reconstructed' }
    : item), requests, { now });
  assert.equal(confirmed.alerts.length, 299);
  assert.deepEqual(confirmed.alerts.map(item => item.code), items.slice(1).map(item => item.code));
});

test('un retiro reciente o un alta reciente no se agregan como artículos pendientes', () => {
  const result = computeSeasonalWithdrawalAlerts([
    { ...restockedItem, id: 'recent-withdrawal', code: 'A', boxStockSince: null },
    { ...restockedItem, id: 'recent-creation', code: 'B', createdAt: '2026-12-07T15:30:00Z', boxStockSince: null }
  ], [{ itemId: 'recent-withdrawal', type: 'egress', status: 'executed', executedAt: '2026-12-07T15:30:00Z' }], {
    now: new Date('2026-12-08T15:30:00Z')
  });
  assert.deepEqual(result.alerts, []);
});

test('panel y alertas cuentan solo cajas de depósitos no locales', () => {
  const locations = [
    { id: 'warehouse', type: 'warehouse', isLocal: false },
    { _id: 'second', type: 'warehouse' },
    { id: 'store', type: 'warehouse', isLocal: true },
    { id: 'external', type: 'external' },
    { id: 'origin', type: 'externalOrigin' }
  ];
  const summaries = buildSeasonalWithdrawalItemSummaries([
    { ...restockedItem, total: { boxes: 999 }, stock: {
      warehouse: { boxes: 2, units: 5 }, second: { boxes: 1 },
      store: { boxes: 8 }, external: { boxes: 10 }, origin: { boxes: 4 }, missing: { boxes: 9 }
    } },
    { ...restockedItem, id: 'local-only', stock: { store: { boxes: 2 } } },
    { ...restockedItem, id: 'units-only', stock: new Map([['warehouse', { units: 7 }]]) }
  ], locations);
  assert.deepEqual(summaries.map(item => item.total), [
    { boxes: 3, units: 0 }, { boxes: 0, units: 0 }, { boxes: 0, units: 0 }
  ]);
  assert.equal(summaries[0].boxStockSince, restockedItem.boxStockSince);
  assert.deepEqual(computeSeasonalWithdrawalAlerts(summaries, [], {
    now: new Date('2026-07-15T12:00:00Z')
  }).alerts.map(item => item.id), ['restocked']);
});
