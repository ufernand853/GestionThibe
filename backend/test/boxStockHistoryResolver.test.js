const test = require('node:test');
const assert = require('node:assert/strict');
const Item = require('../src/models/Item');
const Location = require('../src/models/Location');
const MovementRequest = require('../src/models/MovementRequest');
const AuditLog = require('../src/models/AuditLog');
const { resolveBoxStockHistory } = require('../src/services/boxStockHistoryResolverService');
const router = require('../src/routes/items');

const warehouseId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const supplierId = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const localId = 'cccccccccccccccccccccccc';
const firstId = '111111111111111111111111';
const secondId = '222222222222222222222222';
const now = new Date('2026-12-08T15:00:00Z');
const createdAt = new Date('2026-02-26T12:00:00Z');
const replenishedAt = '2026-12-07T12:00:00Z';
const locations = [
  { _id: warehouseId, name: 'Depósito', type: 'warehouse', isLocal: false },
  { _id: supplierId, name: 'Proveedor', type: 'externalOrigin' },
  { _id: localId, name: 'Local', type: 'warehouse', isLocal: true }
];
const stock = boxes => ({ [warehouseId]: { boxes, units: 0 } });
const friendlyStock = boxes => boxes ? [{ ubicacion: 'Depósito', boxes, units: 0 }] : [];
const item = (id = firstId, code = 'ST0402', boxes = 5, changes = {}) => ({
  _id: id, id, code, sku: code, description: `Artículo ${code}`, createdAt,
  stock: stock(boxes), boxStockSince: null, ...changes
});
const movement = (id, at, boxes, changes = {}) => ({
  item: id, status: 'executed', fromLocation: supplierId, toLocation: warehouseId,
  quantity: { boxes, units: 0 }, executedAt: at, ...changes
});
const openingAudit = (code, boxes = 0, timestamp = createdAt) => ({
  timestamp, request: `Alta de artículo: ${code}`,
  details: { item: { code, stock: friendlyStock(boxes) } }
});

function mockHistory(t, { locationRows = locations, movements = [], audits = [] } = {}) {
  const query = rows => ({ select: () => ({ lean: async () => rows }) });
  return {
    locations: t.mock.method(Location, 'find', () => query(locationRows)),
    movements: t.mock.method(MovementRequest, 'find', () => query(movements)),
    audits: t.mock.method(AuditLog, 'find', () => query(audits))
  };
}

function forbidWrites(t) {
  for (const model of [Item, MovementRequest, AuditLog]) {
    for (const method of ['create', 'updateOne', 'updateMany', 'bulkWrite']) {
      t.mock.method(model, method, () => assert.fail(`La consulta no debe ejecutar ${model.modelName}.${method}`));
    }
  }
  t.mock.method(Item.prototype, 'save', () => assert.fail('La consulta no debe guardar artículos'));
}

function mockItemsPage(t, items) {
  t.mock.method(Item, 'exists', async () => false);
  t.mock.method(Item, 'countDocuments', async () => 50);
  t.mock.method(Item, 'find', () => {
    const query = {
      populate: () => query, sort: () => query, skip: () => query, limit: async () => items
    };
    return query;
  });
}

function getItems(query) {
  const handler = router.stack.find(layer => layer.route?.path === '/' && layer.route.methods.get)
    .route.stack.at(-1).handle;
  return new Promise((resolve, reject) => handler({ query }, { json: resolve }, reject));
}

test('ST0402 y ST0403 recuperan en lote su reposición manual sin contar meses agotados', async t => {
  const st0402 = new Item(item());
  const st0403 = item(secondId, 'ST0403', 4);
  const beforeDocument = st0402.toObject();
  const beforePaths = st0402.modifiedPaths();
  const calls = mockHistory(t, { audits: [
    {
      timestamp: replenishedAt,
      details: { item: { code: 'ST0402' }, changes: { stock: { before: [], after: friendlyStock(5) } } }
    },
    {
      timestamp: replenishedAt,
      details: { itemId: secondId, before: { stock: [] }, after: { stock: friendlyStock(4) } }
    }
  ] });
  forbidWrites(t);
  const result = await resolveBoxStockHistory([st0402, st0403], { now });
  for (const id of [firstId, secondId]) {
    assert.equal(result.get(id).boxStockSinceStatus, 'reconstructed');
    assert.equal(result.get(id).boxStockSince.toISOString(), '2026-12-07T12:00:00.000Z');
  }
  assert.equal(calls.locations.mock.calls.length, 1);
  assert.equal(calls.movements.mock.calls.length, 1);
  assert.equal(calls.audits.mock.calls.length, 1);
  assert.deepEqual(st0402.toObject(), beforeDocument);
  assert.deepEqual(st0402.modifiedPaths(), beforePaths);
  assert.equal(st0403.boxStockSince, null);
});

