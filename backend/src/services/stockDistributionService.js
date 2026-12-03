const { HttpError } = require('../utils/errors');
const Group = require('../models/Group');
const Item = require('../models/Item');
const StockDistributionRule = require('../models/StockDistributionRule');

const MAX_INPUT = 1000000;
const MAX_OUTPUT = 1000000000;
const MAX_VARIANTS = 50;
const idPattern = /^[a-f\d]{24}$/i;

function invalid(message) {
  throw new HttpError(400, message);
}

function integer(value, field, min = 0, max = MAX_INPUT) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    invalid(`${field}: ingresá un entero entre ${min} y ${max}.`);
  }
  return value;
}

function label(value, field) {
  if (value == null) return '';
  if (typeof value !== 'string' || value.trim().length > 100) {
    invalid(`${field}: usá un texto de hasta 100 caracteres.`);
  }
  return value.trim().normalize('NFC');
}

const labelKey = value => value.toLocaleLowerCase('es');
const variantKey = row => JSON.stringify([labelKey(row.color), labelKey(row.size)]);

function normalizeRows(rows, field) {
  if (!Array.isArray(rows) || rows.length > MAX_VARIANTS) {
    invalid(`${field}: se admiten hasta ${MAX_VARIANTS} combinaciones.`);
  }
  const seen = new Set();
  return rows.map(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) invalid(`Revisá las filas de ${field}.`);
    const normalized = {
      color: label(row.color, 'Color'),
      size: label(row.size, 'Talle'),
      units: integer(row.units, 'Unidades')
    };
    const key = variantKey(normalized);
    if (seen.has(key)) invalid(`La combinación ${normalized.color || 'sin color'} / ${normalized.size || 'sin talle'} está repetida.`);
    seen.add(key);
    return normalized;
  });
}

function normalizeDistributionConfig(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid('Ingresá una configuración de distribución.');
  if (!['simple', 'scale', 'manual'].includes(input.mode)) invalid('Seleccioná un modo de stock válido.');
  const config = {
    mode: input.mode,
    unitsPerBox: integer(input.unitsPerBox, 'Unidades por caja', 1),
    safetyStock: integer(input.safetyStock, 'Margen de seguridad'),
    lowStockThreshold: integer(input.lowStockThreshold, 'Umbral de stock bajo'),
    scale: normalizeRows(input.scale ?? [], 'la escala')
  };
  if (config.mode !== 'scale') {
    if (config.scale.length) invalid('La tabla de escala se usa únicamente en el modo Por escala.');
    return config;
  }
  if (!config.scale.length || !config.scale.some(row => row.color || row.size)) {
    invalid('La escala necesita al menos una combinación con color o talle.');
  }
  for (const dimension of ['color', 'size']) {
    if (config.scale.some(row => row[dimension]) && config.scale.some(row => !row[dimension])) {
      invalid(`Completá ${dimension === 'color' ? 'el color' : 'el talle'} en todas las filas, o dejalo vacío en todas.`);
    }
  }
  const total = config.scale.reduce((sum, row) => sum + row.units, 0);
  if (total !== config.unitsPerBox) invalid(`La escala suma ${total} unidades y la caja debe tener ${config.unitsPerBox}.`);
  return config;
}

function previewDistribution(input) {
  const config = normalizeDistributionConfig(input?.config);
  const closedBoxes = integer(input?.closedBoxes, 'Cajas cerradas');
  const original = input?.looseUnits ?? [];
  const loose = normalizeRows(original, 'las unidades sueltas');
  loose.forEach((row, index) => {
    if (original[index].counted !== undefined && typeof original[index].counted !== 'boolean') {
      invalid('Indicá si las unidades de cada variante están contadas.');
    }
    row.counted = original[index].counted !== false;
  });
  const looseByKey = new Map(loose.map(row => [variantKey(row), row]));
  const baseRows = config.mode === 'simple'
    ? [{ color: '', size: '', units: config.unitsPerBox }]
    : config.mode === 'scale' ? config.scale : loose;
  if (config.mode !== 'manual') {
    const validKeys = new Set(baseRows.map(variantKey));
    if (loose.some(row => !validKeys.has(variantKey(row)))) {
      invalid('Las unidades sueltas incluyen combinaciones que no pertenecen a esta configuración.');
    }
  }
  let totalUnits = 0;
  let totalAvailable = 0;
  const variants = baseRows.map(row => {
    const looseRow = looseByKey.get(variantKey(row));
    const counted = config.mode !== 'manual' || looseRow?.counted !== false;
    const closedUnits = config.mode === 'manual' ? 0 : closedBoxes * row.units;
    const looseUnits = looseRow?.counted === false ? 0 : looseRow?.units || 0;
    const quantity = integer(closedUnits + looseUnits, 'Stock calculado', 0, MAX_OUTPUT);
    const available = counted ? Math.max(0, quantity - config.safetyStock) : 0;
    totalUnits += quantity;
    totalAvailable += available;
    return {
      color: row.color,
      size: row.size,
      closedUnits,
      looseUnits,
      totalUnits: quantity,
      available,
      lowStock: available <= config.lowStockThreshold,
      counted
    };
  });
  integer(totalUnits, 'Stock total calculado', 0, MAX_OUTPUT);
  return { variants, totalUnits, totalAvailable, uncountedBoxes: config.mode === 'manual' ? closedBoxes : 0 };
}

