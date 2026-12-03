const test = require('node:test');
const assert = require('node:assert/strict');
const Item = require('../src/models/Item');
const Location = require('../src/models/Location');
const { serializeDistributionStock, getDistributionStock } = require('../src/services/distributionStockService');
const router = require('../src/routes/stockDistribution');

const ids = {
  item: '000000000000000000000001',
  warehouse: '000000000000000000000002',
  local: '000000000000000000000003',
  external: '000000000000000000000004',
  inactive: '000000000000000000000005',
  missing: '000000000000000000000006',
  origin: '000000000000000000000007',
  legacy: '000000000000000000000008',
  untyped: '000000000000000000000009'
};
const base = { _id: ids.item, code: 'FY01', sku: '000488', description: 'Jean recto hombre', unitsPerBox: 48 };
const chain = value => ({ select: () => ({ lean: async () => value }) });
const activeWarehouse = { _id: ids.warehouse, name: 'Depósito', type: 'warehouse', status: 'active', isLocal: false };

test('serializa cajas y sueltas de stock Map sin modificar el artículo', () => {
  const item = { ...base, stock: new Map([[ids.warehouse, { boxes: 10, units: 4 }]]) };
  const before = JSON.stringify([...item.stock]);
  const stock = serializeDistributionStock(item, [activeWarehouse]);
  assert.equal(stock.itemId, ids.item);
  assert.equal(stock.code, 'FY01');
  assert.equal(stock.sku, '000488');
  assert.equal(stock.unitsPerBox, 48);
  assert.equal(new Date(stock.readAt).toISOString(), stock.readAt);
  assert.deepEqual(stock.locations, [{
    locationId: ids.warehouse, locationName: 'Depósito', type: 'warehouse', status: 'active', isLocal: false,
    boxes: 10, units: 4, unitsInBoxes: 480, totalUnits: 484, usableForSimulation: true
  }]);
  assert.equal(JSON.stringify([...item.stock]), before);
});

test('stock plano conserva saldos cero y normaliza números antiguos como unidades sueltas', () => {
  const item = { ...base, sku: null, stock: { [ids.warehouse]: 7, [ids.legacy]: 0, [ids.local]: ' 3 ', 'histórico': { boxes: -2, units: 4.9 } } };
  const result = serializeDistributionStock(item, [activeWarehouse]);
  assert.equal(result.sku, 'FY01');
  assert.equal(result.locations.length, 4);
  assert.deepEqual(result.locations.map(row => [row.boxes, row.units, row.totalUnits]), [[0, 7, 7], [0, 0, 0], [0, 3, 3], [0, 4, 4]]);
  assert.equal(result.locations[3].locationName, 'Ubicación no disponible');
  assert.equal(result.locations[3].status, 'missing');
  assert.equal(result.locations[3].usableForSimulation, false);
});

test('solo depósitos activos no locales son elegibles y estado legado ausente se considera activo', () => {
  const locationRows = [
    activeWarehouse,
    { _id: ids.local, name: 'Local', type: 'warehouse', status: 'active', isLocal: true },
    { _id: ids.external, name: 'Cliente', type: 'external', status: 'active' },
    { _id: ids.inactive, name: 'Cerrado', type: 'warehouse', status: 'inactive' },
    { _id: ids.origin, name: 'Proveedor', type: 'externalOrigin', status: 'active' },
    { _id: ids.legacy, name: 'Depósito anterior', type: 'warehouse' },
    { _id: ids.untyped, name: 'Sin tipo' }
  ];
  const item = { ...base, stock: Object.fromEntries(Object.values(ids).filter(id => id !== ids.item).map(id => [id, { boxes: 1, units: 0 }])) };
  const rows = serializeDistributionStock(item, locationRows).locations;
  const byId = new Map(rows.map(row => [row.locationId, row]));
  assert.deepEqual(rows.filter(row => row.usableForSimulation).map(row => row.locationId), [ids.warehouse, ids.legacy]);
  assert.equal(byId.get(ids.legacy).status, 'active');
  assert.equal(byId.get(ids.missing).status, 'missing');
  assert.equal(byId.get(ids.missing).type, null);
  assert.equal(byId.get(ids.inactive).status, 'inactive');
  assert.equal(byId.get(ids.local).isLocal, true);
  assert.equal(byId.get(ids.untyped).type, null);
  assert.equal(byId.get(ids.origin).type, 'externalOrigin');
});

