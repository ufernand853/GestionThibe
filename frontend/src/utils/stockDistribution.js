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
