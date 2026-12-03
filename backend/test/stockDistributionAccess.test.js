const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('../src/routes/stockDistribution');

function route(path, method) {
  return router.stack.find(layer => layer.route?.path === path && layer.route.methods[method]).route;
}

test('lectura y simulación exigen items.read, sin conceder escritura', () => {
  for (const [path, method] of [['/:scope/:id', 'get'], ['/items/:id/stock', 'get'], ['/preview', 'post']]) {
    const middleware = route(path, method).stack[0].handle;
    assert.throws(() => middleware({}, {}, () => {}), error => error.statusCode === 401);
    assert.throws(() => middleware({ user: { permissions: ['items.write'] } }, {}, () => {}), error => error.statusCode === 403);
    let continued = false;
    middleware({ user: { permissions: ['items.read'] } }, {}, () => { continued = true; });
    assert.equal(continued, true);
  }
});

test('guardar y restaurar exigen items.write y modificación de cantidades habilitada', () => {
  for (const [path, method] of [['/:scope/:id', 'put'], ['/:scope/:id/reset', 'post']]) {
    const stack = route(path, method).stack;
    assert.deepEqual(stack.map(layer => layer.name), ['permissionMiddleware', 'requireQuantityModification', 'wrapped']);
    assert.throws(() => stack[0].handle({ user: { permissions: ['items.read'] } }, {}, () => {}), error => error.statusCode === 403);
    assert.throws(() => stack[1].handle({ user: { permissions: ['items.write'], canModifyQuantities: false } }, {}, () => {}), error => error.statusCode === 403);
  }
});
