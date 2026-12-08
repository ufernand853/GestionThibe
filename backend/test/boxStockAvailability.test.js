const test = require('node:test');
const assert = require('node:assert/strict');
const Item = require('../src/models/Item');
const Location = require('../src/models/Location');
const AuditLog = require('../src/models/AuditLog');
const MovementLog = require('../src/models/MovementLog');
const Counter = require('../src/models/Counter');
const {
  captureBoxStock,
  updateBoxStockSince
} = require('../src/services/boxStockAvailabilityService');
const { executeMovement } = require('../src/services/stockService');
const itemRouter = require('../src/routes/items');

const warehouseId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const otherWarehouseId = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const localId = 'cccccccccccccccccccccccc';
const externalId = 'dddddddddddddddddddddddd';
const originId = 'eeeeeeeeeeeeeeeeeeeeeeee';
const oldDate = new Date('2026-01-01T12:00:00Z');
const now = new Date('2026-12-08T12:00:00Z');
const locations = [
  { _id: warehouseId, id: warehouseId, name: 'Depósito', type: 'warehouse', isLocal: false },
  { _id: otherWarehouseId, id: otherWarehouseId, name: 'Otro depósito', type: 'warehouse' },
  { _id: localId, id: localId, name: 'Local', type: 'warehouse', isLocal: true },
  { _id: externalId, id: externalId, name: 'Destino', type: 'external' },
  { _id: originId, id: originId, name: 'Origen', type: 'externalOrigin' }
];

function mockLocations(t) {
  t.mock.method(Location, 'find', filter => ({
    select: () => ({
      lean: async () => filter.type === 'warehouse'
        ? locations.filter(location => location.type === 'warehouse' && location.isLocal !== true)
        : locations
    })
  }));
  t.mock.method(Location, 'findById', async id => locations.find(location => location.id === String(id)));
}

function itemWithStock(t, stock, boxStockSince = null) {
  const item = new Item({
    code: 'TEST', description: 'Artículo de prueba', stock, boxStockSince, createdAt: oldDate
  });
  t.mock.method(item, 'save', async () => item);
  t.mock.method(item, 'populate', async () => item);
  return item;
}

function mockItemRoute(t, item) {
  mockLocations(t);
  t.mock.method(Item, 'findOne', async () => item);
  t.mock.method(AuditLog, 'create', async data => data);
}

function invokeItemRoute(method, path, item, body) {
  const handler = itemRouter.stack.find(layer =>
    layer.route?.path === path && layer.route.methods[method]
  ).route.stack.at(-1).handle;
  return new Promise((resolve, reject) => {
    const response = { json: resolve, status: () => response };
    handler({ params: { id: item?.id }, body, user: { username: 'Prueba' } }, response, reject);
  });
}

test('cuenta desde la reposición tras agotarse y conserva la fecha al agregar cajas', async t => {
  mockLocations(t);
  const item = { stock: { [warehouseId]: { boxes: 4, units: 10 } }, boxStockSince: null };
  await updateBoxStockSince(item, captureBoxStock({ [warehouseId]: { boxes: 0, units: 10 } }), { now });
  assert.equal(item.boxStockSince, now);

  const before = captureBoxStock(item.stock);
  item.stock[warehouseId].boxes = 8;
  await updateBoxStockSince(item, before, { now: new Date('2026-12-09T12:00:00Z') });
  assert.equal(item.boxStockSince, now);
});

test('conserva desconocida la fecha de stock histórico que permanece positivo', async t => {
  mockLocations(t);
  const item = { stock: { [warehouseId]: { boxes: 3 } }, boxStockSince: null };
  await updateBoxStockSince(item, captureBoxStock({ [warehouseId]: { boxes: 2 } }), { now });
  assert.equal(item.boxStockSince, null);
});

test('limpia la fecha cuando quedan solo unidades o cajas fuera de depósitos no locales', async t => {
  mockLocations(t);
  const item = {
    stock: {
      [warehouseId]: { boxes: 0, units: 50 },
      [localId]: { boxes: 8 },
      [externalId]: { boxes: 9 },
      [originId]: { boxes: 10 }
    },
    boxStockSince: oldDate
  };
  await updateBoxStockSince(item, captureBoxStock({ [warehouseId]: { boxes: 1 } }), { now });
  assert.equal(item.boxStockSince, null);
});

test('captura cajas de un MongooseMap sin que las mutaciones alteren el saldo anterior', t => {
  const item = itemWithStock(t, { [warehouseId]: { boxes: 2, units: 5 } });
  const before = captureBoxStock(item.stock);
  item.stock.get(warehouseId).boxes = 0;
  assert.equal(before.get(warehouseId), 2);
  assert.equal(captureBoxStock(item.stock).get(warehouseId), 0);
});