test('los ingresos recuperan el inicio y agregar cajas con saldo positivo no reinicia la fecha', async t => {
  mockHistory(t, { movements: [
    movement(firstId, replenishedAt, 2),
    movement(firstId, '2026-11-01T12:00:00Z', 3),
    movement(firstId, '2026-12-08T12:00:00Z', 99, { status: 'pending' }),
    movement(secondId, replenishedAt, 99)
  ], audits: [openingAudit('ST0402')] });
  const result = await resolveBoxStockHistory([item()], { now });
  assert.equal(result.get(firstId).boxStockSinceStatus, 'reconstructed');
  assert.equal(result.get(firstId).boxStockSince.toISOString(), '2026-11-01T12:00:00.000Z');
});

test('una fecha persistida válida tiene prioridad y no consulta movimientos ni auditorías', async t => {
  const persisted = new Date('2026-12-01T12:00:00Z');
  const calls = mockHistory(t);
  // El alta fija boxStockSince justo antes de que Mongoose asigne createdAt.
  const article = item(firstId, 'NUEVO', 5, {
    boxStockSince: persisted, createdAt: new Date(persisted.getTime() + 5)
  });
  const result = await resolveBoxStockHistory([article], { now });
  assert.equal(result.get(firstId).boxStockSinceStatus, 'tracked');
  assert.equal(result.get(firstId).boxStockSince.getTime(), persisted.getTime());
  assert.equal(calls.movements.mock.calls.length, 0);
  assert.equal(calls.audits.mock.calls.length, 0);
});

test('fechas persistidas inválidas o futuras se reconstruyen desde evidencia válida', async t => {
  mockHistory(t, { movements: [
    movement(firstId, replenishedAt, 5), movement(secondId, replenishedAt, 4)
  ], audits: [openingAudit('ST0402'), openingAudit('ST0403')] });
  const result = await resolveBoxStockHistory([
    item(firstId, 'ST0402', 5, { boxStockSince: 'inválida' }),
    item(secondId, 'ST0403', 4, { boxStockSince: '2999-01-01T12:00:00Z' })
  ], { now });
  assert.equal(result.get(firstId).boxStockSinceStatus, 'reconstructed');
  assert.equal(result.get(secondId).boxStockSinceStatus, 'reconstructed');
});

test('stock solo en unidades o locales queda agotado y una ubicación desconocida no inventa fechas', async t => {
  const calls = mockHistory(t);
  const result = await resolveBoxStockHistory([
    item(firstId, 'UNIDADES', 0, { stock: { [warehouseId]: { units: 50 }, [localId]: { boxes: 5 } } }),
    item(secondId, 'DESCONOCIDO', 0, { stock: { missing: { boxes: 5 } } })
  ], { now });
  assert.deepEqual(result.get(firstId), { boxStockSince: null, boxStockSinceStatus: 'outOfStock' });
  assert.deepEqual(result.get(secondId), { boxStockSince: null, boxStockSinceStatus: 'unknown' });
  assert.equal(calls.movements.mock.calls.length, 0);
  assert.equal(calls.audits.mock.calls.length, 0);
});

test('un nombre de depósito ambiguo y el historial ausente permanecen desconocidos', async t => {
  mockHistory(t, {
    locationRows: [...locations, { _id: 'duplicado', name: 'Depósito', type: 'warehouse' }],
    audits: [{
      timestamp: replenishedAt,
      details: { item: { code: 'ST0402' }, changes: { stock: { before: [], after: friendlyStock(5) } } }
    }]
  });
  const result = await resolveBoxStockHistory([item(), item(secondId, 'ST0403', 4)], { now });
  assert.deepEqual(result.get(firstId), { boxStockSince: null, boxStockSinceStatus: 'unknown' });
  assert.deepEqual(result.get(secondId), { boxStockSince: null, boxStockSinceStatus: 'unknown' });
});

test('un ingreso igual al saldo no prueba reposición si el alta y los retiros dejan stock previo', async t => {
  const initialAt = new Date('2026-01-01T12:00:00Z');
  mockHistory(t, {
    movements: [
      movement(firstId, replenishedAt, 5),
      movement(firstId, '2026-02-01T12:00:00Z', 95, { fromLocation: warehouseId, toLocation: localId })
    ],
    audits: [openingAudit('ST0402', 100, initialAt)]
  });
  const result = await resolveBoxStockHistory([item(firstId, 'ST0402', 5, { createdAt: initialAt })], { now });
  assert.deepEqual(result.get(firstId), { boxStockSince: null, boxStockSinceStatus: 'unknown' });
});

