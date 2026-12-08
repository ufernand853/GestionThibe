const Location = require('../models/Location');
const MovementRequest = require('../models/MovementRequest');
const AuditLog = require('../models/AuditLog');
const { reconstructBoxStockSince } = require('./boxStockHistoryService');

function referenceId(value) {
  if (value === undefined || value === null) return '';
  return String(value._id || value.id || value);
}

function currentWarehouseBoxes(item, locationsById) {
  const entries = item.stock instanceof Map ? item.stock : Object.entries(item.stock || {});
  let total = 0;
  for (const [locationId, quantity] of entries) {
    const boxes = Number(quantity?.boxes || 0);
    if (!Number.isInteger(boxes) || boxes < 0) return null;
    if (boxes === 0) continue;
    const location = locationsById.get(String(locationId));
    if (!location) return null;
    if (location.type === 'warehouse' && location.isLocal !== true) total += boxes;
  }
  return total;
}

function trackedDate(item, now) {
  if (!item.boxStockSince) return null;
  const since = new Date(item.boxStockSince);
  if (!Number.isFinite(since.getTime()) || since > now) return null;
  return since;
}

function appendByKey(index, key, value) {
  const entries = index.get(key) || [];
  entries.push(value);
  index.set(key, entries);
}

/** Resolve legacy dates for one returned page without changing stored articles. */
async function resolveBoxStockHistory(items, { now = new Date() } = {}) {
  const result = new Map();
  if (!Array.isArray(items) || items.length === 0) return result;
  const locations = await Location.find({}).select('_id name type isLocal').lean();
  const locationsById = new Map(locations.map(location => [referenceId(location), location]));
  const candidates = [];
  for (const item of items) {
    const id = referenceId(item);
    const boxes = currentWarehouseBoxes(item, locationsById);
    const since = trackedDate(item, now);
    if (boxes === 0) {
      result.set(id, { boxStockSince: null, boxStockSinceStatus: 'outOfStock' });
    } else if (since) {
      result.set(id, { boxStockSince: since, boxStockSinceStatus: 'tracked' });
    } else {
      result.set(id, { boxStockSince: null, boxStockSinceStatus: 'unknown' });
      if (boxes !== null) candidates.push(item);
    }
  }
  if (candidates.length === 0) return result;

  const ids = candidates.map(item => item._id || item.id);
  const codes = [...new Set(candidates.map(item => item.code).filter(Boolean))];
  const [movements, audits] = await Promise.all([
    MovementRequest.find({ item: { $in: ids }, status: 'executed' })
      .select('item status quantity fromLocation toLocation executedAt approvedAt requestedAt').lean(),
    AuditLog.find({ $or: [
      { 'details.itemId': { $in: ids.map(String) } },
      { 'details.itemId': { $in: ids } },
      { 'details.item.code': { $in: codes } },
      { 'details.before.code': { $in: codes } },
      { 'details.after.code': { $in: codes } }
    ] }).select('timestamp request details').lean()
  ]);
  const movementsByItem = new Map();
  const auditsByItem = new Map();
  const itemIdsByCode = new Map();
  for (const item of candidates) appendByKey(itemIdsByCode, item.code, referenceId(item));
  for (const movement of movements) {
    appendByKey(movementsByItem, referenceId(movement.itemId || movement.item), movement);
  }
  for (const audit of audits) {
    const details = audit.details || {};
    if (details.itemId) {
      appendByKey(auditsByItem, referenceId(details.itemId), audit);
      continue;
    }
    const matchingIds = new Set();
    for (const snapshot of [details.item, details.before, details.after]) {
      for (const id of itemIdsByCode.get(snapshot?.code) || []) matchingIds.add(id);
    }
    for (const id of matchingIds) appendByKey(auditsByItem, id, audit);
  }
  for (const item of candidates) {
    const id = referenceId(item);
    const reconstructed = reconstructBoxStockSince({
      item,
      locations,
      movements: movementsByItem.get(id) || [],
      audits: auditsByItem.get(id) || [],
      now
    });
    if (reconstructed.since) {
      result.set(id, { boxStockSince: reconstructed.since, boxStockSinceStatus: 'reconstructed' });
    }
  }
  return result;
}

module.exports = { resolveBoxStockHistory };
