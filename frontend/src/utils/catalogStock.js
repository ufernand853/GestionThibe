// A stock refresh changes metadata while an opening request may still be pending.
export function sameCatalogVariantDraft(current, previous) {
  if (!current || !previous || current.id !== previous.id ||
      current.principal?.id !== previous.principal?.id || current.boxes !== previous.boxes) return false;
  const fields = ['itemId', 'sourceItemId', 'color', 'size'];
  return current.variants.length === previous.variants.length && current.variants.every((row, index) =>
    fields.every(field => row[field] === previous.variants[index][field]));
}

const validQuantity = value => Number.isSafeInteger(value) && value >= 0;
const usableCapacity = value => Number.isSafeInteger(value) && value > 0;

export function getCatalogStockSources(item) {
  const modern = Array.isArray(item?.stockSources);
  const rows = modern ? item.stockSources : (item?.boxStock || []).map(row => ({
    ...row, type: 'warehouse', status: 'active', isLocal: false, units: row.units ?? 0
  }));
  return rows.filter(row => row.type === 'warehouse' && row.status === 'active').map(row => {
    const unitsPerBox = row.unitsPerBox ?? item?.unitsPerBox ?? null;
    const boxes = validQuantity(row.boxes) ? row.boxes : 0;
    const units = validQuantity(row.units) ? row.units : 0;
    const boxesConvertible = row.boxesConvertible !== false && usableCapacity(unitsPerBox);
    const computed = units + (boxesConvertible ? boxes * unitsPerBox : 0);
    return {
      ...row, boxes, units, unitsPerBox, boxesConvertible,
      availableUnits: validQuantity(row.availableUnits) ? row.availableUnits : computed
    };
  });
}

export function catalogStockRows(model) {
  const sources = new Map();
  for (const variant of model.variants || []) {
    const id = String(variant.sourceItemId || variant.itemId);
    if (!sources.has(id)) sources.set(id, { item: variant.item || (String(model.principal?.id) === id ? model.principal : null), variants: [] });
    const source = sources.get(id);
    if (!source.item && variant.item) source.item = variant.item;
    source.variants.push(variant);
  }
  return [...sources].flatMap(([sourceId, source]) => getCatalogStockSources(source.item).map(stock => ({
    sourceId, sourceKey: `${sourceId}:${stock.locationId}`, item: source.item, variants: source.variants, stock
  })));
}

export function catalogAssignedUnits(box) {
  return (box.quantities || []).reduce((sum, row) => sum + (Number(row.units) || 0), 0);
}

export function catalogStockBudget(model, box, rows = catalogStockRows(model)) {
  const source = rows.find(row => row.sourceKey === box.sourceKey);
  const sourceId = box.sourceKey?.split(':')[0];
  const item = (model.variants || []).find(row => String(row.sourceItemId || row.itemId) === sourceId)?.item;
  const legacyUnits = (validQuantity(box.sourceUnits) ? box.sourceUnits : 0) +
    (validQuantity(box.sourceBoxes) && usableCapacity(item?.unitsPerBox) ? box.sourceBoxes * item.unitsPerBox : 0);
  const availableUnits = source ? source.stock.availableUnits : Array.isArray(item?.stockSources) ? 0 : legacyUnits;
  const assigned = (model.boxes || []).filter(entry => entry.sourceKey === box.sourceKey).reduce((sum, entry) => sum + catalogAssignedUnits(entry), 0);
  return { source, availableUnits, assigned, exceeded: assigned > availableUnits };
}

export function catalogStockBudgetErrors(model) {
  if (!model) return [];
  const rows = catalogStockRows(model);
  const checked = new Set();
  return (model.boxes || []).flatMap(box => {
    if (!box.sourceKey || checked.has(box.sourceKey)) return [];
    checked.add(box.sourceKey);
    const budget = catalogStockBudget(model, box, rows);
    return budget.exceeded ? [`${budget.source?.stock.locationName || box.label}: asignaste ${budget.assigned} unidades y el origen tiene ${budget.availableUnits} disponibles. Elegí otro origen o ajustá las cantidades.`] : [];
  });
}