test('un traslado interno de todas las cajas conserva el inicio de disponibilidad', async t => {
  mockLocations(t);
  const item = itemWithStock(t, { [warehouseId]: { boxes: 4, units: 0 } }, oldDate);
  t.mock.method(Item, 'findOne', async () => item);
  t.mock.method(MovementLog, 'create', async data => data);
  const request = {
    id: 'traslado', item: item.id, fromLocation: warehouseId, toLocation: otherWarehouseId,
    quantity: { boxes: 4, units: 0 }, save: async () => {}
  };
  await executeMovement(request, 'usuario');
  assert.equal(item.stock.has(warehouseId), false);
  assert.equal(item.stock.get(otherWarehouseId).boxes, 4);
  assert.equal(item.boxStockSince.getTime(), oldDate.getTime());
  assert.equal(request.status, 'executed');
});

test('ejecutar un ingreso después de agotarse fija la fecha y la salida total la limpia', async t => {
  mockLocations(t);
  const item = itemWithStock(t, {});
  t.mock.method(Item, 'findOne', async () => item);
  t.mock.method(MovementLog, 'create', async data => data);
  const lowerBound = Date.now();
  await executeMovement({
    id: 'ingreso', item: item.id, fromLocation: originId, toLocation: warehouseId,
    quantity: { boxes: 2, units: 0 }, save: async () => {}
  }, 'usuario');
  assert.ok(item.boxStockSince.getTime() >= lowerBound);
  assert.ok(item.boxStockSince.getTime() <= Date.now());
  await executeMovement({
    id: 'egreso', item: item.id, fromLocation: warehouseId, toLocation: externalId,
    quantity: { boxes: 2, units: 0 }, save: async () => {}
  }, 'usuario');
  assert.equal(item.boxStockSince, null);
});

test('la edición directa de stock registra y expone la nueva reposición', async t => {
  const item = itemWithStock(t, { [warehouseId]: { boxes: 0, units: 20 } });
  mockItemRoute(t, item);
  const lowerBound = Date.now();
  const result = await invokeItemRoute('put', '/:id', item, {
    stock: { [warehouseId]: { boxes: 3, units: 20 } }
  });
  assert.ok(item.boxStockSince.getTime() >= lowerBound);
  assert.equal(result.boxStockSince.getTime(), item.boxStockSince.getTime());
  assert.equal(result.stock[warehouseId].boxes, 3);
  assert.equal(item.save.mock.calls.length, 1);
});

test('editar descripción y confirmar un recuento sin stock conserva la fecha', async t => {
  const item = itemWithStock(t, { [warehouseId]: { boxes: 3 } }, oldDate);
  mockItemRoute(t, item);
  await invokeItemRoute('put', '/:id', item, { description: 'Nueva descripción' });
  assert.equal(item.boxStockSince.getTime(), oldDate.getTime());
  await invokeItemRoute('patch', '/:id/recount', item, {});
  assert.equal(item.boxStockSince.getTime(), oldDate.getTime());
});

test('recontar stock registra cero a positivo y limpia la fecha al agotarse', async t => {
  const item = itemWithStock(t, {});
  mockItemRoute(t, item);
  const lowerBound = Date.now();
  const replenished = await invokeItemRoute('patch', '/:id/recount', item, {
    stock: { [warehouseId]: { boxes: 3 } }
  });
  assert.ok(replenished.boxStockSince.getTime() >= lowerBound);
  const depleted = await invokeItemRoute('patch', '/:id/recount', item, {
    stock: { [warehouseId]: { boxes: 0, units: 5 }, [localId]: { boxes: 4 } }
  });
  assert.equal(depleted.boxStockSince, null);
});

test('el alta con cajas disponibles fija la fecha y la devuelve al cliente', async t => {
  mockLocations(t);
  t.mock.method(Item, 'findOne', async () => null);
  t.mock.method(Item, 'aggregate', async () => []);
  t.mock.method(Counter, 'findOneAndUpdate', async () => ({ value: 1 }));
  t.mock.method(AuditLog, 'create', async data => data);
  const created = t.mock.method(Item, 'create', async data => itemWithStock(t, data.stock, data.boxStockSince));
  const lowerBound = Date.now();
  const result = await invokeItemRoute('post', '/', null, {
    code: 'NUEVO', description: 'Artículo nuevo', stock: { [warehouseId]: { boxes: 2 } }
  });
  assert.ok(result.boxStockSince.getTime() >= lowerBound);
  assert.equal(created.mock.calls[0].arguments[0].boxStockSince.getTime(), result.boxStockSince.getTime());
});
