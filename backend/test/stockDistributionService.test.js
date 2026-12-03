const test = require('node:test');
const assert = require('node:assert/strict');
const StockDistributionRule = require('../src/models/StockDistributionRule');
const Group = require('../src/models/Group');
const Item = require('../src/models/Item');
const {
  normalizeDistributionConfig,
  previewDistribution,
  resolveDistribution,
  getDistributionForTarget,
  saveDistributionConfig
} = require('../src/services/stockDistributionService');

const ids = { item: '000000000000000000000001', group: '000000000000000000000002', parent: '000000000000000000000003' };
const simple = { mode: 'simple', unitsPerBox: 6, safetyStock: 0, lowStockThreshold: 2, scale: [] };
const colors = ['Negro', 'Gris', 'Azul', 'Celeste'];
const sizes = ['30', '32', '34', '36', '38', '40'];
const scale = {
  mode: 'scale', unitsPerBox: 48, safetyStock: 1, lowStockThreshold: 2,
  scale: colors.flatMap(color => sizes.map((size, index) => ({ color, size, units: [2, 2, 3, 2, 2, 1][index] })))
};

test('simple: 40 cajas de 6 y 4 sueltas producen 244 unidades, con margen aplicado una sola vez', () => {
  const raw = previewDistribution({ config: simple, closedBoxes: 40, looseUnits: [{ color: '', size: '', units: 4 }] });
  assert.equal(raw.totalUnits, 244);
  assert.equal(raw.totalAvailable, 244);
  assert.deepEqual(raw.variants[0], {
    color: '', size: '', closedUnits: 240, looseUnits: 4, totalUnits: 244, available: 244, lowStock: false, counted: true
  });
  assert.equal(previewDistribution({ config: { ...simple, safetyStock: 1 }, closedBoxes: 40, looseUnits: [{ units: 4 }] }).totalAvailable, 243);
});

test('FY01: diez cajas reparten 480 unidades usando la escala completa de 48', () => {
  const result = previewDistribution({ config: scale, closedBoxes: 10, looseUnits: [{ color: ' negro ', size: '34', units: 2 }] });
  assert.equal(result.variants.length, 24);
  assert.equal(result.totalUnits, 482);
  assert.equal(result.totalAvailable, 458);
  assert.equal(result.variants.find(row => row.color === 'Negro' && row.size === '30').totalUnits, 20);
  assert.equal(result.variants.find(row => row.color === 'Negro' && row.size === '34').totalUnits, 32);
  assert.equal(result.variants.find(row => row.color === 'Negro' && row.size === '40').totalUnits, 10);
  assert.equal(result.variants.find(row => row.color === 'Celeste' && row.size === '34').totalUnits, 30);
});

test('manual: las cajas sin contar y las variantes no contadas no generan disponibilidad', () => {
  const result = previewDistribution({
    config: { ...simple, mode: 'manual', safetyStock: 1 }, closedBoxes: 7,
    looseUnits: [
      { color: 'Negro', size: 'M', units: 500, counted: false },
      { color: 'Azul', size: 'M', units: 3, counted: true }
    ]
  });
  assert.equal(result.uncountedBoxes, 7);
  assert.equal(result.totalUnits, 3);
  assert.equal(result.totalAvailable, 2);
  assert.equal(result.variants[0].available, 0);
  assert.equal(result.variants[0].counted, false);
  assert.equal(result.variants[1].lowStock, true);
  assert.ok(result.variants.every(row => row.closedUnits === 0));
});

test('el margen nunca produce cantidades negativas', () => {
  assert.equal(previewDistribution({ config: { ...simple, safetyStock: 100 }, closedBoxes: 1 }).totalAvailable, 0);
});