function importedStockFields(source, boxes, replacedIndex = -1) {
  const normalize = value => String(value || '').normalize('NFC').trim().toLocaleLowerCase('es');
  const used = new Set(boxes.filter((_, index) => index !== replacedIndex).map(box => normalize(box.label)));
  const base = `${source.item?.sku || source.item?.code || source.sourceId} · ${source.stock.locationName}`.normalize('NFC');
  let label = base.slice(0, 100);
  let attempt = 0;
  while (used.has(normalize(label))) {
    const suffix = ` [${String(source.stock.locationId).slice(-24)}${attempt ? `-${attempt}` : ''}]`;
    label = base.slice(0, 100 - suffix.length).trimEnd() + suffix;
    attempt += 1;
  }
  return {
    label,
    sourceKey: source.sourceKey,
    sourceBoxes: source.stock.boxesConvertible ? source.stock.boxes : 0,
    sourceUnits: source.stock.units
  };
}

export function importCatalogStock(model, sourceKey) {
  if (model.boxes.some(box => box.sourceKey === sourceKey)) throw new Error('Ese origen ya está incorporado al saldo online.');
  const source = catalogStockRows(model).find(row => row.sourceKey === sourceKey);
  if (!source || source.stock.availableUnits <= 0) throw new Error('El origen no tiene unidades disponibles. Actualizá el stock.');
  const quantities = source.variants.length === 1 && source.stock.availableUnits <= 1000000
    ? [{ itemId: source.variants[0].itemId, units: source.stock.availableUnits }] : [];
  return { ...model, boxes: [...model.boxes, { ...importedStockFields(source, model.boxes), opened: false, quantities }] };
}

export function changeCatalogStockOrigin(model, index, sourceKey) {
  const current = model.boxes[index];
  if (!current?.sourceKey || current.sourceKey.split(':')[0] !== sourceKey.split(':')[0]) throw new Error('Elegí una ubicación del mismo artículo.');
  if (model.boxes.some((box, position) => position !== index && box.sourceKey === sourceKey)) throw new Error('Ese origen ya está incorporado en otra fila.');
  const source = catalogStockRows(model).find(row => row.sourceKey === sourceKey);
  if (!source || source.stock.availableUnits <= 0) throw new Error('El origen no tiene unidades disponibles. Actualizá el stock.');
  return { ...model, boxes: model.boxes.map((box, position) => position === index ? { ...box, ...importedStockFields(source, model.boxes, index) } : box) };
}

export function mergeCatalogStock(model, snapshot) {
  if (!model || !snapshot?.itemId) return model;
  const sourceId = String(snapshot.itemId);
  const sameSource = value => value != null && String(value) === sourceId;
  const variants = model.variants || [];
  const matchesVariant = row => sameSource(row.sourceItemId || row.itemId);
  if (!sameSource(model.principal?.id) && !variants.some(matchesVariant)) return model;

  const stockSources = getCatalogStockSources({ unitsPerBox: snapshot.unitsPerBox,
    stockSources: (snapshot.locations || []).map(location => ({ ...location, unitsPerBox: snapshot.unitsPerBox })) });
  const boxStock = stockSources.filter(location => location.boxes > 0).map(location => ({
    locationId: location.locationId, locationName: location.locationName,
    boxes: location.boxes, unitsPerBox: snapshot.unitsPerBox
  }));
  const refreshedItems = new Map();
  const refreshItem = item => {
    if (!item) return item;
    if (!refreshedItems.has(item)) {
      refreshedItems.set(item, { ...item, unitsPerBox: snapshot.unitsPerBox, boxStock, stockSources });
    }
    return refreshedItems.get(item);
  };
  const principal = sameSource(model.principal?.id) ? refreshItem(model.principal) : model.principal;
  let changedVariant = false;
  const refreshedVariants = variants.map(row => {
    if (!matchesVariant(row) || !row.item) return row;
    changedVariant = true;
    return { ...row, item: refreshItem(row.item) };
  });
  if (principal === model.principal && !changedVariant) return model;
  return {
    ...model,
    ...(principal !== model.principal ? { principal } : {}),
    ...(changedVariant ? { variants: refreshedVariants } : {})
  };
}
