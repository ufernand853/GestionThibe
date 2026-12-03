const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  getCatalogStock, getExistingBoxStock, normalizeCatalogInput, suggestOpening, validateOpeningStock
} = require('../src/services/shopifyCatalogService');
const ShopifyCatalogModel = require('../src/models/ShopifyCatalogModel');
const Item = require('../src/models/Item');
const Location = require('../src/models/Location');
const AuditLog = require('../src/models/AuditLog');
const config = require('../src/config');
const router = require('../src/routes/shopifyCatalog');

const id = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const casa = 'cccccccccccccccccccccccc';
const arenal = 'dddddddddddddddddddddddd';
const justicia = 'eeeeeeeeeeeeeeeeeeeeeeee';
const unknown = 'ffffffffffffffffffffffff';
const locations = new Map([
  [casa, { _id: casa, name: 'Casa Azul', type: 'warehouse', status: 'active', isLocal: true }],
  [arenal, { _id: arenal, name: 'Arenal', type: 'warehouse', status: 'active', isLocal: true }],
  [justicia, { _id: justicia, name: 'Justicia', type: 'warehouse', status: 'active', isLocal: false }]
]);
const article = () => ({
  _id: id, code: 'ART-123', sku: '000123', description: 'Producto surtido',
  attributes: { color: 'Blanco/Negro', size: 'M' }, unitsPerBox: 72,
  stock: { [casa]: 579, [arenal]: { boxes: 0, units: 2088 }, [justicia]: { boxes: 4, units: 0 } }
});

function modelWith(item, boxes, simple = false) {
  const variants = simple ? [{ itemId: id, color: '', size: '' }] : suggestOpening(item);
  return normalizeCatalogInput({
    code: item.sku, title: item.description, principalItemId: id, variants, galleries: [],
    boxes: boxes.map((box, index) => ({
      label: `Origen ${index + 1}`,
      ...(box.location ? { sourceKey: `${id}:${box.location}`, sourceBoxes: box.sourceBoxes ?? 0, sourceUnits: box.sourceUnits ?? 0 } : {}),
      quantities: [{ itemId: variants[0].itemId, units: box.units }]
    }))
  });
}

test('SKU 000123 admite 400 de Casa Azul con 579 sueltas y valida cada ubicación por separado', () => {
  const item = article();
  const items = new Map([[id, item]]);
  const before = JSON.stringify(item);
  assert.doesNotThrow(() => validateOpeningStock(modelWith(item, [{ location: casa, units: 400, sourceUnits: 579 }]), items, locations));
  assert.throws(() => validateOpeningStock(modelWith(item, [{ location: justicia, units: 400, sourceBoxes: 4 }]), items, locations), /hay 288 unidades disponibles en Justicia/);
  assert.throws(() => validateOpeningStock(modelWith(item, [{ location: casa, units: 580, sourceUnits: 999999 }]), items, locations), /hay 579 unidades disponibles en Casa Azul/);
  assert.equal(JSON.stringify(item), before);
});

test('las unidades de locales permanecen 579 con capacidad 72 o sin capacidad y no se multiplican', () => {
  for (const unitsPerBox of [72, null]) {
    const item = { ...article(), unitsPerBox };
    const rows = getCatalogStock(item, locations);
    const local = rows.find(row => row.locationId === casa);
    assert.equal(local.availableUnits, 579);
    assert.equal(local.boxes, 0);
    assert.equal(local.units, 579);
    assert.equal(local.boxesConvertible, true);
    assert.equal(local.isLocal, true);
    assert.doesNotThrow(() => validateOpeningStock(modelWith(item, [{ location: casa, units: 579, sourceUnits: 579 }]), new Map([[id, item]]), locations));
    const warehouse = rows.find(row => row.locationId === justicia);
    assert.equal(warehouse.availableUnits, unitsPerBox === null ? 0 : 288);
    assert.equal(warehouse.boxesConvertible, unitsPerBox !== null);
  }
});

test('cajas convertibles y sueltas se suman una sola vez; sin capacidad solo se ofrecen las sueltas', () => {
  const item = { ...article(), stock: new Map([[justicia, { boxes: 4, units: 7 }]]) };
  assert.deepEqual(getCatalogStock(item, locations), [{
    locationId: justicia, locationName: 'Justicia', type: 'warehouse', status: 'active', isLocal: false,
    boxes: 4, units: 7, unitsPerBox: 72, availableUnits: 295, boxesConvertible: true
  }]);
  const unknownCapacity = getCatalogStock({ ...item, unitsPerBox: null }, locations)[0];
  assert.equal(unknownCapacity.availableUnits, 7);
  assert.equal(unknownCapacity.boxesConvertible, false);
  assert.deepEqual(getExistingBoxStock(item, locations), [{ locationId: justicia, locationName: 'Justicia', boxes: 4, unitsPerBox: 72 }]);
});

