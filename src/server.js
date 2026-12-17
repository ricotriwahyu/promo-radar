const { loadConfig } = require('./config');
const { openDb } = require('./db');
const { createStore } = require('./store');
const { createApp, alertConfig } = require('./app');
const { createPoliteFetch } = require('./polite-fetch');
const { getSources, SOURCES } = require('./sources');
const { isLoopback } = require('./auth');
const { runAll } = require('./watcher');
const { selectProvider, pollRoute } = require('./providers');
const { createNotifier } = require('./notify');
const { createDispatcher } = require('./dispatch');
const { checkExpiry } = require('./engine');

const HOUR = 60 * 60 * 1000;

function createRuntime(cfg = loadConfig()) {
  const db = openDb(cfg.dbPath);
  const store = createStore(db);
  store.backfillSourceMeta(SOURCES);
  const provider = selectProvider(cfg);
  const notifier = createNotifier(cfg);
  const dispatcher = createDispatcher({ store, notifier });
  const politeFetch = createPoliteFetch({ userAgent: cfg.userAgent, hostDelayMs: cfg.watcher.hostDelayMs });
  const log = (msg) => console.log(`${new Date().toISOString()} ${msg}`);

  let running = null;
  async function runWatcher(ids = cfg.watcher.sources) {
    // One run at a time: a second click waits for the first instead of doubling requests.
    if (running) return running;
    running = (async () => {
      const effective = { ...cfg, alerts: alertConfig(cfg, store) };
      const result = await runAll(getSources(ids.filter((id) => cfg.watcher.sources.includes(id))), { store, politeFetch, cfg: effective, log });
      await dispatcher.dispatch(result.alerts);
      return result;
    })();
    try {
      return await running;
    } finally {
      running = null;
    }
  }

  async function pollProvider() {
    if (!provider.isActive()) return;
    const effective = { ...cfg, alerts: alertConfig(cfg, store) };
    for (const r of store.listWatched()) {
      try {
        const { alerts } = await pollRoute(provider, { store, cfg: effective, origin: r.origin, destination: r.destination });
        await dispatcher.dispatch(alerts);
      } catch (error) {
        log(`[provider] ${r.origin}-${r.destination}: ${error.message}`);
      }
    }
  }

  /** Every few minutes: expiry reminders for saved promos, then any queued (quiet hours / digest) notifications. */
  async function housekeeping() {
    try {
      await dispatcher.dispatch(checkExpiry(store, alertConfig(cfg, store)));
      await dispatcher.flush();
    } catch (error) {
      log(`[housekeeping] ${error.message}`);
    }
  }

  const app = createApp({ store, cfg, provider, notifier, dispatcher, runWatcher });
  return { cfg, db, store, provider, notifier, dispatcher, app, runWatcher, pollProvider, housekeeping, log };
}

if (require.main === module) {
  const rt = createRuntime();
  const { cfg, log } = rt;
  if (!isLoopback(cfg.host) && !cfg.panelPassword) {
    log(`Refusing to listen on ${cfg.host} without PANEL_PASSWORD: the panel would be open to anyone who can reach it.`);
    process.exit(1);
  }
  rt.app.listen(cfg.port, cfg.host, () => {
    log(`promo-radar on http://${cfg.host}:${cfg.port} · provider: ${rt.provider.label} · notify: ${rt.notifier.channels.join(', ') || 'panel only'}`);
  });
  if (cfg.watcher.enabled) {
    // Check every 30 minutes; each source still runs at most once per SOURCE_INTERVAL_HOURS.
    const tick = () => rt.runWatcher().catch((e) => log(`[watcher] ${e.message}`));
    setTimeout(tick, 5000);
    setInterval(tick, 30 * 60 * 1000).unref();
  }
  setInterval(() => rt.pollProvider(), cfg.provider.pollHours * HOUR).unref();
  setTimeout(() => rt.housekeeping(), 10000);
  setInterval(() => rt.housekeeping(), 5 * 60 * 1000).unref();
}

module.exports = { createRuntime };
