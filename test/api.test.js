const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { openDb } = require('../src/db');
const { createStore } = require('../src/store');
const { createApp } = require('../src/app');
const { loadConfig } = require('../src/config');
const demo = require('../src/providers/demo');

function setup() {
  const store = createStore(openDb(':memory:'));
  const cfg = loadConfig({});
  let runs = 0;
  const app = createApp({
    store, cfg, provider: demo, notifier: { channels: [], notify: async () => {} },
    runWatcher: async () => (runs++, { results: { kai: { status: 'ok', found: 0, newCount: 0 } }, alerts: [] }),
  });
  return { app, store, runs: () => runs };
}

const priceMsg = (priceIdr, extra = {}) => ({
  type: 'promo-radar/price', site: 'skyscanner', url: 'https://www.skyscanner.co.id/transport/flights/cgk/dps/270110/',
  origin: 'CGK', destination: 'DPS', departDate: '2027-01-10', prices: [{ priceIdr, airline: 'Demo Air' }], ...extra,
});

test('health, security headers and static panel', async () => {
  const { app } = setup();
  const h = await request(app).get('/api/health').expect(200);
  assert.equal(h.body.ok, true);
  assert.match(h.headers['content-security-policy'], /script-src 'self'/);
  const page = await request(app).get('/').expect(200);
  assert.match(page.text, /<title>promo-radar<\/title>/);
});

test('overview reports demo provider, sources and dropped sources', async () => {
  const { app } = setup();
  const r = await request(app).get('/api/overview').expect(200);
  assert.equal(r.body.provider.isDemo, true);
  assert.deepEqual(r.body.sources.map((s) => s.id), ['kai', 'airasia', 'bca', 'danamon', 'swissbelhotel']);
  assert.ok(r.body.dropped.some((d) => d.id === 'traveloka'));
  assert.match(r.body.watcher.userAgent, /^promo-radar\//);
});

test('promos list, search filter and RSS feed', async () => {
  const { app, store } = setup();
  store.upsertPromo('kai', { externalId: '/promo/a', title: 'Diskon 20% Hotel', code: 'KAI20', discountPct: 20, validUntil: '2099-01-01', link: 'https://www.kai.id/promo/a' });
  store.upsertPromo('kai', { externalId: '/promo/old', title: 'Expired promo', validUntil: '2020-01-01' });
  const all = await request(app).get('/api/promos').expect(200);
  assert.deepEqual(all.body.map((p) => p.title), ['Diskon 20% Hotel']);
  assert.equal((await request(app).get('/api/promos?all=1')).body.length, 2);
  assert.equal((await request(app).get('/api/promos?q=hotel')).body.length, 1);
  assert.equal((await request(app).get('/api/promos?minDiscount=30')).body.length, 0);
  const rss = await request(app).get('/feed/promos.xml').expect(200);
  assert.match(rss.headers['content-type'], /rss\+xml/);
  assert.match(rss.text, /<title>\[kai\] Diskon 20% Hotel<\/title>/);
  assert.match(rss.text, /Kode: KAI20/);
});

test('POST /api/prices validates, stores, dedupes and raises price alerts', async () => {
  const { app, store } = setup();
  const bad = await request(app).post('/api/prices').send({ ...priceMsg(900000), site: 'nope' }).expect(400);
  assert.ok(bad.body.details.some((d) => /site/.test(d)));

  // History: 4 observations around Rp1.000.000 inserted at different times.
  for (const [i, p] of [1000000, 1010000, 990000, 1005000].entries()) {
    store.addPrice({ origin: 'CGK', destination: 'DPS', priceIdr: p, site: 'skyscanner' }, new Date(Date.now() - (i + 1) * 864e5).toISOString());
  }
  const r = await request(app).post('/api/prices').send(priceMsg(799000)).expect(201);
  assert.equal(r.body.stored, 1);
  assert.deepEqual(r.body.alerts.map((a) => a.type).sort(), ['new_low', 'price_drop']);
  // Same page reloaded in the same hour → nothing new.
  const again = await request(app).post('/api/prices').send(priceMsg(799000)).expect(201);
  assert.equal(again.body.stored, 0);

  const routes = await request(app).get('/api/routes').expect(200);
  assert.equal(routes.body[0].low, 799000);
  assert.equal(routes.body[0].median30, 1000000);
  const hist = await request(app).get('/api/routes/cgk/dps/history').expect(200);
  assert.equal(hist.body.history.length, 5);
  await request(app).get('/api/routes/CG/DPS/history').expect(400);

  const alerts = await request(app).get('/api/alerts').expect(200);
  assert.equal(alerts.body.length, 2);
  await request(app).post('/api/alerts/read').send({}).expect(200);
  assert.equal((await request(app).get('/api/alerts?unread=1')).body.length, 0);
  const feed = await request(app).get('/feed/alerts.xml').expect(200);
  assert.match(feed.text, /harga terendah baru/);
});

test('CORS is opened only for extension origins on /api/prices', async () => {
  const { app } = setup();
  const pre = await request(app).options('/api/prices').set('Origin', 'chrome-extension://abcdef').expect(204);
  assert.equal(pre.headers['access-control-allow-origin'], 'chrome-extension://abcdef');
  const web = await request(app).post('/api/prices').set('Origin', 'https://evil.example').send(priceMsg(900000));
  assert.equal(web.headers['access-control-allow-origin'], undefined);
});

test('watching a route backfills synthetic demo data; unwatch removes it', async () => {
  const { app } = setup();
  await request(app).post('/api/routes/watch').send({ origin: 'cgk', destination: 'CGK' }).expect(400);
  const r = await request(app).post('/api/routes/watch').send({ origin: 'cgk', destination: 'kno' }).expect(201);
  assert.equal(r.body.provider, 'demo');
  assert.ok(r.body.backfilled >= 28);
  const routes = await request(app).get('/api/routes').expect(200);
  assert.deepEqual(routes.body[0].kinds, ['demo']);
  await request(app).delete('/api/routes/watch/CGK/KNO').expect(204);
  await request(app).delete('/api/routes/watch/CGK/KNO').expect(404);
});

test('deep links endpoint and settings validation', async () => {
  const { app } = setup();
  const ok = await request(app).get('/api/deeplinks?origin=CGK&destination=DPS&departDate=2027-01-10').expect(200);
  assert.equal(ok.body.links.length, 6);
  await request(app).get('/api/deeplinks?origin=CGK&destination=DPS&departDate=bad').expect(400);
  await request(app).put('/api/settings').send({ alerts: { bigDiscountPct: 500 } }).expect(400);
  const s = await request(app).put('/api/settings').send({ alerts: { bigDiscountPct: 45, priceDropPct: 80 } }).expect(200);
  assert.equal(s.body.alerts.bigDiscountPct, 45);
  assert.equal((await request(app).get('/api/overview')).body.alerts.priceDropPct, 80);
});

test('manual watcher run goes through the runtime', async () => {
  const { app, runs } = setup();
  const r = await request(app).post('/api/watcher/run').send({}).expect(200);
  assert.equal(r.body.results.kai.status, 'ok');
  assert.equal(runs(), 1);
  await request(app).get('/api/nope').expect(404);
});
