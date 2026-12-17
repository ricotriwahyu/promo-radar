#!/usr/bin/env node
// Runs the promo watcher once and prints what it found.
// Usage: node scripts/watch-once.js [kai,airasia]
// Sources still run at most once per SOURCE_INTERVAL_HOURS (runs are stored in the database).
const { createRuntime } = require('../src/server');

(async () => {
  const rt = createRuntime();
  const ids = process.argv[2] ? process.argv[2].split(',') : undefined;
  const { results, alerts } = await rt.runWatcher(ids);
  console.table(results);
  console.log(`${alerts.length} new alert(s)`);
  for (const p of rt.store.listPromos({ limit: 15 })) {
    console.log(`- [${p.source}] ${p.title}${p.code ? ` · ${p.code}` : ''}${p.discountPct ? ` · ${p.discountPct}%` : ''}${p.validUntil ? ` · s.d. ${p.validUntil}` : ''}`);
  }
  rt.db.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
