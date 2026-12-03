const labelKey = value => String(value || '').normalize('NFC').trim().toLocaleLowerCase('es');
const combinationKey = row => JSON.stringify([labelKey(row.color), labelKey(row.size)]);

// Match labels to the catalog's existing variant IDs; IDs belong to each SKU.
export function mapDistributionScale(config, variants, unitsPerBox) {
  if (config?.mode !== 'scale') {
    throw new Error(config?.mode === 'manual'
      ? 'Este artículo está en modo Manual. Cargá las unidades contadas por variante.'
      : 'La configuración seleccionada no tiene una escala de color y talle.');
  }
  if (config.unitsPerBox !== unitsPerBox) {
    throw new Error(`La regla tiene ${config.unitsPerBox} unidades por caja y el artículo tiene ${unitsPerBox}. Revisá la presentación de este lote antes de usarla.`);
  }
  const scale = new Map();
  for (const row of config.scale || []) {
    const key = combinationKey(row);
    if (scale.has(key) || !Number.isSafeInteger(row.units) || row.units < 0) {
      throw new Error('La escala guardada contiene cantidades o combinaciones inválidas.');
    }
    scale.set(key, row.units);
  }
  const seen = new Set();
  const result = {};
  for (const variant of variants) {
    const key = combinationKey(variant);
    if (seen.has(key) || !scale.has(key)) {
      throw new Error('Los colores y talles de la regla deben coincidir con todas las variantes del catálogo. Personalizá la regla para este artículo si corresponde.');
    }
    seen.add(key);
    result[variant.itemId] = scale.get(key);
  }
  if (!variants.length || seen.size !== scale.size ||
      [...scale.values()].reduce((sum, units) => sum + units, 0) !== unitsPerBox) {
    throw new Error('La escala debe cubrir todas las variantes y sumar las unidades por caja del artículo.');
  }
  return result;
}
