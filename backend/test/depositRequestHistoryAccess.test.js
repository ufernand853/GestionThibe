const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const config = require('../src/config');
const User = require('../src/models/User');
const MovementRequest = require('../src/models/MovementRequest');

test('permiso individual de historial: cambios solo por admin, lectura de depósitos y revocación inmediata', async t => {
  const account = (id, name, permissions) => ({
    id, username: id, role: { id: name, name, permissions }, status: 'active',
    async save() { return this; }, async populate() { return this; }
  });
  const operator = account('test-operator', 'Operador', ['stock.request']);
  const admin = account('test-admin', 'Administrador', ['stock.request', 'stock.approve', 'users.write']);
  const other = account('test-supervisor', 'Supervisor', ['stock.request', 'users.write']);
  const approver = account('test-approver', 'Supervisor', ['stock.approve']);
  const users = new Map([operator, admin, other, approver].map(u => [u.id, u]));
  t.mock.method(User, 'findById', id => {
    const result = Promise.resolve(users.get(id));
    result.populate = () => result;
    return result;
  });
  const rows = [
    { id: 'd1', source: 'request', status: 'pending' },
    { id: 'd2', source: 'request', status: 'executed' },
    { id: 'l1', source: 'localSale', status: 'executed' },
    { id: 'l2', reason: 'Venta desde Local', status: 'pending' }
  ].map((row, i) => ({
    item: { id: 'mock-item', code: 'QA' },
    requestedBy: { id: i ? 'otro' : 'test-operator', username: 'usuario', email: 'private@example.test' },
    fromLocation: { id: 'warehouse-a', name: 'Warehouse', contactInfo: 'private' },
    ...row
  }));
  const applicable = filter => rows.filter(row => (!filter.status || row.status === filter.status)
    && (!filter.$nor || !filter.$nor.some(test => Object.entries(test).every(([key, value]) => row[key] === value)))
    && (!filter.$or || filter.$or.some(test => Object.entries(test).every(([key, value]) => row[key] === value))));
  t.mock.method(MovementRequest, 'countDocuments', async filter => applicable(filter).length);
  t.mock.method(MovementRequest, 'find', filter => {
    const docs = applicable(filter);
    let offset = 0;
    let size = docs.length;
    return {
      populate() { return this; },
      sort() { return this; },
      skip(index) { offset = index; return this; },
      limit(limit) { size = limit; return this; },
      then(resolve, reject) { return Promise.resolve(docs.slice(offset, offset + size)).then(resolve, reject); }
    };
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const token = who => jwt.sign({ sub: who.id }, config.jwtSecret, { expiresIn: 120 });
  const tokens = new Map(Array.from(users.values(), who => [who, token(who)]));
  const request = (who, path, options = {}) => fetch(base + path, {
    ...options,
    headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(who ? { Authorization: `Bearer ${tokens.get(who)}` } : {}) }
  });
  const set = (who, value) => request(who, '/users/' + operator.id, {
    method: 'PUT', body: JSON.stringify({ canViewDepositRequestHistory: value })
  });
  const deposits = '/stock/requests?scope=deposits&history=true';

  assert.equal((await request(null, deposits)).status, 401);
  assert.equal((await request(operator, deposits)).status, 403);
  assert.equal((await request(operator, '/stock/requests?scope=deposits')).status, 403);
  for (const who of [operator, approver]) {
    const pending = await request(who, '/stock/requests?status=pending');
    assert.equal(pending.status, 200);
    assert.deepEqual((await pending.json()).map(row => row.id), ['d1']);
  }
  assert.equal((await set(other, true)).status, 403);
  assert.equal((await set(admin, 'true')).status, 400);
  assert.equal((await set(admin, true)).status, 200);
  let response = await request(operator, deposits);
  assert.equal(response.status, 200);
  const history = await response.json();
  assert.deepEqual(history.requests.map(row => row.id), ['d1', 'd2']);
  assert.equal(history.requests[1].requestedBy.id, 'otro');
  assert.equal(history.requests[0].requestedBy.email, undefined);
  assert.equal(history.requests[0].fromLocation.contactInfo, undefined);
  assert.equal((await (await request(operator, deposits + '&limit=200')).json()).limit, 100);
  assert.equal((await request(operator, '/stock/requests?scope=local-sales&history=true')).status, 403);
  assert.equal((await request(operator, '/stock/requests?scope=deposits&status=bad')).status, 400);
  assert.equal((await request(operator, '/stock/request/d2/resubmit', { method: 'POST' })).status, 403);
  assert.equal((await request(operator, '/stock/request/d2', { method: 'DELETE' })).status, 403);
  assert.equal((await request(operator, '/stock/approve/d2', { method: 'POST' })).status, 403);

  assert.equal((await set(admin, false)).status, 200);
  // Same access token: permission is resolved anew by the API.
  assert.equal((await request(operator, deposits)).status, 403);
  response = await request(admin, '/stock/requests?scope=local-sales&history=true');
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).map(row => row.id), ['l1', 'l2']);
});
