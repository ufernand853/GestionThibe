const test = require('node:test');
const assert = require('node:assert/strict');
const { reconstructBoxStockSince } = require('../src/services/boxStockHistoryService');
const { parseOptions, selectBackfillDate } = require('../scripts/backfill-box-stock-since');

const locations = [
  { _id: 'warehouse', name: 'Depósito', type: 'warehouse', isLocal: false },
  { _id: 'other', name: 'Otro depósito', type: 'warehouse', isLocal: false },
  { _id: 'local', name: 'Local', type: 'warehouse', isLocal: true },
  { _id: 'supplier', name: 'Proveedor', type: 'externalOrigin' },
  { _id: 'external', name: 'Cliente', type: 'external' }
];
const now = new Date('2026-12-08T15:00:00Z');
const base = { _id: 'item', code: 'A', createdAt: '2026-01-01T12:00:00Z' };
const item = boxes => ({ ...base, stock: { warehouse: { boxes, units: 0 } } });
const movement = (at, from, to, boxes, changes = {}) => ({
  item: 'item', status: 'executed', executedAt: at, fromLocation: from, toLocation: to,
  quantity: { boxes, units: 0 }, ...changes
});
const stock = boxes => boxes ? [{ ubicacion: 'Depósito', boxes, units: 0 }] : [];
const creation = boxes => ({
  timestamp: base.createdAt, request: 'Alta de artículo: A - Artículo',
  details: { item: { code: base.code, stock: stock(boxes) } }
});
const change = (at, before, after) => ({
  timestamp: at, details: { item: { code: 'A' }, changes: { stock: { before: stock(before), after: stock(after) } } }
});
const run = (changes = {}) => reconstructBoxStockSince({ item: item(5), locations, now, ...changes });

test('recupera la reposición reciente sin contar los meses agotado', () => {
  const result = run({ audits: [creation(10)], movements: [
    movement('2026-12-07T12:00:00Z', 'supplier', 'warehouse', 5),
    movement('2026-09-01T12:00:00Z', 'warehouse', 'external', 10)
  ] });
  assert.equal(result.since.toISOString(), '2026-12-07T12:00:00.000Z');
});

test('agregar cajas con saldo positivo no reemplaza la fecha de reposición', () => {
  const result = run({ audits: [creation(0)], movements: [
    movement('2026-12-07T12:00:00Z', 'supplier', 'warehouse', 2),
    movement('2026-11-01T12:00:00Z', 'supplier', 'warehouse', 3)
  ] });
  assert.equal(result.since.toISOString(), '2026-11-01T12:00:00.000Z');
});

test('transferencias entre depósitos y cantidades solo en unidades no reinician el período', () => {
  const result = run({
    item: { ...base, stock: new Map([['other', { boxes: 5 }]]) },
    audits: [creation(0)],
    movements: [
      movement('2026-12-07T12:00:00Z', 'warehouse', 'other', 5),
      movement('2026-12-06T12:00:00Z', 'supplier', 'warehouse', 0, { quantity: { units: 3 } }),
      movement('2026-11-01T12:00:00Z', 'supplier', 'warehouse', 5)
    ]
  });
  assert.equal(result.since.toISOString(), '2026-11-01T12:00:00.000Z');
});

test('la reposición manual auditada puede establecer la fecha sin movimiento', () => {
  const result = run({ audits: [change('2026-12-07T12:00:00Z', 0, 5)] });
  assert.equal(result.since.toISOString(), '2026-12-07T12:00:00.000Z');
  assert.equal(result.source, 'audit');
});

test('combina un recuento con retiros y entradas anteriores', () => {
  const result = run({
    movements: [
      movement('2026-12-07T12:00:00Z', 'warehouse', 'external', 1),
      movement('2026-11-01T12:00:00Z', 'supplier', 'warehouse', 4)
    ],
    audits: [creation(0), {
      timestamp: '2026-12-01T12:00:00Z',
      details: { itemId: 'item', before: { stock: stock(4) }, after: { stock: stock(6) } }
    }]
  });
  assert.equal(result.since.toISOString(), '2026-11-01T12:00:00.000Z');
});

test('las cajas enviadas a locales dejan de contar en depósitos', () => {
  const result = run({
    item: { ...base, stock: { warehouse: { boxes: 5 }, local: { units: 200 } } },
    audits: [creation(0)],
    movements: [
      movement('2026-12-07T12:00:00Z', 'warehouse', 'local', 2),
      movement('2026-11-01T12:00:00Z', 'supplier', 'warehouse', 7)
    ]
  });
  assert.equal(result.since.toISOString(), '2026-11-01T12:00:00.000Z');
});

test('reconoce un alta con stock y no usa cambios de descripción como reposición', () => {
  const result = run({ audits: [
    { timestamp: '2026-12-07T12:00:00Z', details: { item: { code: 'A', stock: stock(5) }, changes: { description: { before: 'Vieja', after: 'Nueva' } } } },
    { timestamp: base.createdAt, request: 'Alta de artículo: A - Artículo', details: { item: { code: 'A', stock: stock(5) } } }
  ] });
  assert.equal(result.since.toISOString(), '2026-01-01T12:00:00.000Z');
});

