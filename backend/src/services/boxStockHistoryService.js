function referenceId(value) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'object' && (value._id || value.id)) {
    return String(value._id || value.id);
  }
  return String(value);
}

function boxesOf(quantity) {
  const boxes = Number(quantity?.boxes || 0);
  return Number.isInteger(boxes) && boxes >= 0 ? boxes : null;
}

function buildLocationIndex(locations) {
  const byId = new Map();
  const byName = new Map();
  for (const location of locations) {
    const id = referenceId(location);
    byId.set(id, location);
    const matches = byName.get(location.name) || [];
    matches.push(id);
    byName.set(location.name, matches);
  }
  return { byId, byName };
}

function countsBoxes(location) {
  return location?.type === 'warehouse' && location.isLocal !== true;
}

function totalBoxes(stock, locations, { friendly = false } = {}) {
  if (stock === undefined || stock === null) return null;
  const entries = friendly ? stock : stock instanceof Map ? [...stock] : Object.entries(stock);
  if (!Array.isArray(entries)) return null;
  let total = 0;
  for (const entry of entries) {
    const quantity = friendly ? entry : entry[1];
    const boxes = boxesOf(quantity);
    if (boxes === null) return null;
    if (boxes === 0) continue;
    let id = friendly ? referenceId(entry.locationId) : String(entry[0]);
    if (friendly && !id) {
      const matches = locations.byName.get(entry.ubicacion) || [];
      if (matches.length !== 1) return null;
      [id] = matches;
    }
    const location = locations.byId.get(id);
    if (!location) return null;
    if (countsBoxes(location)) total += boxes;
  }
  return total;
}

function auditMatchesItem(audit, item) {
  const details = audit.details || {};
  if (details.itemId) return referenceId(details.itemId) === referenceId(item);
  return [details.item, details.before, details.after].some(snapshot => snapshot?.code === item.code);
}

function auditEvent(audit, locations) {
  const details = audit.details || {};
  let change = details.changes?.stock;
  if (!change && details.before?.stock && details.after?.stock) {
    if (JSON.stringify(details.before.stock) !== JSON.stringify(details.after.stock)) {
      change = { before: details.before.stock, after: details.after.stock };
    }
  }
  if (!change && /^Alta de artículo(?:\b|:)/.test(audit.request || '') && details.item?.stock) {
    change = { before: [], after: details.item.stock };
  }
  if (!change) {
    // Metadata edits still record the stock at that moment. This is a balance
    // checkpoint, never a stock change or a replenishment at the edit date.
    const snapshot = details.item?.stock ?? details.after?.stock;
    if (snapshot === undefined || snapshot === null) return null;
    const after = totalBoxes(snapshot, locations, { friendly: Array.isArray(snapshot) });
    return {
      time: new Date(audit.timestamp).getTime(),
      source: 'snapshot',
      after,
      invalid: after === null ? 'auditoría con ubicaciones o cantidades ambiguas' : null
    };
  }
  const before = totalBoxes(change.before, locations, { friendly: Array.isArray(change.before) });
  const after = totalBoxes(change.after, locations, { friendly: Array.isArray(change.after) });
  return {
    time: new Date(audit.timestamp).getTime(),
    source: 'audit',
    before,
    after,
    invalid: before === null || after === null ? 'auditoría con ubicaciones o cantidades ambiguas' : null
  };
}

function movementEvent(movement, locations) {
  const boxes = boxesOf(movement.quantity);
  if (boxes === 0) return null;
  const from = locations.byId.get(referenceId(movement.fromLocationId || movement.fromLocation));
  const to = locations.byId.get(referenceId(movement.toLocationId || movement.toLocation));
  const delta = boxes === null || !from || !to
    ? null
    : (countsBoxes(to) ? boxes : 0) - (countsBoxes(from) ? boxes : 0);
  if (delta === 0) return null;
  return {
    time: new Date(movement.executedAt || movement.approvedAt || movement.requestedAt).getTime(),
    source: 'movement',
    delta,
    invalid: delta === null ? 'movimiento con ubicaciones o cantidades desconocidas' : null
  };
}

/** Recover only dates supported by a consistent, identifiable stock history. */
function reconstructBoxStockSince({ item, locations, movements = [], audits = [], now = new Date() }) {
  const index = buildLocationIndex(locations);
  let current = totalBoxes(item.stock, index);
  const hasWarehouseBoxes = current !== null && current > 0;
  const unknown = reason => ({ since: null, reason, hasWarehouseBoxes });
  if (current === null) return unknown('stock actual con ubicaciones o cantidades desconocidas');
  if (current === 0) return unknown('sin cajas en depósitos no locales');
  const createdMs = new Date(item.createdAt).getTime();
  if (!Number.isFinite(createdMs)) return unknown('fecha de creación desconocida');
  const events = [];
  for (const movement of movements) {
    if (movement.status !== 'executed' || referenceId(movement.itemId || movement.item) !== referenceId(item)) continue;
    const event = movementEvent(movement, index);
    if (event) events.push(event);
  }
  for (const audit of audits) {
    if (!auditMatchesItem(audit, item)) continue;
    const event = auditEvent(audit, index);
    if (event) events.push(event);
  }
  if (events.some(event => !Number.isFinite(event.time) || event.time > now.getTime())) {
    return unknown('historial con fechas inválidas o futuras');
  }
  // Item codes may be reused after deletion; older audits belong to a prior item.
  const currentItemEvents = events.filter(event => event.time >= createdMs);
  currentItemEvents.sort((a, b) => b.time - a.time);
  let movementCandidate = null;
  for (let i = 0; i < currentItemEvents.length; i += 1) {
    const event = currentItemEvents[i];
    if (event.invalid) return unknown(event.invalid);
    if (currentItemEvents[i + 1]?.time === event.time) return unknown('orden de cambios simultáneos desconocido');
    let previous;
    if (event.source === 'audit' || event.source === 'snapshot') {
      if (current !== event.after) return unknown('el saldo no coincide con la auditoría');
      // A movement equal to today's balance is not independent proof of a stockout.
      // Confirm its earlier balance against a recorded stock snapshot first.
      if (movementCandidate) {
        return { since: new Date(movementCandidate.time), reason: null, source: 'movement' };
      }
      previous = event.source === 'snapshot' ? current : event.before;
    } else {
      previous = current - event.delta;
      if (previous < 0) return unknown('el saldo no coincide con los movimientos');
    }
    if (current > 0 && previous === 0) {
      if (event.source === 'audit') {
        return { since: new Date(event.time), reason: null, source: 'audit' };
      }
      if (!movementCandidate) movementCandidate = event;
    }
    current = previous;
  }
  if (movementCandidate) return unknown('no hay una auditoría anterior que confirme el saldo previo a la reposición');
  return unknown('no hay evidencia de la última transición de cero a cajas disponibles');
}

module.exports = { reconstructBoxStockSince };