function validateTarget(scope, id) {
  if (!['groups', 'items'].includes(scope)) invalid('El ámbito debe ser groups o items.');
  if (typeof id !== 'string' || !idPattern.test(id)) invalid('Seleccioná un grupo o artículo válido.');
  return id.toLowerCase();
}

const documentId = doc => String(doc.id || doc._id);
const targetName = (scope, target) => scope === 'groups' ? target.name : `${target.code} · ${target.description}`;

// Pure resolver: the first configured ancestor wins; a null configuration restores inheritance.
function resolveDistribution({ scope, target, groups = [], rules = [] }) {
  const targetId = documentId(target);
  const groupMap = new Map(groups.map(group => [documentId(group), group]));
  const ruleMap = new Map(rules.map(rule => [`${rule.scope}:${String(rule.targetId)}`, rule]));
  const own = ruleMap.get(`${scope}:${targetId}`);
  const ownConfig = own?.config || null;
  const sourceFor = (sourceScope, entity, rule) => ({
    config: rule.config,
    source: { scope: sourceScope, id: documentId(entity), name: targetName(sourceScope, entity) },
    revision: rule.revision
  });
  let inherited = null;
  let nextId = scope === 'groups' ? target.parent : target.group;
  const visited = new Set(scope === 'groups' ? [targetId] : []);
  while (nextId) {
    const id = String(nextId);
    if (visited.has(id)) throw new HttpError(409, 'La jerarquía de grupos contiene un ciclo. Revisá los grupos padre.');
    visited.add(id);
    const group = groupMap.get(id);
    if (!group) break;
    const rule = ruleMap.get(`groups:${id}`);
    if (!inherited && rule?.config) inherited = sourceFor('groups', group, rule);
    nextId = group.parent;
  }
  return {
    scope,
    targetId,
    targetName: targetName(scope, target),
    revision: own?.revision || 0,
    ownConfig,
    inherited,
    effective: ownConfig ? sourceFor(scope, target, own) : inherited,
    history: own?.history || []
  };
}

async function getDistributionForTarget(scope, id) {
  const targetId = validateTarget(scope, id);
  const target = scope === 'groups'
    ? await Group.findById(targetId).select('name parent').lean()
    : await Item.findOne({ _id: targetId, deletedAt: null }).select('code description group').lean();
  if (!target) throw new HttpError(404, scope === 'groups' ? 'Grupo no encontrado.' : 'Artículo no encontrado.');
  const groups = [];
  const visited = new Set(scope === 'groups' ? [targetId] : []);
  let nextId = scope === 'groups' ? target.parent : target.group;
  while (nextId) {
    const groupId = String(nextId);
    if (visited.has(groupId)) throw new HttpError(409, 'La jerarquía de grupos contiene un ciclo. Revisá los grupos padre.');
    visited.add(groupId);
    const group = await Group.findById(groupId).select('name parent').lean();
    if (!group) break;
    groups.push(group);
    nextId = group.parent;
  }
  const criteria = [{ scope, targetId }];
  if (groups.length) criteria.push({ scope: 'groups', targetId: { $in: groups.map(documentId) } });
  const rules = await StockDistributionRule.find({ $or: criteria }).lean();
  return resolveDistribution({ scope, target, groups, rules });
}

async function saveDistributionConfig({ scope, id, config, expectedRevision, by }) {
  const targetId = validateTarget(scope, id);
  integer(expectedRevision, 'Revisión esperada', 0, MAX_OUTPUT);
  const normalized = config === null ? null : normalizeDistributionConfig(config);
  const revision = expectedRevision + 1;
  const entry = { revision, config: normalized, at: new Date(), by: String(by || 'Desconocido').slice(0, 150) };
  const conflict = () => new HttpError(409, 'La configuración cambió. Volvé a cargarla antes de guardar.');
  try {
    if (expectedRevision === 0) {
      return await StockDistributionRule.create({ scope, targetId, revision, config: normalized, history: [entry] });
    }
    const saved = await StockDistributionRule.findOneAndUpdate(
      { scope, targetId, revision: expectedRevision },
      { $set: { config: normalized }, $inc: { revision: 1 }, $push: { history: entry } },
      { new: true, runValidators: true }
    );
    if (!saved) throw conflict();
    return saved;
  } catch (error) {
    if (error.code === 11000) throw conflict();
    throw error;
  }
}

module.exports = {
  normalizeDistributionConfig,
  previewDistribution,
  resolveDistribution,
  getDistributionForTarget,
  saveDistributionConfig
};