test('no deduce fechas con nombres de ubicación ambiguos o renombrados', () => {
  const result = run({
    locations: [...locations, { _id: 'duplicate', name: 'Depósito', type: 'warehouse', isLocal: false }],
    audits: [change('2026-12-07T12:00:00Z', 0, 5)]
  });
  assert.equal(result.since, null);
  assert.match(result.reason, /ambiguas/);
  assert.equal(run({ locations: locations.map(location => ({ ...location, name: `Nuevo ${location.name}` })), audits: [change('2026-12-07T12:00:00Z', 0, 5)] }).since, null);
});

test('no inventa fecha con historial incompleto, inconsistente o futuro', () => {
  assert.equal(run().since, null);
  assert.equal(run({ movements: [movement('2026-12-07T12:00:00Z', 'supplier', 'warehouse', 9)] }).since, null);
  assert.equal(run({ audits: [change('2026-12-07T12:00:00Z', 0, 9)] }).since, null);
  assert.equal(run({ audits: [change('2027-01-01T12:00:00Z', 0, 5)] }).since, null);
});

test('descarta solicitudes pendientes, otros artículos y cajas de locales', () => {
  const result = run({
    item: { ...base, stock: { local: { boxes: 5 } } },
    movements: [movement('2026-12-07T12:00:00Z', 'supplier', 'warehouse', 5, { status: 'pending' })]
  });
  assert.equal(result.since, null);
  assert.match(result.reason, /sin cajas/);
  const known = run({
    movements: [
      movement('2026-12-07T12:00:00Z', 'supplier', 'warehouse', 99, { item: 'another' }),
      movement('2026-11-01T12:00:00Z', 'supplier', 'warehouse', 5)
    ],
    audits: [creation(0), { timestamp: '2026-12-07T12:00:00Z', details: { itemId: 'another', changes: { stock: { before: [], after: stock(99) } } } }]
  });
  assert.equal(known.since.toISOString(), '2026-11-01T12:00:00.000Z');
});

test('rechaza el orden desconocido de cambios simultáneos', () => {
  const result = run({ movements: [
    movement('2026-12-07T12:00:00Z', 'supplier', 'warehouse', 2),
    movement('2026-12-07T12:00:00Z', 'supplier', 'warehouse', 3)
  ] });
  assert.equal(result.since, null);
  assert.match(result.reason, /simultáneos/);
});

test('un código reutilizado no toma la fecha de un artículo eliminado anteriormente', () => {
  const oldCreation = {
    timestamp: '2024-01-01T12:00:00Z', request: 'Alta de artículo: A - Anterior',
    details: { item: { code: 'A', stock: stock(5) } }
  };
  const result = run({ audits: [oldCreation] });
  assert.equal(result.since, null);
  const known = run({ audits: [oldCreation, change('2026-11-01T12:00:00Z', 0, 5)] });
  assert.equal(known.since.toISOString(), '2026-11-01T12:00:00.000Z');
});

test('la referencia explícita exige cajas actuales conocidas y fecha posterior al alta', () => {
  const options = { unknownSince: new Date('2026-12-01T12:00:00Z') };
  const knownStock = item(5);
  assert.equal(selectBackfillDate(knownStock, run(), options).since, options.unknownSince);
  assert.equal(selectBackfillDate(knownStock, run(), { unknownSince: null }).since, null);
  assert.equal(selectBackfillDate(knownStock, run(), {
    unknownSince: new Date('2025-12-01T12:00:00Z')
  }).since, null);
  for (const stock of [{ missing: { boxes: 5 } }, { warehouse: { boxes: 0 } }]) {
    const currentItem = { ...base, stock };
    const result = run({ item: currentItem });
    assert.equal(selectBackfillDate(currentItem, result, options).since, null);
  }
});

test('una referencia explícita nunca reemplaza una fecha reconstruida', () => {
  const result = run({
    audits: [creation(0)],
    movements: [movement('2026-11-01T12:00:00Z', 'supplier', 'warehouse', 5)]
  });
  assert.equal(selectBackfillDate(item(5), result, {
    unknownSince: new Date('2026-12-01T12:00:00Z')
  }).since.toISOString(), '2026-11-01T12:00:00.000Z');
});

test('un ingreso igual al saldo actual no prueba agotamiento sin una auditoría anterior', () => {
  const result = run({ movements: [movement('2026-12-07T12:00:00Z', 'supplier', 'warehouse', 5)] });
  assert.equal(result.since, null);
  assert.match(result.reason, /auditoría anterior/);
});

test('no reinicia el plazo cuando el ingreso candidato contradice un saldo anterior auditado', () => {
  const result = run({
    audits: [creation(100)],
    movements: [
      movement('2026-12-07T12:00:00Z', 'supplier', 'warehouse', 5),
      movement('2026-02-26T12:00:00Z', 'warehouse', 'external', 95)
    ]
  });
  assert.equal(result.since, null);
  assert.match(result.reason, /no coincide con la auditoría/);
});

