const LOCAL_SALE_REASON = 'Venta desde Local';

function buildMovementScopeFilter(scope) {
  if (scope === 'local-sales') {
    return { $or: [{ source: 'localSale' }, { reason: LOCAL_SALE_REASON }] };
  }
  if (scope === 'deposits') {
    return { $nor: [{ source: 'localSale' }, { reason: LOCAL_SALE_REASON }] };
  }
  return {};
}

function canAccessMovementHistory(user, { scope } = {}) {
  if (user?.role === 'Administrador') return true;
  return scope === 'deposits'
    && user?.role !== 'Vendedor'
    && user?.canViewDepositRequestHistory === true
    && Array.isArray(user?.permissions)
    && user.permissions.includes('stock.request');
}

function getMovementListAccess(user, { history, scope = '', status } = {}) {
  if (user?.role === 'Administrador') return { mode: 'admin', scope };
  const permissions = Array.isArray(user?.permissions) ? user.permissions : [];
  if (!user?.role || user.role === 'Vendedor' || !permissions.some(value => ['stock.request', 'stock.approve'].includes(value))) {
    return null;
  }
  // An explicit pending queue is operational data. The narrow status filter is mandatory,
  // and an omitted or malformed history marker can never authorize historical rows.
  if ((scope === '' || scope === 'deposits') && status === 'pending' && history !== 'true') {
    return { mode: 'pending', scope: 'deposits' };
  }
  if (canAccessMovementHistory(user, { scope })) return { mode: 'history', scope: 'deposits' };
  return null;
}

module.exports = { buildMovementScopeFilter, canAccessMovementHistory, getMovementListAccess, LOCAL_SALE_REASON };
