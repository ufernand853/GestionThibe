const Location = require('../models/Location');

function captureBoxStock(stock) {
  const entries = stock instanceof Map ? stock.entries() : Object.entries(stock || {});
  return new Map(Array.from(entries, ([locationId, quantity]) => {
    const boxes = Number(quantity?.boxes);
    return [String(locationId), Number.isFinite(boxes) && boxes > 0 ? boxes : 0];
  }));
}

function countWarehouseBoxes(snapshot, locationIds) {
  let boxes = 0;
  for (const [locationId, quantity] of snapshot) {
    if (locationIds.has(locationId)) boxes += quantity;
  }
  return boxes;
}

async function updateBoxStockSince(item, beforeBoxes, { now = new Date() } = {}) {
  const locations = await Location.find({ type: 'warehouse', isLocal: { $ne: true } })
    .select('_id')
    .lean();
  const locationIds = new Set(locations.map(location => String(location._id || location.id)));
  const currentBoxes = countWarehouseBoxes(captureBoxStock(item.stock), locationIds);
  const previousBoxes = countWarehouseBoxes(beforeBoxes, locationIds);

  if (currentBoxes === 0) {
    item.boxStockSince = null;
  } else if (previousBoxes === 0) {
    item.boxStockSince = now;
  }
  // Existing stock with an unknown historical start keeps that date unknown.
  return item.boxStockSince || null;
}

module.exports = { captureBoxStock, countWarehouseBoxes, updateBoxStockSince };
