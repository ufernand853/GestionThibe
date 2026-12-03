const Item = require('../models/Item');
const Location = require('../models/Location');
const { coerceQuantity } = require('../utils/quantity');
const { HttpError } = require('../utils/errors');

const idPattern = /^[a-f\d]{24}$/i;
const locationTypes = new Set(['warehouse', 'external', 'externalOrigin']);

function stockEntries(stock) {
  return stock instanceof Map ? [...stock.entries()] : Object.entries(stock || {});
}

function safeTotal(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function serializeDistributionStock(item, locations = []) {
  const locationMap = locations instanceof Map
    ? new Map([...locations.entries()].map(([id, location]) => [String(id).toLowerCase(), location]))
    : new Map(locations.map(location => [String(location._id || location.id).toLowerCase(), location]));
  const unitsPerBox = Number.isSafeInteger(item.unitsPerBox) && item.unitsPerBox > 0
    ? item.unitsPerBox
    : null;

  return {
    itemId: String(item._id || item.id),
    code: item.code || '',
    sku: item.sku || item.code || '',
    description: item.description || '',
    unitsPerBox,
    readAt: new Date().toISOString(),
    locations: stockEntries(item.stock).map(([key, quantity]) => {
      const locationId = String(key);
      const location = idPattern.test(locationId) ? locationMap.get(locationId.toLowerCase()) : null;
      const type = locationTypes.has(location?.type) ? location.type : null;
      const status = !location ? 'missing' : location.status == null || location.status === 'active' ? 'active' : 'inactive';
      const isLocal = Boolean(location?.isLocal);
      const { boxes, units } = coerceQuantity(quantity);
      const unitsInBoxes = boxes === 0 ? 0 : unitsPerBox === null ? null : safeTotal(boxes * unitsPerBox);
      const totalUnits = unitsInBoxes === null ? null : safeTotal(unitsInBoxes + units);
      return {
        locationId,
        locationName: location?.name || 'Ubicación no disponible',
        type,
        status,
        isLocal,
        boxes,
        units,
        unitsInBoxes,
        totalUnits,
        usableForSimulation: Boolean(location && type === 'warehouse' && status === 'active' && !isLocal)
      };
    })
  };
}

async function getDistributionStock(id) {
  if (typeof id !== 'string' || !idPattern.test(id)) {
    throw new HttpError(400, 'Seleccioná un artículo válido.');
  }
  const item = await Item.findOne({ _id: id.toLowerCase(), deletedAt: null })
    .select('code sku description unitsPerBox stock')
    .lean();
  if (!item) throw new HttpError(404, 'Artículo no encontrado.');
  const locationIds = [...new Set(stockEntries(item.stock)
    .map(([key]) => String(key))
    .filter(key => idPattern.test(key))
    .map(key => key.toLowerCase()))];
  const locations = locationIds.length
    ? await Location.find({ _id: { $in: locationIds } }).select('name type status isLocal').lean()
    : [];
  return serializeDistributionStock(item, locations);
}

module.exports = { serializeDistributionStock, getDistributionStock };
