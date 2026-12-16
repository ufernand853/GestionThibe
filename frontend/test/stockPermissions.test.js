import test from 'node:test';
import assert from 'node:assert/strict';
import { canRequestStockMovement, canViewMovementRequestHistory } from '../src/utils/stockPermissions.js';

test('permite solicitar movimientos aunque la edición directa de cantidades esté deshabilitada', () => {
  assert.equal(
    canRequestStockMovement({ permissions: ['stock.request'], canModifyQuantities: false }),
    true
  );
});

test('exige el permiso de solicitud de stock', () => {
  assert.equal(canRequestStockMovement({ permissions: [], canModifyQuantities: true }), false);
  assert.equal(canRequestStockMovement(null), false);
});

test('historial mantiene el acceso administrativo y se otorga individualmente solo para depósitos', () => {
  const operator = { role: 'Operador', permissions: ['stock.request'] };
  assert.equal(canViewMovementRequestHistory(operator), false);
  assert.equal(canViewMovementRequestHistory({ ...operator, canViewDepositRequestHistory: true }), true);
  assert.equal(canViewMovementRequestHistory({ ...operator, canViewDepositRequestHistory: true }, { localSalesOnly: true }), false);
  assert.equal(canViewMovementRequestHistory({ ...operator, role: 'Vendedor', canViewDepositRequestHistory: true }), false);
  assert.equal(canViewMovementRequestHistory({ role: 'Administrador' }, { localSalesOnly: true }), true);
});