test('confirma la reposición por movimiento cuando el agotamiento coincide con un saldo auditado', () => {
  const result = run({
    audits: [creation(100)],
    movements: [
      movement('2026-12-07T12:00:00Z', 'supplier', 'warehouse', 5),
      movement('2026-02-26T12:00:00Z', 'warehouse', 'external', 100)
    ]
  });
  assert.equal(result.since.toISOString(), '2026-12-07T12:00:00.000Z');
  assert.equal(result.source, 'movement');
});

test('varios ciclos antes del ancla conservan la última reposición comprobada', () => {
  const result = run({
    audits: [creation(100)],
    movements: [
      movement('2026-12-07T12:00:00Z', 'supplier', 'warehouse', 5),
      movement('2026-07-01T12:00:00Z', 'warehouse', 'external', 5),
      movement('2026-06-01T12:00:00Z', 'supplier', 'warehouse', 5),
      movement('2026-02-26T12:00:00Z', 'warehouse', 'external', 100)
    ]
  });
  assert.equal(result.since.toISOString(), '2026-12-07T12:00:00.000Z');
});

test('las opciones requieren una fecha explícita con zona horaria y simulan por defecto', () => {
  assert.deepEqual(parseOptions([]), { apply: false, unknownSince: null });
  assert.equal(parseOptions(['--apply']).apply, true);
  assert.equal(parseOptions(['--unknown-since', '2000-01-01T12:00:00-03:00'])
    .unknownSince.toISOString(), '2000-01-01T15:00:00.000Z');
  for (const value of [undefined, '2000-01-01T12:00:00', 'incorrecta', '2999-01-01T00:00:00Z']) {
    assert.throws(() => parseOptions(['--unknown-since', value]), /fecha ISO/);
  }
  assert.throws(() => parseOptions(['--otra-opcion']), /Opción desconocida/);
});

test('ST0402 y ST0403 confirman la reposición de noviembre con snapshots vacíos de mayo y agosto', () => {
  for (const code of ['ST0402', 'ST0403']) {
    const result = run({
      item: { ...item(5), code, createdAt: '2026-01-08T12:00:00Z' },
      movements: [
        movement('2026-01-09T12:00:00Z', 'supplier', 'warehouse', 6),
        movement('2026-02-26T12:00:00Z', 'warehouse', 'external', 6),
        movement('2026-11-11T12:00:00Z', 'supplier', 'warehouse', 5)
      ],
      audits: ['2026-05-18T12:00:00Z', '2026-08-17T12:00:00Z'].map(timestamp => ({
        timestamp, request: `Actualización de artículo: ${code}`,
        details: {
          item: { code, stock: [] },
          changes: { description: { before: 'Anterior', after: 'Actualizada' } }
        }
      }))
    });
    assert.equal(result.since.toISOString(), '2026-11-11T12:00:00.000Z', code);
    assert.equal(result.source, 'movement');
  }
});

test('un snapshot positivo de una edición posterior no reinicia una reposición ya comprobada', () => {
  const result = run({
    movements: [movement('2026-11-11T12:00:00Z', 'supplier', 'warehouse', 5)],
    audits: [creation(0), {
      timestamp: '2026-12-01T12:00:00Z',
      details: { item: { code: 'A', stock: stock(5) }, changes: { description: { before: 'A', after: 'B' } } }
    }]
  });
  assert.equal(result.since.toISOString(), '2026-11-11T12:00:00.000Z');
});

test('un snapshot ausente o nulo no confirma un agotamiento previo', () => {
  for (const snapshot of [{ code: 'A' }, { code: 'A', stock: null }]) {
    const result = run({
      movements: [movement('2026-11-11T12:00:00Z', 'supplier', 'warehouse', 5)],
      audits: [{ timestamp: '2026-08-17T12:00:00Z', details: { item: snapshot } }]
    });
    assert.equal(result.since, null);
    assert.match(result.reason, /auditoría anterior/);
  }
});

test('un recuento con stock vacío sin cambios funciona como ancla y no como reposición', () => {
  const result = run({
    movements: [movement('2026-11-11T12:00:00Z', 'supplier', 'warehouse', 5)],
    audits: [{
      timestamp: '2026-08-17T12:00:00Z',
      details: { itemId: 'item', before: { stock: [] }, after: { stock: [] } }
    }]
  });
  assert.equal(result.since.toISOString(), '2026-11-11T12:00:00.000Z');
  assert.equal(result.source, 'movement');
});

test('un snapshot positivo que contradice el saldo anterior mantiene la fecha desconocida', () => {
  const result = run({
    movements: [movement('2026-11-11T12:00:00Z', 'supplier', 'warehouse', 5)],
    audits: [{
      timestamp: '2026-08-17T12:00:00Z',
      details: { item: { code: 'A', stock: stock(1) }, changes: { description: { before: 'A', after: 'B' } } }
    }]
  });
  assert.equal(result.since, null);
  assert.match(result.reason, /no coincide con la auditoría/);
});