test('rechaza escala incompleta, fracciones, totales distintos y combinaciones duplicadas por mayúsculas o Unicode', () => {
  assert.throws(() => normalizeDistributionConfig({ ...scale, unitsPerBox: 47 }), /suma 48/);
  assert.throws(() => normalizeDistributionConfig({ ...scale, scale: [{ color: 'Negro', size: 'M', units: 0.5 }] }), /entero/);
  assert.throws(() => normalizeDistributionConfig({ ...scale, scale: [{ color: ' Azul ', size: 'M', units: 24 }, { color: 'azul', size: 'm', units: 24 }] }), /repetida/);
  assert.throws(() => normalizeDistributionConfig({ ...scale, scale: [{ color: 'Cafe\u0301', size: 'M', units: 24 }, { color: 'CAFÉ', size: 'M', units: 24 }] }), /repetida/);
  assert.throws(() => normalizeDistributionConfig({ ...scale, scale: [{ color: '', size: 'M', units: 24 }, { color: 'Negro', size: 'L', units: 24 }] }), /color en todas/);
  assert.throws(() => normalizeDistributionConfig({ ...scale, scale: [{ color: '', size: '', units: 48 }] }), /color o talle/);
  assert.throws(() => normalizeDistributionConfig({ ...simple, scale: scale.scale }), /únicamente/);
  assert.throws(() => normalizeDistributionConfig({ ...simple, safetyStock: '1' }), /entero/);
  assert.throws(() => normalizeDistributionConfig({ ...simple, unitsPerBox: 0 }), /entero/);
});

test('admite una sola dimensión y normaliza las etiquetas sin imponer una matriz rectangular', () => {
  const config = normalizeDistributionConfig({
    ...scale, unitsPerBox: 3,
    scale: [{ color: '', size: ' M ', units: 2 }, { color: '', size: 'L', units: 1 }]
  });
  assert.equal(config.scale[0].size, 'M');
  assert.equal(previewDistribution({ config, closedBoxes: 2 }).totalUnits, 6);
});

test('la simulación rechaza filas desconocidas, duplicadas, entradas no enteras y resultados demasiado grandes', () => {
  assert.throws(() => previewDistribution({ config: scale, closedBoxes: 1, looseUnits: [{ color: 'Rojo', size: 'M', units: 1 }] }), /no pertenecen/);
  assert.throws(() => previewDistribution({ config: simple, closedBoxes: -1 }), /entero/);
  assert.throws(() => previewDistribution({ config: simple, closedBoxes: 1.2 }), /entero/);
  assert.throws(() => previewDistribution({ config: simple, closedBoxes: 1, looseUnits: [{ units: 1 }, { units: 2 }] }), /repetida/);
  assert.throws(() => previewDistribution({ config: simple, closedBoxes: 1, looseUnits: [{ units: 1, counted: 'false' }] }), /contadas/);
  assert.throws(() => previewDistribution({ config: { ...simple, unitsPerBox: 1000000 }, closedBoxes: 1000000 }), /Stock calculado/);
});

const parent = { _id: ids.parent, name: 'Ropa', parent: null };
const group = { _id: ids.group, name: 'Jeans', parent: ids.parent };
const item = { _id: ids.item, code: 'FY01', description: 'Jean recto hombre', group: ids.group };
const rule = (scope, targetId, config, revision = 1) => ({ scope, targetId, config, revision, history: [{ revision, config }] });

test('herencia: artículo > grupo más cercano > grupo padre; restaurar no pierde historial', () => {
  const base = { scope: 'items', target: item, groups: [group, parent] };
  const parentRule = rule('groups', ids.parent, simple);
  const groupRule = rule('groups', ids.group, scale, 2);
  const itemRule = rule('items', ids.item, { ...simple, mode: 'manual' }, 3);
  assert.equal(resolveDistribution({ ...base, rules: [parentRule] }).effective.source.id, ids.parent);
  assert.equal(resolveDistribution({ ...base, rules: [parentRule, groupRule] }).effective.source.id, ids.group);
  const own = resolveDistribution({ ...base, rules: [parentRule, groupRule, itemRule] });
  assert.equal(own.effective.source.id, ids.item);
  assert.equal(own.inherited.source.id, ids.group);
  assert.equal(own.revision, 3);
  const reset = resolveDistribution({ ...base, rules: [parentRule, groupRule, { ...itemRule, config: null }] });
  assert.equal(reset.effective.source.id, ids.group);
  assert.equal(reset.ownConfig, null);
  assert.equal(reset.history.length, 1);
  assert.equal(resolveDistribution({ scope: 'groups', target: group, groups: [parent], rules: [parentRule] }).effective.source.id, ids.parent);
  assert.equal(resolveDistribution({ ...base, rules: [] }).effective, null);
});

