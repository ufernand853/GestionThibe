const test = require('node:test');
const assert = require('node:assert/strict');
const { buildMovementScopeFilter, canAccessMovementHistory, getMovementListAccess } = require('../src/utils/movementScope');

test('separa las ventas locales de las solicitudes de depósitos', () => {
  assert.deepEqual(buildMovementScopeFilter('local-sales'), {
    $or: [{ source: 'localSale' }, { reason: 'Venta desde Local' }]
  });
  assert.deepEqual(buildMovementScopeFilter('deposits'), {
    $nor: [{ source: 'localSale' }, { reason: 'Venta desde Local' }]
  });
});

test('no altera las consultas generales existentes', () => {
  assert.deepEqual(buildMovementScopeFilter(), {});
});

test('mantiene el historial local y los accesos amplios solo para administración', () => {
  const admin = { role: 'Administrador' };
  assert.equal(canAccessMovementHistory(admin, { history: 'true' }), true);
  assert.deepEqual(getMovementListAccess(admin, { scope: 'local-sales' }), { scope: 'local-sales', mode: 'admin' });
});

test('el permiso individual solo permite historial completo de depósitos', () => {
  const operator = { role: 'Operador', permissions: ['stock.request'], canViewDepositRequestHistory: true };
  assert.deepEqual(getMovementListAccess(operator, { scope: 'deposits' }), { scope: 'deposits', mode: 'history' });
  assert.equal(getMovementListAccess(operator, { scope: 'local-sales' }), null);
  assert.equal(getMovementListAccess(operator, { scope: '', status: 'executed' }), null);
  assert.equal(getMovementListAccess({ ...operator, role: 'Vendedor' }, { scope: 'deposits' }), null);
  assert.equal(getMovementListAccess({ ...operator, permissions: [] }, { scope: 'deposits' }), null);
});

test('la cola operativa no depende del permiso de historial y nunca contiene filas históricas', () => {
  for (const permission of ['stock.request', 'stock.approve']) {
    const user = { role: 'Supervisor', permissions: [permission] };
    for (const scope of ['', 'deposits']) {
      assert.deepEqual(getMovementListAccess(user, { scope, status: 'pending' }), { scope: 'deposits', mode: 'pending' });
      assert.equal(getMovementListAccess(user, { scope }), null);
      assert.equal(getMovementListAccess(user, { scope, status: 'rejected' }), null);
      assert.equal(getMovementListAccess(user, { scope, status: 'pending', history: 'true' }), null);
    }
  }
});
