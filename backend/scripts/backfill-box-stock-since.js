const mongoose = require('mongoose');
const { connectDatabase } = require('../src/db');
const Item = require('../src/models/Item');
const Location = require('../src/models/Location');
const MovementRequest = require('../src/models/MovementRequest');
const AuditLog = require('../src/models/AuditLog');
const { reconstructBoxStockSince } = require('../src/services/boxStockHistoryService');

function parseOptions(args) {
  const options = { apply: false, unknownSince: null };
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--apply') options.apply = true;
    else if (args[i] === '--unknown-since') {
      const value = args[++i];
      const date = new Date(value);
      if (!/^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/.test(value || '') || !Number.isFinite(date.getTime()) || date > new Date()) {
        throw new Error('--unknown-since requiere una fecha ISO con hora y zona horaria, válida y no futura');
      }
      options.unknownSince = date;
    } else throw new Error(`Opción desconocida: ${args[i]}`);
  }
  return options;
}

function selectBackfillDate(item, result, options) {
  if (result.since) return { since: result.since, source: result.source };
  if (result.hasWarehouseBoxes && options.unknownSince && options.unknownSince >= new Date(item.createdAt)) {
    return { since: options.unknownSince, source: 'referencia explícita para historial desconocido' };
  }
  return { since: null, source: null };
}

async function processBatch(items, locations, options, totals) {
  const ids = items.map(item => item._id);
  const codes = items.map(item => item.code);
  const [movements, audits] = await Promise.all([
    MovementRequest.find({ item: { $in: ids }, status: 'executed' })
      .select('item status quantity fromLocation toLocation executedAt approvedAt requestedAt').lean(),
    AuditLog.find({ $or: [
      { 'details.itemId': { $in: ids.map(String) } },
      { 'details.itemId': { $in: ids } },
      { 'details.item.code': { $in: codes } },
      { 'details.before.code': { $in: codes } },
      { 'details.after.code': { $in: codes } }
    ] }).select('timestamp request details').lean()
  ]);
  for (const item of items) {
    totals.reviewed += 1;
    const result = reconstructBoxStockSince({ item, locations, movements, audits });
    const { since, source } = selectBackfillDate(item, result, options);
    if (!since) {
      totals.skipped += 1;
      console.log(`${item.code}: sin cambios (${result.reason}).`);
      continue;
    }
    totals.resolved += 1;
    if (options.apply) {
      const filter = { _id: item._id, boxStockSince: null };
      filter.updatedAt = item.updatedAt || { $exists: false };
      const update = await Item.updateOne(filter, { $set: { boxStockSince: since } }, { timestamps: false });
      if (update.modifiedCount !== 1) {
        totals.concurrent += 1;
        console.log(`${item.code}: omitido porque el artículo cambió durante la revisión.`);
        continue;
      }
      totals.updated += 1;
    }
    console.log(`${item.code}: ${since.toISOString()} (${source})${options.apply ? ' aplicado' : ' propuesto'}.`);
  }
}

async function main() {
  let options;
  try {
    options = parseOptions(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }
  const totals = { reviewed: 0, resolved: 0, skipped: 0, updated: 0, concurrent: 0 };
  try {
    await connectDatabase();
    const locations = await Location.find().select('_id name type isLocal').lean();
    const cursor = Item.find({ deletedAt: null, boxStockSince: null })
      .select('_id code stock createdAt updatedAt').lean().cursor();
    let batch = [];
    for await (const item of cursor) {
      batch.push(item);
      if (batch.length >= 100) {
        await processBatch(batch, locations, options, totals);
        batch = [];
      }
    }
    if (batch.length) await processBatch(batch, locations, options, totals);
    console.log(`${options.apply ? 'Aplicación' : 'Simulación sin guardar boxStockSince'} completada: ${JSON.stringify(totals)}`);
  } catch (error) {
    // Connection errors can embed database URIs. Do not print their messages/stacks.
    const code = String(error?.codeName || error?.code || error?.name || 'desconocido').replace(/[^a-zA-Z0-9_-]/g, '');
    console.error(`No se pudo completar la reconstrucción. Código: ${code}. Revisá la conexión y los registros del servidor.`);
    process.exitCode = 1;
  } finally {
    try {
      await mongoose.connection.close();
    } catch {
      console.error('No se pudo cerrar la conexión a MongoDB.');
      process.exitCode = 1;
    }
  }
}

if (require.main === module) main();

module.exports = { parseOptions, selectBackfillDate };
