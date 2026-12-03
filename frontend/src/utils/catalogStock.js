// A stock refresh changes metadata while an opening request may still be pending.
export function sameCatalogVariantDraft(current, previous) {
  if (!current || !previous || current.id !== previous.id ||
      current.principal?.id !== previous.principal?.id || current.boxes !== previous.boxes) return false;
  const fields = ['itemId', 'sourceItemId', 'color', 'size'];
  return current.variants.length === previous.variants.length && current.variants.every((row, index) =>
    fields.every(field => row[field] === previous.variants[index][field]));
}

export function mergeCatalogStock(model, snapshot) {
  if (!model || !snapshot?.itemId) return model;
  const sourceId = String(snapshot.itemId);
  const sameSource = value => value != null && String(value) === sourceId;
  const variants = model.variants || [];
  const matchesVariant = row => sameSource(row.sourceItemId || row.itemId);
  if (!sameSource(model.principal?.id) && !variants.some(matchesVariant)) return model;

  const boxStock = (snapshot.locations || [])
    .filter(location => location.usableForSimulation === true && location.type === 'warehouse' &&
      location.status === 'active' && !location.isLocal && location.boxes > 0)
    .map(location => ({
      locationId: location.locationId,
      locationName: location.locationName,
      boxes: location.boxes,
      unitsPerBox: snapshot.unitsPerBox
    }));
  const refreshedItems = new Map();
  const refreshItem = item => {
    if (!item) return item;
    if (!refreshedItems.has(item)) {
      refreshedItems.set(item, { ...item, unitsPerBox: snapshot.unitsPerBox, boxStock });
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
