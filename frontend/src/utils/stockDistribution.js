const key = value => String(value).normalize('NFC').trim().toLocaleLowerCase('es');

export const distributionModes = { simple: 'Simple', scale: 'Por escala', manual: 'Manual' };

export function matrixFromScale(scale = []) {
  const colors = [...new Map(scale.map(row => [key(row.color), row.color])).values()];
  const sizes = [...new Map(scale.map(row => [key(row.size), row.size])).values()];
  if (!colors.length) colors.push('');
  if (!sizes.length) sizes.push('');
  return {
    colors,
    sizes,
    values: colors.map(color => sizes.map(size => String(scale.find(row =>
      key(row.color) === key(color) && key(row.size) === key(size))?.units ?? 0)))
  };
}

export function hasDistributionSuggestions(suggestions = []) {
  return suggestions.some(row => key(row.color || '') || key(row.size || ''));
}

export function detectedDistributionOptions(suggestions = []) {
  const colors = new Map();
  const sizes = new Map();
  const combinations = new Set();
  for (const row of suggestions) {
    const color = (row.color || '').trim().normalize('NFC');
    const size = (row.size || '').trim().normalize('NFC');
    if (color && !colors.has(key(color))) colors.set(key(color), color);
    if (size && !sizes.has(key(size))) sizes.set(key(size), size);
    combinations.add(JSON.stringify([key(color), key(size)]));
  }
  return { colors: [...colors.values()], sizes: [...sizes.values()], combinationCount: combinations.size };
}

export function usableDistributionUnitsPerBox(value) {
  return Number.isSafeInteger(value) && value > 0 && value <= 1000000;
}

export function initialDistributionForm(config, suggestions = [], articleUnitsPerBox = null) {
  if (config) return {
    mode: config.mode, unitsPerBox: String(config.unitsPerBox),
    safetyStock: String(config.safetyStock), lowStockThreshold: String(config.lowStockThreshold)
  };
  return {
    mode: detectedDistributionOptions(suggestions).combinationCount > 1 ? 'scale' : 'simple',
    unitsPerBox: usableDistributionUnitsPerBox(articleUnitsPerBox) ? String(articleUnitsPerBox) : '',
    safetyStock: '0', lowStockThreshold: '2'
  };
}

export function prefillDistributionUnitsPerBox(form, { hasEffectiveConfig, edited, unitsPerBox }) {
  return !hasEffectiveConfig && !edited && String(form.unitsPerBox).trim() === '' && usableDistributionUnitsPerBox(unitsPerBox)
    ? { ...form, unitsPerBox: String(unitsPerBox) } : form;
}

export function matrixFromSuggestions(suggestions = []) {
  const matrix = matrixFromScale(suggestions.map(row => ({ color: row.color || '', size: row.size || '', units: 0 })));
  if (matrix.colors.length * matrix.sizes.length > 50) throw new Error('Los colores y talles de la ficha superan las 50 combinaciones permitidas.');
  return matrix;
}

export function initialDistributionMatrix(config, suggestions = []) {
  return config?.mode === 'scale' && config.scale?.length ? matrixFromScale(config.scale) : matrixFromSuggestions(suggestions);
}

export function mergeDistributionSuggestions(matrix, suggestions = []) {
  const inferred = matrixFromSuggestions(suggestions);
  for (const axis of ['colors', 'sizes']) {
    if (new Set(matrix[axis].map(key)).size !== matrix[axis].length) {
      throw new Error('Revisá los colores o talles repetidos antes de traer los datos de la ficha.');
    }
  }
  const union = (existing, incoming) => {
    const result = [...existing];
    const keys = new Set(existing.map(key));
    for (const value of incoming) {
      if (!keys.has(key(value))) { result.push(value); keys.add(key(value)); }
    }
    return result;
  };
  const colors = union(matrix.colors, inferred.colors);
  const sizes = union(matrix.sizes, inferred.sizes);
  if (colors.length * sizes.length > 50) throw new Error('La unión de colores y talles supera las 50 combinaciones. La matriz actual se conserva.');
  const oldColors = new Map(matrix.colors.map((value, index) => [key(value), index]));
  const oldSizes = new Map(matrix.sizes.map((value, index) => [key(value), index]));
  return { colors, sizes, values: colors.map(color => sizes.map(size => {
    const i = oldColors.get(key(color));
    const j = oldSizes.get(key(size));
    return i !== undefined && j !== undefined ? matrix.values[i][j] : '0';
  })) };
}

export function matrixToScale(matrix) {
  return matrix.colors.flatMap((color, i) => matrix.sizes.map((size, j) => ({
    color: color.trim().normalize('NFC'), size: size.trim().normalize('NFC'), units: Number(matrix.values[i][j])
  })));
}

export function buildDistributionConfig(form, matrix) {
  return {
    mode: form.mode,
    unitsPerBox: Number(form.unitsPerBox),
    safetyStock: Number(form.safetyStock),
    lowStockThreshold: Number(form.lowStockThreshold),
    scale: form.mode === 'scale' ? matrixToScale(matrix) : []
  };
}

export function distributionFormError(form, matrix) {
  for (const [field, label, min] of [
    ['unitsPerBox', 'Las unidades por caja', 1], ['safetyStock', 'El margen de seguridad', 0],
    ['lowStockThreshold', 'El umbral de alerta', 0]
  ]) {
    const value = Number(form[field]);
    if (String(form[field]).trim() === '' || !Number.isSafeInteger(value) || value < min || value > 1000000) {
      return `${label} deben ser un entero entre ${min} y 1.000.000.`;
    }
  }
  if (form.mode !== 'scale') return '';
  if (matrix.colors.length * matrix.sizes.length > 50) return 'La escala admite hasta 50 combinaciones.';
  for (const [axis, label] of [[matrix.colors, 'colores'], [matrix.sizes, 'talles']]) {
    if (axis.some(value => value.trim().length > 100)) return `Los ${label} admiten hasta 100 caracteres.`;
    if (new Set(axis.map(key)).size !== axis.length) return `Hay ${label} repetidos.`;
    if (axis.length > 1 && axis.some(value => !value.trim())) return `Completá todos los ${label} o usá una sola opción sin nombre.`;
  }
  if (!matrix.colors.some(value => value.trim()) && !matrix.sizes.some(value => value.trim())) {
    return 'Ingresá al menos un color o un talle para la escala.';
  }
  if (matrix.values.flat().some(value => String(value).trim() === '' ||
    !Number.isSafeInteger(Number(value)) || Number(value) < 0 || Number(value) > 1000000)) {
    return 'Las cantidades de la escala deben ser enteros entre 0 y 1.000.000.';
  }
  const total = matrix.values.flat().reduce((sum, value) => sum + Number(value), 0);
  if (total !== Number(form.unitsPerBox)) return `La escala suma ${total}; debe sumar ${form.unitsPerBox} unidades por caja.`;
  return '';
}