test('el presupuesto total por artículo incluye orígenes y conteos sin origen sin sumar metadata snapshot', () => {
  const item = { ...article(), stock: { [casa]: 579, [justicia]: { boxes: 4, units: 0 } } };
  const boxes = [
    { location: casa, units: 500, sourceUnits: 579 },
    { location: justicia, units: 200, sourceBoxes: 4, sourceUnits: 0 },
    { units: 167 }
  ];
  const items = new Map([[id, item]]);
  assert.doesNotThrow(() => validateOpeningStock(modelWith(item, boxes), items, locations));
  boxes[2].units = 168;
  assert.throws(() => validateOpeningStock(modelWith(item, boxes), items, locations), /suma 868 unidades y hay 867 unidades disponibles/);
});

test('conteos legados de variantes generadas y SKU simples también respetan el stock total de unidades', () => {
  const item = { ...article(), unitsPerBox: null, stock: { [casa]: 579 } };
  const items = new Map([[id, item]]);
  for (const simple of [false, true]) {
    assert.doesNotThrow(() => validateOpeningStock(modelWith(item, [{ units: 579 }], simple), items, locations));
    assert.throws(() => validateOpeningStock(modelWith(item, [{ units: 580 }], simple), items, locations), /hay 579 unidades disponibles/);
    assert.throws(() => validateOpeningStock(modelWith(item, [{ location: casa, units: 400, sourceUnits: 579 }, { units: 180 }], simple), items, locations), /suma 580 unidades/);
  }
});

test('excluye externas, inactivas, ubicaciones desconocidas y mapas que solo contienen nombres', () => {
  const item = article();
  const inactive = new Map(locations);
  inactive.set(casa, { ...locations.get(casa), status: 'inactive' });
  inactive.set(arenal, { ...locations.get(arenal), type: 'external' });
  inactive.delete(justicia);
  item.stock[unknown] = 10000;
  assert.deepEqual(getCatalogStock(item, inactive), []);
  assert.deepEqual(getCatalogStock(item), []);
  assert.deepEqual(getCatalogStock(item, new Map([[casa, 'Casa Azul']])), []);
  const items = new Map([[id, item]]);
  assert.throws(() => validateOpeningStock(modelWith(item, [{ location: casa, units: 1, sourceUnits: 999999 }]), items, inactive), /hay 0 unidades disponibles en Casa Azul/);
  assert.doesNotThrow(() => validateOpeningStock(modelWith(item, [{ location: casa, units: 0, sourceUnits: 579 }]), items, inactive));
});

test('un origen desaparecido o que redujo su saldo no puede autorizarse con las cantidades del snapshot', () => {
  const item = { ...article(), stock: { [casa]: 20 } };
  const items = new Map([[id, item]]);
  assert.throws(() => validateOpeningStock(modelWith(item, [{ location: justicia, units: 1, sourceBoxes: 4, sourceUnits: 5000 }]), items, locations), /hay 0 unidades disponibles en Justicia/);
  assert.throws(() => validateOpeningStock(modelWith(item, [{ location: casa, units: 21, sourceBoxes: 100, sourceUnits: 579 }]), items, locations), /hay 20 unidades disponibles en Casa Azul/);
});

test('normaliza orígenes solo con unidades y conserva sourceUnits en la persistencia sin alterar variantes', () => {
  const item = article();
  const model = modelWith(item, [{ location: casa, units: 400, sourceUnits: 579 }]);
  assert.equal(model.boxes[0].sourceBoxes, 0);
  assert.equal(model.boxes[0].sourceUnits, 579);
  const persisted = new ShopifyCatalogModel(model).toObject();
  assert.equal(persisted.boxes[0].sourceUnits, 579);
  assert.equal(persisted.boxes[0].sourceBoxes, 0);
  assert.equal(String(persisted.variants[0].sourceItemId), id);
  assert.equal(persisted.boxes[0].quantities[0].units, 400);
  const legacy = modelWith(item, [{ location: justicia, units: 288, sourceBoxes: 4 }]);
  delete legacy.boxes[0].sourceUnits;
  assert.equal(normalizeCatalogInput(legacy).boxes[0].sourceUnits, undefined);
  const invalid = { ...model, boxes: [{ ...model.boxes[0], sourceUnits: 1.5 }] };
  assert.throws(() => normalizeCatalogInput(invalid), /unidades de cada SKU/);
  delete invalid.boxes[0].sourceUnits;
  assert.throws(() => normalizeCatalogInput(invalid), /cajas importadas/);
});

