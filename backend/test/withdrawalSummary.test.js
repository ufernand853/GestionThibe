const test = require('node:test');
const assert = require('node:assert/strict');
const { summarizeWithdrawals } = require('../src/utils/withdrawalSummary');

test('resume retiros por artículo y día uruguayo sin datos de las solicitudes', () => {
  const common = { itemId: 'product', item: { id: 'product', code: 'A', description: 'Artículo', confidential: true } };
  const summary = summarizeWithdrawals([
    { ...common, executedAt: '2026-12-15T04:00:00Z', quantity: { boxes: 1, units: 3 }, contactInfo: 'private' },
    { ...common, executedAt: '2026-12-16T02:30:00Z', quantity: { boxes: 2, units: 3 }, reason: 'private' },
    { ...common, executedAt: '2026-12-16T03:00:00Z', quantity: { boxes: 1, units: 0 } }
  ]);
  assert.deepEqual(summary, [
    { itemId: 'product', item: { id: 'product', code: 'A', description: 'Artículo' }, type: 'egress', status: 'executed', executedAt: '2026-12-16T02:30:00.000Z', quantity: { boxes: 3, units: 6 } },
    { itemId: 'product', item: { id: 'product', code: 'A', description: 'Artículo' }, type: 'egress', status: 'executed', executedAt: '2026-12-16T03:00:00.000Z', quantity: { boxes: 1, units: 0 } }
  ]);
});