test('detecta ciclos incluso cuando hay una regla propia que podría ocultar el error', () => {
  const cyclingParent = { ...parent, parent: ids.group };
  assert.throws(() => resolveDistribution({
    scope: 'items', target: item, groups: [group, cyclingParent], rules: [rule('items', ids.item, simple)]
  }), /ciclo/);
});

test('carga el grupo padre para resolver la configuración efectiva del artículo', async t => {
  const chain = value => ({ select: () => ({ lean: async () => value }) });
  t.mock.method(Item, 'findOne', criteria => {
    assert.deepEqual(criteria, { _id: ids.item, deletedAt: null });
    return chain(item);
  });
  t.mock.method(Group, 'findById', id => chain(id === ids.group ? group : parent));
  t.mock.method(StockDistributionRule, 'find', () => ({ lean: async () => [rule('groups', ids.parent, simple)] }));
  const result = await getDistributionForTarget('items', ids.item);
  assert.equal(result.effective.source.id, ids.parent);
  assert.equal(result.targetName, 'FY01 · Jean recto hombre');
  assert.equal(result.revision, 0);
});

test('rechaza identificadores y ámbitos inválidos antes de consultar Mongo', async () => {
  await assert.rejects(getDistributionForTarget('other', ids.item), error => error.statusCode === 400);
  await assert.rejects(getDistributionForTarget('items', 'incorrecto'), error => error.statusCode === 400);
});

test('el guardado crea el historial y los siguientes cambios usan compare-and-swap con snapshot', async t => {
  let created;
  t.mock.method(StockDistributionRule, 'create', async doc => { created = doc; return doc; });
  await saveDistributionConfig({ scope: 'groups', id: ids.group, config: scale, expectedRevision: 0, by: 'admin' });
  assert.equal(created.revision, 1);
  assert.equal(created.history.length, 1);
  assert.equal(created.history[0].revision, 1);
  assert.equal(created.history[0].by, 'admin');
  assert.deepEqual(created.history[0].config, created.config);
  let mutation;
  t.mock.method(StockDistributionRule, 'findOneAndUpdate', async (...args) => { mutation = args; return { revision: 2 }; });
  await saveDistributionConfig({ scope: 'groups', id: ids.group, config: null, expectedRevision: 1, by: 'admin' });
  assert.deepEqual(mutation[0], { scope: 'groups', targetId: ids.group, revision: 1 });
  assert.equal(mutation[1].$set.config, null);
  assert.equal(mutation[1].$inc.revision, 1);
  assert.equal(mutation[1].$push.history.revision, 2);
  assert.equal(mutation[1].$push.history.config, null);
});

test('conflictos al crear o editar responden 409 y no reemplazan el historial', async t => {
  t.mock.method(StockDistributionRule, 'create', async () => { throw Object.assign(new Error('duplicate'), { code: 11000 }); });
  await assert.rejects(saveDistributionConfig({ scope: 'items', id: ids.item, config: simple, expectedRevision: 0 }), error => error.statusCode === 409);
  t.mock.method(StockDistributionRule, 'findOneAndUpdate', async () => null);
  await assert.rejects(saveDistributionConfig({ scope: 'items', id: ids.item, config: simple, expectedRevision: 8 }), error => error.statusCode === 409);
  await assert.rejects(saveDistributionConfig({ scope: 'items', id: ids.item, config: simple, expectedRevision: '0' }), error => error.statusCode === 400);
});
