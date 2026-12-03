const test = require('node:test');
const assert = require('node:assert/strict');
const Item = require('../src/models/Item');
const router = require('../src/routes/items');

function matches(item, filter) {
  return Object.entries(filter).every(([field, value]) => {
    if (field === '$or') return value.some(entry => matches(item, entry));
    if (field === '$and') return value.every(entry => matches(item, entry));
    return value instanceof RegExp ? value.test(item[field]) : item[field] === value;
  });
}

test('buscar el SKU interno encuentra un artículo cuyo código y descripción son distintos', async t => {
  const item = { id: '000000000000000000000001', code: 'FY01', sku: '000488',
    description: 'Jean recto hombre', group: null, deletedAt: null };
  t.mock.method(Item, 'exists', async () => false);
  t.mock.method(Item, 'countDocuments', async filter => Number(matches(item, filter)));
  t.mock.method(Item, 'find', filter => {
    const query = { populate: () => query, sort: () => query, skip: () => query,
      limit: async () => matches(item, filter) ? [item] : [] };
    return query;
  });
  const route = router.stack.find(layer => layer.route?.path === '/' && layer.route.methods.get).route;
  const result = await new Promise((resolve, reject) => route.stack.at(-1).handle(
    { query: { search: '000488' } }, { json: resolve }, reject
  ));
  assert.equal(result.total, 1);
  assert.equal(result.items[0].code, 'FY01');
  assert.equal(result.items[0].sku, '000488');
});
