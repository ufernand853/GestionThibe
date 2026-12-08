const mongoose = require('mongoose');
const Item = require('../models/Item');
const Location = require('../models/Location');
const MovementLog = require('../models/MovementLog');
const { HttpError } = require('../utils/errors');
const { captureBoxStock, updateBoxStockSince } = require('./boxStockAvailabilityService');

const ZERO_QUANTITY = Object.freeze({ boxes: 0, units: 0 });

function parseQuantityComponent(value, label) {
  if (value === undefined || value === null || value === '') {
    return 0;
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 0 || !Number.isInteger(numeric)) {
    throw new HttpError(400, `${label} debe ser un número entero mayor o igual a 0`);
  }
  return numeric;
}

function normalizeQuantityInput(value, { allowZero = false, fieldName = 'Cantidad' } = {}) {
  if (value === undefined || value === null || value === '') {
    if (allowZero) {
      return { ...ZERO_QUANTITY };
    }
    throw new HttpError(400, `${fieldName} es obligatoria`);
  }

  if (typeof value === 'number' || typeof value === 'string') {
    const units = parseQuantityComponent(value, `${fieldName} (unidades)`);
    if (!allowZero && units === 0) {
      throw new HttpError(400, 'La cantidad debe ser mayor a 0');
    }
    return { boxes: 0, units };
  }

  if (typeof value !== 'object') {
    throw new HttpError(400, `${fieldName} inválida`);
  }

  const boxes = parseQuantityComponent(value.boxes, `${fieldName}: cajas`);
  const units = parseQuantityComponent(value.units, `${fieldName}: unidades`);

  if (!allowZero && boxes === 0 && units === 0) {
    throw new HttpError(400, 'La cantidad debe ser mayor a 0');
  }

  return { boxes, units };
}

function normalizeStoredQuantity(value) {
  if (value === undefined || value === null) {
    return { ...ZERO_QUANTITY };
  }
  try {
    return normalizeQuantityInput(value, { allowZero: true });
  } catch (error) {
    return { ...ZERO_QUANTITY };
  }
}

function negateQuantity(quantity) {
  return { boxes: -quantity.boxes, units: -quantity.units };
}

function combineQuantities(base, delta, errorMessage = 'Stock insuficiente') {
  const boxes = base.boxes + delta.boxes;
  const units = base.units + delta.units;
  if (boxes < 0 || units < 0) {
    throw new HttpError(400, errorMessage);
  }
  return { boxes, units };
}

function isZeroQuantity(quantity) {
  return quantity.boxes === 0 && quantity.units === 0;
}

function normalizeQuantityForLocalDestination(quantity, item, toLocation) {
  if (!toLocation?.isLocal || quantity.boxes === 0) {
    return quantity;
  }

  const unitsPerBox = Number(item?.unitsPerBox);
  if (!Number.isFinite(unitsPerBox) || unitsPerBox <= 0) {
    throw new HttpError(400, 'Hay que cargar unidades por caja para este artículo antes de enviarlo a una ubicación local');
  }

  return {
    boxes: 0,
    units: quantity.units + (quantity.boxes * unitsPerBox)
  };
}

async function findItemOrThrow(itemId) {
  if (!mongoose.Types.ObjectId.isValid(itemId)) {
    throw new HttpError(404, 'Artículo no encontrado');
  }
  const item = await Item.findOne({ _id: itemId, deletedAt: null });
  if (!item) {
    throw new HttpError(404, 'Artículo no encontrado');
  }
  return item;
}

async function ensureLocationExists(locationId, { allowedTypes = null, invalidTypeMessage = 'La ubicación seleccionada no es válida para esta operación' } = {}) {
  if (!mongoose.Types.ObjectId.isValid(locationId)) {
    throw new HttpError(404, 'Ubicación no encontrada');
  }
  const location = await Location.findById(locationId);
  if (!location) {
    throw new HttpError(404, 'Ubicación no encontrada');
  }
  if (location.status === 'inactive') {
    throw new HttpError(400, 'La ubicación está inactiva');
  }
  if (Array.isArray(allowedTypes) && allowedTypes.length > 0 && !allowedTypes.includes(location.type)) {
    throw new HttpError(400, invalidTypeMessage);
  }
  return location;
}