test('distingue stock cero de conversión desconocida y rechaza unidades por caja inválidas', () => {
  for (const unitsPerBox of [undefined, null, 0, -1, 1.5, '48', Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    const result = serializeDistributionStock({ ...base, unitsPerBox, stock: { [ids.warehouse]: { boxes: 1, units: 4 }, [ids.local]: { boxes: 0, units: 5 }, [ids.legacy]: 0 } });
    assert.equal(result.unitsPerBox, null);
    assert.deepEqual(result.locations.map(row => [row.unitsInBoxes, row.totalUnits]), [[null, null], [0, 5], [0, 0]]);
  }
  const overflow = serializeDistributionStock({ ...base, unitsPerBox: Number.MAX_SAFE_INTEGER, stock: { [ids.warehouse]: { boxes: 2, units: 0 } } });
  assert.equal(overflow.locations[0].unitsInBoxes, null);
  assert.equal(overflow.locations[0].totalUnits, null);
  assert.deepEqual(serializeDistributionStock({ ...base, stock: null }).locations, []);
});

test('consulta solo ubicaciones con ObjectId válido y conserva entradas históricas no resolubles', async t => {
  const item = { ...base, stock: { [ids.warehouse]: { boxes: 1, units: 2 }, 'ubicación eliminada': { boxes: 2, units: 3 } } };
  t.mock.method(Item, 'findOne', filter => {
    assert.deepEqual(filter, { _id: ids.item, deletedAt: null });
    return chain(item);
  });
  t.mock.method(Location, 'find', filter => {
    assert.deepEqual(filter, { _id: { $in: [ids.warehouse] } });
    return chain([activeWarehouse]);
  });
  const result = await getDistributionStock(ids.item);
  assert.equal(result.locations.length, 2);
  assert.equal(result.locations[0].totalUnits, 50);
  assert.equal(result.locations[1].locationId, 'ubicación eliminada');
  assert.equal(result.locations[1].usableForSimulation, false);
});

test('ids inválidos responden 400 antes de consultar y artículos eliminados o inexistentes responden 404', async t => {
  const find = t.mock.method(Item, 'findOne', () => chain(null));
  for (const id of [null, '', 'invalid', { $ne: null }]) {
    await assert.rejects(getDistributionStock(id), error => error.statusCode === 400);
  }
  assert.equal(find.mock.callCount(), 0);
  await assert.rejects(getDistributionStock(ids.item), error => error.statusCode === 404);
  assert.equal(find.mock.callCount(), 1);
  assert.deepEqual(find.mock.calls[0].arguments[0], { _id: ids.item, deletedAt: null });
});

test('no consulta ubicaciones si solo hay claves históricas inválidas', async t => {
  t.mock.method(Item, 'findOne', () => chain({ ...base, stock: { antiguo: 9 } }));
  const findLocation = t.mock.method(Location, 'find', () => { throw new Error('No debe consultar'); });
  const result = await getDistributionStock(ids.item);
  assert.equal(findLocation.mock.callCount(), 0);
  assert.equal(result.locations[0].status, 'missing');
  assert.equal(result.locations[0].totalUnits, 9);
});

test('la ruta responde el stock leído y no exige permiso de modificación', async t => {
  t.mock.method(Item, 'findOne', () => chain({ ...base, stock: { [ids.warehouse]: 3 } }));
  t.mock.method(Location, 'find', () => chain([activeWarehouse]));
  const layer = router.stack.find(entry => entry.route?.path === '/items/:id/stock' && entry.route.methods.get);
  const request = { params: { id: ids.item }, user: { permissions: ['items.read'], canModifyQuantities: false } };
  let continued = false;
  layer.route.stack[0].handle(request, {}, () => { continued = true; });
  assert.equal(continued, true);
  const response = await new Promise((resolve, reject) => {
    layer.route.stack[1].handle(request, { json: resolve }, reject);
  });
  assert.equal(response.itemId, ids.item);
  assert.equal(response.locations[0].totalUnits, 3);
});