test('un ingreso después de retirar todas las cajas sí recupera una reposición comprobada', async t => {
  const initialAt = new Date('2026-01-01T12:00:00Z');
  mockHistory(t, {
    movements: [
      movement(firstId, replenishedAt, 5),
      movement(firstId, '2026-02-01T12:00:00Z', 100, { fromLocation: warehouseId, toLocation: localId })
    ],
    audits: [openingAudit('ST0402', 100, initialAt)]
  });
  const result = await resolveBoxStockHistory([item(firstId, 'ST0402', 5, { createdAt: initialAt })], { now });
  assert.equal(result.get(firstId).boxStockSinceStatus, 'reconstructed');
  assert.equal(result.get(firstId).boxStockSince.toISOString(), '2026-12-07T12:00:00.000Z');
});

test('un ingreso igual al saldo actual sin ancla auditada mantiene la fecha desconocida', async t => {
  mockHistory(t, { movements: [movement(firstId, replenishedAt, 5)] });
  const result = await resolveBoxStockHistory([item()], { now });
  assert.deepEqual(result.get(firstId), { boxStockSince: null, boxStockSinceStatus: 'unknown' });
});

test('GET con includeBoxStockSince=true resuelve solo la página devuelta y no escribe datos', async t => {
  const article = new Item(item());
  const original = article.toObject();
  mockItemsPage(t, [article]);
  const calls = mockHistory(t, {
    movements: [movement(firstId, replenishedAt, 5)], audits: [openingAudit('ST0402')]
  });
  forbidWrites(t);
  const response = await getItems({ page: '2', pageSize: '1', includeBoxStockSince: 'true' });
  assert.equal(response.total, 50);
  assert.equal(response.page, 2);
  assert.equal(response.items.length, 1);
  assert.equal(response.items[0].boxStockSinceStatus, 'reconstructed');
  assert.equal(response.items[0].boxStockSince.toISOString(), '2026-12-07T12:00:00.000Z');
  assert.deepEqual(calls.movements.mock.calls[0].arguments[0].item.$in.map(String), [firstId]);
  assert.deepEqual(calls.audits.mock.calls[0].arguments[0].$or[2]['details.item.code'].$in, ['ST0402']);
  assert.deepEqual(article.toObject(), original);
});

test('GET sin el flag mantiene la respuesta habitual sin consultas históricas extras', async t => {
  const article = item();
  mockItemsPage(t, [article]);
  const calls = mockHistory(t);
  forbidWrites(t);
  for (const query of [{}, { includeBoxStockSince: 'false' }]) {
    const response = await getItems(query);
    assert.equal(response.items[0].boxStockSince, null);
    assert.equal(Object.hasOwn(response.items[0], 'boxStockSinceStatus'), false);
  }
  assert.equal(calls.locations.mock.calls.length, 0);
  assert.equal(calls.movements.mock.calls.length, 0);
  assert.equal(calls.audits.mock.calls.length, 0);
});

test('una página vacía no genera consultas auxiliares', async t => {
  mockItemsPage(t, []);
  const calls = mockHistory(t);
  const response = await getItems({ includeBoxStockSince: 'true' });
  assert.deepEqual(response.items, []);
  assert.equal(calls.locations.mock.calls.length, 0);
  assert.equal(calls.movements.mock.calls.length, 0);
  assert.equal(calls.audits.mock.calls.length, 0);
});

test('GET reconstruye noviembre para ST0402 y ST0403 desde snapshots metadata vacíos sin escribir', async t => {
  const articles = [
    new Item(item(firstId, 'ST0402', 5, { createdAt: '2026-01-08T12:00:00Z' })),
    new Item(item(secondId, 'ST0403', 5, { createdAt: '2026-01-08T12:00:00Z' }))
  ];
  const originals = articles.map(article => article.toObject());
  mockItemsPage(t, articles);
  const calls = mockHistory(t, {
    movements: articles.flatMap(article => [
      movement(article.id, '2026-01-09T12:00:00Z', 6),
      movement(article.id, '2026-02-26T12:00:00Z', 6, { fromLocation: warehouseId, toLocation: localId }),
      movement(article.id, '2026-11-11T12:00:00Z', 5)
    ]),
    audits: articles.flatMap(article => ['2026-05-18T12:00:00Z', '2026-08-17T12:00:00Z'].map(timestamp => ({
      timestamp, request: `Actualización de artículo: ${article.code}`,
      details: {
        item: { code: article.code, stock: [] },
        changes: { description: { before: 'Anterior', after: 'Actualizada' } }
      }
    })))
  });
  forbidWrites(t);
  const response = await getItems({ includeBoxStockSince: 'true' });
  assert.deepEqual(response.items.map(article => article.code), ['ST0402', 'ST0403']);
  for (const article of response.items) {
    assert.equal(article.boxStockSinceStatus, 'reconstructed');
    assert.equal(article.boxStockSince.toISOString(), '2026-11-11T12:00:00.000Z');
  }
  assert.equal(calls.movements.mock.calls.length, 1);
  assert.equal(calls.audits.mock.calls.length, 1);
  assert.deepEqual(articles.map(article => article.toObject()), originals);
});