function adjustItemStock(item, locationId, delta) {
  if (!item.stock) {
    item.stock = {};
  }
  let stockMap;
  if (item.stock instanceof Map) {
    stockMap = item.stock;
  } else {
    stockMap = new Map(Object.entries(item.stock || {}));
    item.stock = stockMap;
  }
  const current = normalizeStoredQuantity(stockMap.get(locationId));
  const updated = combineQuantities(current, delta, 'Stock insuficiente en la ubicación seleccionada');
  if (isZeroQuantity(updated)) {
    stockMap.delete(locationId);
  } else {
    stockMap.set(locationId, updated);
  }
  item.markModified('stock');
}

function sanitizeMetadata(metadata = {}) {
  return Object.entries(metadata).reduce((acc, [key, value]) => {
    if (value === undefined || value === null) {
      return acc;
    }
    acc[key] = String(value);
    return acc;
  }, {});
}

async function addMovementLog(movementRequestId, action, actorUserId, metadata = {}) {
  await MovementLog.create({
    movementRequest: movementRequestId,
    action,
    actor: actorUserId,
    timestamp: new Date(),
    metadata: sanitizeMetadata(metadata)
  });
}

function inferMovementType(fromLocation, toLocation) {
  if (fromLocation?.type === 'externalOrigin') {
    return 'ingress';
  }
  if (toLocation?.type === 'external' || toLocation?.isLocal) {
    return 'egress';
  }
  return 'transfer';
}

async function executeMovement(request, actorUserId, metadata = {}) {
  const item = await findItemOrThrow(request.item);
  const beforeBoxes = captureBoxStock(item.stock);
  const quantity = normalizeStoredQuantity(request.quantity);

  const fromLocationId = request.fromLocation?.toString();
  const toLocationId = request.toLocation?.toString();
  if (!fromLocationId || !toLocationId) {
    throw new HttpError(400, 'Los movimientos requieren ubicaciones de origen y destino válidas');
  }

  const [fromLocation, toLocation] = await Promise.all([
    ensureLocationExists(fromLocationId),
    ensureLocationExists(toLocationId)
  ]);

  const movementType = inferMovementType(fromLocation, toLocation);
  const destinationQuantity = normalizeQuantityForLocalDestination(quantity, item, toLocation);

  // Actualizar el tipo almacenado en caso de que se haya guardado incorrectamente
  request.type = movementType;

  if (fromLocation.type !== 'externalOrigin') {
    adjustItemStock(item, fromLocationId, negateQuantity(quantity));
  }

  if (toLocation.type !== 'external') {
    adjustItemStock(item, toLocationId, destinationQuantity);
  }
  await updateBoxStockSince(item, beforeBoxes);
  await item.save();

  request.status = 'executed';
  if (!request.approvedBy) {
    request.approvedBy = actorUserId;
  }
  if (!request.approvedAt) {
    request.approvedAt = new Date();
  }
  request.executedAt = new Date();
  await request.save();
  await addMovementLog(request.id, 'executed', actorUserId, metadata);
}

async function validateMovementPayload(payload) {
  if (!payload.itemId) {
    throw new HttpError(400, 'Debe indicarse itemId');
  }

  if (payload.type && payload.type !== 'transfer') {
    throw new HttpError(400, 'No es necesario indicar el tipo de movimiento');
  }

  const inputQuantity = normalizeQuantityInput(payload.quantity, { fieldName: 'Cantidad' });
  const item = await findItemOrThrow(payload.itemId);

  const fromLocationId = payload.fromLocation || payload.fromDeposit;
  const toLocationId = payload.toLocation || payload.toDeposit;

  if (!fromLocationId) {
    throw new HttpError(400, 'Debe indicarse la ubicación de origen');
  }
  if (!toLocationId) {
    throw new HttpError(400, 'Debe indicarse la ubicación de destino');
  }
  if (fromLocationId === toLocationId) {
    throw new HttpError(400, 'La ubicación de origen y destino no pueden ser la misma');
  }

  const [fromLocation, toLocation] = await Promise.all([
    ensureLocationExists(fromLocationId, {
      allowedTypes: ['warehouse', 'externalOrigin'],
      invalidTypeMessage: 'La ubicación de origen debe ser un depósito interno o un origen externo válido'
    }),
    ensureLocationExists(toLocationId, {
      allowedTypes: ['warehouse', 'external'],
      invalidTypeMessage: 'La ubicación de destino debe ser un depósito interno o un destino externo válido'
    })
  ]);

  return {
    quantity: inputQuantity,
    fromLocation,
    toLocation,
    item
  };
}

module.exports = {
  validateMovementPayload,
  executeMovement,
  addMovementLog,
  findItemOrThrow,
  ensureLocationExists,
  normalizeQuantityInput,
  normalizeQuantityForLocalDestination,
  normalizeStoredQuantity,
  inferMovementType
};
