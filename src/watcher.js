const { BlockedError } = require('./polite-fetch');
const { sourceSummaryAlert } = require('./alerts');
const { promoDrafts } = require('./engine');

const HOUR = 60 * 60 * 1000;

/**
 * Runs one source: listing page(s), then detail pages for new promos (if the source has them).
 * Every request goes through politeFetch (robots.txt + honest UA + per-host delay).
 * Returns { status, found, newCount, alerts, message }.
 */
async function runSource(source, { store, politeFetch, cfg, force = false, now = () => Date.now(), log = () => {} }) {
  const last = store.lastRun(source.id);
  const minGap = cfg.watcher.sourceIntervalHours * HOUR;
  if (!force && last && now() - Date.parse(last.started_at) < minGap) {
    const nextAt = new Date(Date.parse(last.started_at) + minGap).toISOString();
    return { status: 'skipped', found: 0, newCount: 0, alerts: [], message: `Last run ${last.started_at}; next allowed at ${nextAt}` };
  }

  const firstRun = store.countOkRuns(source.id) === 0;
  const runId = store.startRun(source.id, new Date(now()).toISOString());
  try {
    const items = [];
    const first = await politeFetch(source.listUrl(1));
    items.push(...source.parseList(first.body, first.url));
    const pages = Math.min(source.maxPages || 1, source.parsePageCount ? source.parsePageCount(first.body) : 1);
    for (let page = 2; page <= pages; page++) {
      const res = await politeFetch(source.listUrl(page));
      items.push(...source.parseList(res.body, res.url));
    }

    // Detail pages only for promos without stored details, capped per run; the rest come next run.
    if (source.parseDetail) {
      let budget = cfg.watcher.maxDetailPages;
      for (const item of items) {
        if (!item.link) continue;
        const stored = store.hasPromo(source.id, item.externalId);
        if (stored && stored.description) {
          // Keep the details we already have instead of overwriting them with the thinner list card.
          for (const k of ['description', 'terms', 'code', 'discountPct', 'discountAmountIdr', 'discountText', 'minSpendIdr', 'validFrom', 'paymentMethods']) {
            if (item[k] == null && stored[k] != null) item[k] = stored[k];
          }
          continue;
        }
        if (budget <= 0) continue;
        budget--;
        try {
          const res = await politeFetch(item.link);
          const detail = source.parseDetail(res.body);
          for (const [k, v] of Object.entries(detail)) {
            if (v !== null && v !== undefined && v !== '') item[k] = v;
          }
        } catch (error) {
          if (error instanceof BlockedError) throw error;
          log(`[${source.id}] detail ${item.link} failed: ${error.message}`);
        }
      }
    }

    if (!items.length) {
      store.finishRun(runId, { status: 'error', message: 'Page fetched but no promos parsed (layout change?)' });
      return { status: 'error', found: 0, newCount: 0, alerts: [], message: 'No promos parsed' };
    }

    const drafts = [];
    const rules = store.listRules({ enabledOnly: true });
    let newCount = 0;
    for (const item of items) {
      item.kind = item.kind || source.kind || null;
      item.bank = item.bank || source.bank || null;
      // List cards rarely say how to pay; bank sources always imply their own bank.
      const methods = new Set(item.paymentMethods || []);
      if (source.bank) methods.add(source.bank);
      item.paymentMethods = [...methods];
      const { promo, isNew } = store.upsertPromo(source.id, item);
      if (isNew) newCount++;
      drafts.push(...promoDrafts({ ...promo, source: source.id, sourceName: source.name }, { isNew, firstRun }, cfg.alerts, rules));
    }
    if (firstRun) drafts.push(sourceSummaryAlert({ source: source.id, sourceName: source.name, count: items.length, runId }));
    const alerts = store.addAlerts(drafts);
    store.finishRun(runId, { status: 'ok', found: items.length, newCount });
    log(`[${source.id}] ok: ${items.length} promos, ${newCount} new, ${alerts.length} alerts`);
    return { status: 'ok', found: items.length, newCount, alerts };
  } catch (error) {
    const status = error instanceof BlockedError ? 'blocked' : 'error';
    store.finishRun(runId, { status, message: error.message });
    log(`[${source.id}] ${status}: ${error.message}`);
    return { status, found: 0, newCount: 0, alerts: [], message: error.message };
  }
}

/** Runs sources one after another (never in parallel). */
async function runAll(sources, deps) {
  const results = {};
  const alerts = [];
  for (const source of sources) {
    const r = await runSource(source, deps);
    results[source.id] = { status: r.status, found: r.found, newCount: r.newCount, message: r.message };
    alerts.push(...r.alerts);
  }
  return { results, alerts };
}

module.exports = { runSource, runAll };
