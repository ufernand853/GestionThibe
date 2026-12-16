const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Montevideo', year: 'numeric', month: '2-digit', day: '2-digit'
});

function summarizeWithdrawals(rows) {
  const groups = new Map();
  for (const row of rows) {
    const time = row.executedAt ? new Date(row.executedAt).getTime() : NaN;
    if (!row.itemId || !Number.isFinite(time)) continue;
    const day = dayFormatter.format(time);
    const key = `${row.itemId}:${day}`;
    let summary = groups.get(key);
    if (!summary) {
      summary = {
        itemId: row.itemId,
        item: { id: row.itemId, code: row.item?.code, description: row.item?.description },
        type: 'egress', status: 'executed', executedAt: new Date(time).toISOString(),
        quantity: { boxes: 0, units: 0 }
      };
      groups.set(key, summary);
    }
    summary.quantity.boxes += Number(row.quantity?.boxes) || 0;
    summary.quantity.units += Number(row.quantity?.units) || 0;
    if (time > new Date(summary.executedAt).getTime()) summary.executedAt = new Date(time).toISOString();
  }
  return Array.from(groups.values());
}

module.exports = { summarizeWithdrawals };
