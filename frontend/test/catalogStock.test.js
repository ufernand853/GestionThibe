import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeCatalogStock, sameCatalogVariantDraft } from '../src/utils/catalogStock.js';

const source = { id: 'physical-1', code: 'FY01', sku: '000488', unitsPerBox: 48, images: ['photo'], boxStock: [{ locationId: 'old', boxes: 99 }] };
const eligible = { locationId: 'warehouse', locationName: 'Central', usableForSimulation: true, type: 'warehouse', status: 'active', isLocal: false, boxes: 5, units: 3 };
const snapshot = { itemId: source.id, unitsPerBox: 24, locations: [eligible] };
const makeModel = () => ({
  id: 'model-1',
  principal: source,
  variants: [
    { itemId: 'generated-1', sourceItemId: source.id, color: 'Azul', size: 'M', sku: 'variant-sku', item: source },
    { itemId: 'generated-2', sourceItemId: source.id, color: 'Azul', size: 'L', sku: 'variant-sku-L', item: source }
  ],
  boxes: [{ label: 'Lote anterior', sourceKey: 'physical-1:warehouse', sourceBoxes: 10, quantities: [{ itemId: 'generated-1', units: 17 }] }],
  galleries: [{ color: 'Azul', images: ['catalog-photo'] }],
  testOrders: [{ itemId: 'generated-1', units: 2, status: 'reserved' }]
});

test('actualiza disponibilidad de cajas y capacidad sin recalcular cantidades ya asignadas al catálogo', () => {
  const model = makeModel();
  const oldBoxes = JSON.stringify(model.boxes);
  const updated = mergeCatalogStock(model, snapshot);
  assert.notEqual(updated, model);
  assert.equal(updated.principal.unitsPerBox, 24);
  assert.deepEqual(updated.principal.boxStock, [{ locationId: 'warehouse', locationName: 'Central', boxes: 5, unitsPerBox: 24 }]);
  assert.equal(updated.principal.code, source.code);
  assert.equal(updated.principal.sku, source.sku);
  assert.equal(updated.principal.images, source.images);
  assert.equal(updated.variants[0].item, updated.principal);
  assert.equal(updated.variants[0].itemId, 'generated-1');
  assert.equal(updated.variants[0].sku, 'variant-sku');
  assert.equal(updated.variants[0].color, 'Azul');
  assert.equal(updated.variants[0].size, 'M');
  assert.equal(updated.boxes, model.boxes);
  assert.equal(updated.boxes[0].quantities, model.boxes[0].quantities);
  assert.equal(JSON.stringify(updated.boxes), oldBoxes);
  assert.equal(updated.galleries, model.galleries);
  assert.equal(updated.testOrders, model.testOrders);
});

test('excluye locales, inactivas, externas, desconocidas y ubicaciones sin cajas aunque declaren elegibilidad', () => {
  const model = makeModel();
  const changes = [
    { isLocal: true }, { status: 'inactive' }, { status: 'missing' }, { type: 'external' },
    { type: 'externalOrigin' }, { type: null }, { usableForSimulation: false }, { boxes: 0 }
  ];
  const result = mergeCatalogStock(model, {
    ...snapshot,
    locations: [eligible, ...changes.map((change, index) => ({ ...eligible, locationId: `excluded-${index}`, ...change }))]
  });
  assert.deepEqual(result.principal.boxStock.map(row => row.locationId), ['warehouse']);
});

test('en modelos con varios orígenes actualiza solamente las filas del artículo consultado', () => {
  const model = makeModel();
  const secondItem = { id: 'physical-2', sku: 'OTRO', unitsPerBox: 6, boxStock: [{ locationId: 'other', boxes: 1 }] };
  const secondRow = { itemId: secondItem.id, color: '', size: '', sku: 'OTRO', item: secondItem };
  model.variants.push(secondRow);
  const result = mergeCatalogStock(model, { ...snapshot, itemId: secondItem.id, unitsPerBox: 12 });
  assert.equal(result.principal, model.principal);
  assert.equal(result.variants[0], model.variants[0]);
  assert.equal(result.variants[1], model.variants[1]);
  assert.notEqual(result.variants[2], secondRow);
  assert.equal(result.variants[2].item.unitsPerBox, 12);
  assert.equal(secondRow.item.unitsPerBox, 6);
  assert.equal(result.boxes, model.boxes);
});

test('una respuesta de un artículo que ya no pertenece al modelo conserva la misma referencia', () => {
  const model = makeModel();
  assert.equal(mergeCatalogStock(model, { ...snapshot, itemId: 'previous-selection' }), model);
  assert.equal(mergeCatalogStock(model, null), model);
  // Los identificadores de variantes generadas no son el origen físico.
  assert.equal(mergeCatalogStock(model, { ...snapshot, itemId: 'generated-1' }), model);
});

test('no inventa objetos item en filas sin metadata ni modifica el modelo o la respuesta original', () => {
  const model = makeModel();
  const withoutItem = { itemId: 'generated-missing', sourceItemId: source.id, color: 'Negro', size: 'M' };
  model.variants.push(withoutItem);
  const modelBefore = JSON.stringify(model);
  const snapshotBefore = JSON.stringify(snapshot);
  const result = mergeCatalogStock(model, snapshot);
  assert.equal(result.variants[2], withoutItem);
  assert.equal(Object.hasOwn(result.variants[2], 'item'), false);
  assert.equal(JSON.stringify(model), modelBefore);
  assert.equal(JSON.stringify(snapshot), snapshotBefore);
  const principalOnly = { ...model, variants: [withoutItem] };
  const principalResult = mergeCatalogStock(principalOnly, snapshot);
  assert.equal(principalResult.variants, principalOnly.variants);
  assert.equal(principalResult.boxes, principalOnly.boxes);
});

test('una lectura sin cajas reemplaza los saldos anteriores por una lista vacía', () => {
  const result = mergeCatalogStock(makeModel(), { ...snapshot, unitsPerBox: null, locations: [] });
  assert.deepEqual(result.principal.boxStock, []);
  assert.equal(result.principal.unitsPerBox, null);
});

test('permite completar la generación pendiente después de refrescar stock sin perder el borrador', () => {
  const before = makeModel();
  const refreshed = mergeCatalogStock(before, snapshot);
  assert.equal(sameCatalogVariantDraft(refreshed, before), true);
  assert.equal(sameCatalogVariantDraft({ ...refreshed, galleries: [] }, before), true);
});

test('descarta la generación si cambió producto, variantes o cantidades mientras estaba pendiente', () => {
  const before = makeModel();
  for (const changed of [null, { ...before, id: 'other' }, { ...before, principal: { id: 'other' } },
    { ...before, boxes: [...before.boxes] }, { ...before, variants: before.variants.slice(1) },
    { ...before, variants: [{ ...before.variants[0], color: 'Rojo' }, before.variants[1]] }
  ]) assert.equal(sameCatalogVariantDraft(changed, before), false);
});