test('cada SKU físico y ubicación puede importarse una sola vez aunque se cambie la etiqueta', () => {
  const item = article();
  const model = modelWith(item, [{ location: casa, units: 200, sourceUnits: 579 }]);
  model.boxes.push({ ...model.boxes[0], label: 'Mismo origen con otro nombre' });
  assert.throws(() => normalizeCatalogInput(model), /cajas importadas/);
  assert.throws(() => validateOpeningStock(model, new Map([[id, item]]), locations), /una sola vez/);
});

test('la API de búsqueda serializa los orígenes de unidades y cajas con metadata de ubicación', async t => {
  const item = article();
  t.mock.method(Item, 'find', () => ({ select: () => ({ sort: () => ({ limit: () => ({ lean: async () => [item] }) }) }) }));
  t.mock.method(Location, 'find', () => ({ select: fields => {
    assert.match(fields, /type/);
    assert.match(fields, /status/);
    assert.match(fields, /isLocal/);
    return { lean: async () => [...locations.values()] };
  } }));
  const handler = router.stack.find(layer => layer.route?.path === '/items' && layer.route.methods.get).route.stack.at(-1).handle;
  const response = await new Promise((resolve, reject) => handler({ query: { search: '000123' } }, { json: resolve }, reject));
  assert.deepEqual(response[0].stockSources.map(row => [row.locationName, row.availableUnits]), [['Casa Azul', 579], ['Arenal', 2088], ['Justicia', 288]]);
  assert.deepEqual(response[0].boxStock, [{ locationId: justicia, locationName: 'Justicia', boxes: 4, unitsPerBox: 72 }]);
});

test('guardar permite las 400 unidades de Casa Azul y rechaza el exceso por origen antes de persistir', async t => {
  const item = article();
  t.mock.method(Item, 'find', () => ({ select: () => ({ lean: async () => [item] }) }));
  t.mock.method(Location, 'find', () => ({ select: () => ({ lean: async () => [...locations.values()] }) }));
  t.mock.method(ShopifyCatalogModel, 'exists', async () => false);
  const create = t.mock.method(ShopifyCatalogModel, 'create', async input => ({
    toObject: () => ({ ...input, _id: '111111111111111111111111', revision: 0 })
  }));
  t.mock.method(AuditLog, 'create', async () => ({}));
  const handler = router.stack.find(layer => layer.route?.path === '/models' && layer.route.methods.post).route.stack.at(-1).handle;
  const save = body => new Promise((resolve, reject) => {
    const response = { status: () => response, json: resolve };
    handler({ params: {}, body, user: { username: 'test-user' } }, response, reject);
  });
  const saved = await save(modelWith(item, [{ location: casa, units: 400, sourceUnits: 579 }]));
  assert.equal(saved.boxes[0].quantities[0].units, 400);
  assert.equal(saved.boxes[0].sourceUnits, 579);
  assert.equal(saved.principal.stockSources.find(row => row.locationId === casa).availableUnits, 579);
  assert.equal(create.mock.callCount(), 1);
  await assert.rejects(save(modelWith(item, [{ location: justicia, units: 400, sourceBoxes: 999, sourceUnits: 999999 }])), /hay 288 unidades disponibles en Justicia/);
  await assert.rejects(save(modelWith(item, [{ location: casa, units: 580, sourceUnits: 999999 }])), /hay 579 unidades disponibles en Casa Azul/);
  assert.equal(create.mock.callCount(), 1);
});

test('enviar revalida el origen con stock actual antes de cualquier llamada a Shopify', async t => {
  const previousSettings = { ...config.shopify };
  Object.assign(config.shopify, { shopDomain: 'test.myshopify.com', adminAccessToken: 'fake-test-token', dryRun: false });
  t.after(() => Object.assign(config.shopify, previousSettings));
  const item = article();
  const model = { ...modelWith(item, [{ location: justicia, units: 400, sourceBoxes: 999, sourceUnits: 999999 }]), _id: '111111111111111111111111', revision: 0 };
  t.mock.method(Item, 'find', () => ({ select: () => ({ lean: async () => [item] }) }));
  t.mock.method(Location, 'find', () => ({ select: () => ({ lean: async () => [...locations.values()] }) }));
  t.mock.method(ShopifyCatalogModel, 'findById', () => ({ lean: async () => model }));
  t.mock.method(ShopifyCatalogModel, 'findByIdAndUpdate', async () => ({}));
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('No se debe invocar Shopify.'); });
  const handler = router.stack.find(layer => layer.route?.path === '/models/:id/sync-draft').route.stack.at(-1).handle;
  await assert.rejects(new Promise((resolve, reject) => {
    handler({ params: { id: String(model._id) }, body: { revision: 0 }, user: { username: 'test-user' } }, { json: resolve }, reject);
  }), /hay 288 unidades disponibles en Justicia/);
  assert.equal(fetch.mock.callCount(), 0);
});
