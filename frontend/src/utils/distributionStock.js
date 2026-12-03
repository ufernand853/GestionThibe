const MAX_INPUT = 1000000;
const quantityInRange = value => Number.isSafeInteger(value) && value >= 0 && value <= MAX_INPUT;

export function stockLocationLabel(location) {
  if (location.status === 'missing' || !location.type) return 'Ubicación desconocida';
  const type = location.isLocal ? 'Local' : ({ warehouse: 'Depósito', external: 'Externa', externalOrigin: 'Origen externo' }[location.type] || 'Ubicación desconocida');
  return location.status === 'inactive' ? `${type} · Inactiva` : type;
}

export function distributionStockImportError(stock, location, config) {
  if (!location.usableForSimulation || location.type !== 'warehouse' || location.isLocal || location.status !== 'active') {
    return 'Solo se pueden usar depósitos activos que no sean locales.';
  }
  if (!config) return 'Primero definí una configuración válida para simular.';
  if (!quantityInRange(location.boxes) || !quantityInRange(location.units)) {
    return 'Las cajas y unidades sueltas deben estar entre 0 y 1.000.000 para simular.';
  }
  if (config.mode !== 'manual' && location.boxes > 0) {
    if (!Number.isSafeInteger(stock.unitsPerBox) || stock.unitsPerBox <= 0) {
      return 'La ficha del artículo no tiene unidades por caja. Completala antes de usar estas cajas.';
    }
    if (stock.unitsPerBox !== config.unitsPerBox) {
      return `La ficha indica ${stock.unitsPerBox} unidades por caja y la configuración ${config.unitsPerBox}. Revisá esa diferencia antes de usar las cajas.`;
    }
  }
  return '';
}

export function stockToDistributionInputs(stock, location, config) {
  const error = distributionStockImportError(stock, location, config);
  if (error) throw new Error(error);
  const simple = config.mode === 'simple';
  const manual = config.mode === 'manual';
  return {
    closedBoxes: String(location.boxes),
    looseUnits: simple ? { [JSON.stringify(['', ''])]: String(location.units) } : {},
    manualRows: [{ color: '', size: '', units: '0', counted: false }],
    source: {
      itemId: stock.itemId,
      locationId: location.locationId,
      locationName: location.locationName,
      readAt: stock.readAt,
      boxes: location.boxes,
      looseUnits: location.units,
      unassignedUnits: simple ? 0 : location.units,
      manual
    }
  };
}
