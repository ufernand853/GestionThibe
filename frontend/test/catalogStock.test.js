import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeCatalogStock, sameCatalogVariantDraft, getCatalogStockSources, catalogStockRows,
  catalogStockBudget, catalogStockBudgetErrors, importCatalogStock, changeCatalogStockOrigin } from '../src/utils/catalogStock.js';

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

test('incluye locales y unidades sin cajas, pero excluye ubicaciones inactivas, externas o desconocidas', () => {
  const model = makeModel();
  const changes = [
    { isLocal: true, usableForSimulation: false }, { status: 'inactive' }, { status: 'missing' }, { type: 'external' },
    { type: 'externalOrigin' }, { type: null }, { usableForSimulation: false }, { boxes: 0 }
  ];
  const result = mergeCatalogStock(model, {
    ...snapshot,
    locations: [eligible, ...changes.map((change, index) => ({ ...eligible, locationId: `excluded-${index}`, ...change }))]
  });
  assert.deepEqual(result.principal.stockSources.map(row => row.locationId), ['warehouse', 'excluded-0', 'excluded-6', 'excluded-7']);
  assert.equal(result.principal.stockSources.find(row => row.locationId === 'excluded-7').availableUnits, 3);
  assert.deepEqual(result.principal.boxStock.map(row => row.locationId), ['warehouse', 'excluded-0', 'excluded-6']);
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

function makeOriginsModel() {
  const item = { ...source, unitsPerBox: 72, stockSources: [
    { locationId: 'casa-azul', locationName: 'Casa Azul', type: 'warehouse', status: 'active', isLocal: true, boxes: 0, units: 579, unitsPerBox: 72, availableUnits: 579, boxesConvertible: true },
    { locationId: 'arenal', locationName: 'Arenal', type: 'warehouse', status: 'active', isLocal: true, boxes: 0, units: 2088, unitsPerBox: 72, availableUnits: 2088, boxesConvertible: true },
    { locationId: 'justicia', locationName: 'Justicia', type: 'warehouse', status: 'active', isLocal: false, boxes: 4, units: 0, unitsPerBox: 72, availableUnits: 288, boxesConvertible: true }
  ] };
  const model = makeModel();
  model.principal = item;
  model.variants = model.variants.map(row => ({ ...row, item }));
  model.boxes = [{ label: 'Justicia', sourceKey: `${source.id}:justicia`, sourceBoxes: 4, sourceUnits: 0, opened: false,
    quantities: [{ itemId: 'generated-1', units: 240 }, { itemId: 'generated-2', units: 160 }] }];
  return model;
}

test('400 unidades exceden Justicia288 y pueden cambiar a CasaAzul579 sin perder el reparto', () => {
  const model = makeOriginsModel();
  const before = JSON.stringify(model);
  assert.equal(catalogStockBudget(model, model.boxes[0]).availableUnits, 288);
  assert.match(catalogStockBudgetErrors(model)[0], /400.*288/);
  const changed = changeCatalogStockOrigin(model, 0, `${source.id}:casa-azul`);
  assert.equal(changed.boxes[0].quantities, model.boxes[0].quantities);
  assert.deepEqual(changed.boxes[0].quantities.map(row => row.units), [240, 160]);
  assert.equal(changed.boxes[0].sourceBoxes, 0);
  assert.equal(changed.boxes[0].sourceUnits, 579);
  assert.equal(changed.boxes[0].sourceKey, `${source.id}:casa-azul`);
  assert.deepEqual(catalogStockBudgetErrors(changed), []);
  assert.equal(JSON.stringify(model), before);
});

test('importa unidades sin cajas; una variante se completa y varias requieren conteo sin inventar reparto', () => {
  const model = { ...makeOriginsModel(), boxes: [] };
  const multi = importCatalogStock(model, `${source.id}:casa-azul`);
  assert.equal(multi.boxes[0].sourceBoxes, 0);
  assert.equal(multi.boxes[0].sourceUnits, 579);
  assert.deepEqual(multi.boxes[0].quantities, []);
  const simple = importCatalogStock({ ...model, variants: model.variants.slice(0, 1) }, `${source.id}:casa-azul`);
  assert.deepEqual(simple.boxes[0].quantities, [{ itemId: 'generated-1', units: 579 }]);
  assert.throws(() => importCatalogStock(multi, `${source.id}:casa-azul`), /ya está incorporado/);
});

test('cambiar origen rechaza duplicados y artículos ajenos conservando la selección original', () => {
  const model = makeOriginsModel();
  model.boxes.push({ sourceKey: `${source.id}:casa-azul`, quantities: [] });
  const before = JSON.stringify(model);
  assert.throws(() => changeCatalogStockOrigin(model, 0, `${source.id}:casa-azul`), /otra fila/);
  assert.throws(() => changeCatalogStockOrigin(model, 0, 'different-item:casa-azul'), /mismo artículo/);
  assert.equal(JSON.stringify(model), before);
});

test('una actualización ofrece locales y sueltas, y actualiza presupuesto sin mover el origen ni los números', () => {
  const model = makeOriginsModel();
  const refreshed = mergeCatalogStock(model, { itemId: source.id, unitsPerBox: 72, locations: [
    { ...eligible, locationId: 'justicia', locationName: 'Justicia', boxes: 4, units: 0 },
    { ...eligible, locationId: 'casa-azul', locationName: 'Casa Azul', isLocal: true, usableForSimulation: false, boxes: 0, units: 579 },
    { ...eligible, locationId: 'arenal', locationName: 'Arenal', isLocal: true, usableForSimulation: false, boxes: 0, units: 2088 }
  ] });
  assert.equal(refreshed.boxes, model.boxes);
  assert.equal(refreshed.boxes[0].sourceKey, `${source.id}:justicia`);
  assert.equal(catalogStockBudget(refreshed, refreshed.boxes[0]).assigned, 400);
  assert.deepEqual(catalogStockRows(refreshed).map(row => row.stock.availableUnits), [288, 579, 2088]);
});

test('sin capacidad por caja usa solo sueltas y mantiene sourceBoxes0 al importar', () => {
  const model = makeOriginsModel();
  const refreshed = mergeCatalogStock({ ...model, boxes: [] }, { itemId: source.id, unitsPerBox: null,
    locations: [{ ...eligible, boxes: 4, units: 12 }] });
  const imported = importCatalogStock(refreshed, `${source.id}:warehouse`);
  assert.equal(refreshed.principal.stockSources[0].availableUnits, 12);
  assert.equal(imported.boxes[0].sourceBoxes, 0);
  assert.equal(imported.boxes[0].sourceUnits, 12);
});

test('usa boxStock como compatibilidad y respeta stockSources vacío como lectura actual', () => {
  const item = { unitsPerBox: 6, boxStock: [{ locationId: 'old', locationName: 'Anterior', boxes: 2 }] };
  assert.equal(getCatalogStockSources(item)[0].availableUnits, 12);
  assert.deepEqual(getCatalogStockSources({ ...item, stockSources: [] }), []);
});

test('dos ubicaciones con el mismo nombre conservan etiquetas únicas y guardables al importar y cambiar origen', () => {
  const model = { ...makeOriginsModel(), boxes: [] };
  // El nombre largo también reproduce la colisión causada por truncar a 100 caracteres.
  for (const stock of model.principal.stockSources) stock.locationName = `Local compartido ${'A'.repeat(100)}`;
  const first = importCatalogStock(model, `${source.id}:casa-azul`);
  const both = importCatalogStock(first, `${source.id}:arenal`);
  assert.equal(both.boxes.length, 2);
  assert.match(both.boxes[1].label, /\[arenal\]$/);
  const normalize = label => label.normalize('NFC').trim().toLocaleLowerCase('es');
  assert.equal(new Set(both.boxes.map(box => normalize(box.label))).size, 2);
  assert.ok(both.boxes.every(box => box.label.length > 0 && box.label.length <= 100));
  assert.deepEqual(catalogStockBudgetErrors(both), []);
  const changed = changeCatalogStockOrigin(both, 1, `${source.id}:justicia`);
  assert.match(changed.boxes[1].label, /\[justicia\]$/);
  assert.equal(new Set(changed.boxes.map(box => normalize(box.label))).size, 2);
  assert.equal(changed.boxes[0], both.boxes[0]);
  assert.equal(changed.boxes[1].quantities, both.boxes[1].quantities);
  assert.ok(changed.boxes.every(box => box.label.length <= 100));
  assert.deepEqual(catalogStockBudgetErrors(changed), []);
});
