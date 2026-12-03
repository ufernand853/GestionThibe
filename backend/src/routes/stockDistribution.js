const express = require('express');
const asyncHandler = require('../utils/asyncHandler');
const { requirePermission, requireQuantityModification } = require('../middlewares/auth');
const { recordAuditEvent } = require('../services/auditService');
const { getDistributionStock } = require('../services/distributionStockService');
const {
  getDistributionForTarget,
  normalizeDistributionConfig,
  previewDistribution,
  saveDistributionConfig
} = require('../services/stockDistributionService');

const router = express.Router();
const read = requirePermission('items.read');
const write = requirePermission('items.write');

router.post('/preview', read, asyncHandler(async (req, res) => {
  res.json(previewDistribution(req.body));
}));

router.get('/items/:id/stock', read, asyncHandler(async (req, res) => {
  res.json(await getDistributionStock(req.params.id));
}));

router.get('/:scope/:id', read, asyncHandler(async (req, res) => {
  res.json(await getDistributionForTarget(req.params.scope, req.params.id));
}));

async function save(req, res, reset) {
  const { scope, id } = req.params;
  const before = await getDistributionForTarget(scope, id);
  const config = reset ? null : normalizeDistributionConfig(req.body?.config);
  const by = req.user.username || req.user.email || req.user.id;
  const saved = await saveDistributionConfig({
    scope,
    id,
    config,
    expectedRevision: req.body?.expectedRevision,
    by
  });
  await recordAuditEvent({
    action: 'Distribución de stock',
    request: `${reset ? 'Restaurar herencia' : 'Guardar parámetros'}: ${before.targetName}`,
    user: by,
    details: { scope, targetId: id, revision: saved.revision, previousConfig: before.ownConfig, config }
  });
  res.json(await getDistributionForTarget(scope, id));
}

router.put('/:scope/:id', write, requireQuantityModification, asyncHandler(async (req, res) => {
  await save(req, res, false);
}));

router.post('/:scope/:id/reset', write, requireQuantityModification, asyncHandler(async (req, res) => {
  await save(req, res, true);
}));

module.exports = router;
