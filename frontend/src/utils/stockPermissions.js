export function canRequestStockMovement(user) {
  return Array.isArray(user?.permissions) && user.permissions.includes('stock.request');
}

export function canViewMovementRequestHistory(user, { localSalesOnly = false } = {}) {
  if (user?.role === 'Administrador') return true;
  return !localSalesOnly && user?.role !== 'Vendedor'
    && user?.canViewDepositRequestHistory === true && canRequestStockMovement(user);
}
