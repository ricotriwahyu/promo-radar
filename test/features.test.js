const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const request = require('supertest');
const { openDb } = require('../src/db');
const { createStore } = require('../src/store');
const { createApp } = require('../src/app');
const { loadConfig } = require('../src/config');
const none = require('../src/providers/none');
const { promoMatchesRule, priceMatchesRule, expiryAlerts, targetPriceAlert } = require('../src/alerts');
const { recordPrice, checkExpiry } = require('../src/engine');
const { createDispatcher, isQuiet, localClock } = require('../src/dispatch');
const { cell, toCsv, COLUMNS } = require('../src/export');
const { validateRule, validateWatch, validateNotify } = require('../src/validate-input');

const iso = (offsetDays) => new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);
const acfg = () => loadConfig({}).alerts;

function seedPromos(store) {
  const base = { link: 'https://example.test/p', description: 'Contoh', image: null };
  store.upsertPromo('bca', { ...base, externalId: 'a', title: 'Hotel Bali diskon 40%', discountPct: 40, kind: 'bank', bank: 'BCA', paymentMethods: ['BCA', 'QRIS'], minSpendIdr: 1000000, validUntil: iso(2), code: 'BALI40' });
  store.upsertPromo('kai', { ...base, externalId: 'b', title: 'Kereta hemat Rp50.000', discountAmountIdr: 50000, kind: 'train', paymentMethods: [], validUntil: iso(20) });
  store.upsertPromo('swissbelhotel', { ...base, externalId: 'c', title: 'Stay 3 pay 2 Mastercard', kind: 'hotel', paymentMethods: ['Mastercard'], minSpendIdr: 300000, validUntil: null });
  store.upsertPromo('kai', { ...base, externalId: 'old', title: 'Sudah lewat', kind: 'train', paymentMethods: [], validUntil: iso(-3) });
}

function setup({ notifier = { channels: [], notify: async () => {} }, dispatcher, panelPassword } = {}) {
  const store = createStore(openDb(':memory:'));
  const cfg = loadConfig(panelPassword ? { PANEL_PASSWORD: panelPassword } : {});
  const app = createApp({ store, cfg, provider: none, notifier, dispatcher, runWatcher: async () => ({ results: {}, alerts: [] }) });
  return { app, store, cfg };
}

// ---------- store: voucher filters, facets, saved promos ----------

test('voucher filters: payment method, spend, expiring soon, code, kind, sort', () => {
  const store = createStore(openDb(':memory:'));
  seedPromos(store);
  const titles = (q) => store.listPromos(q).map((p) => p.externalId);
  assert.deepEqual(titles({ payment: 'QRIS' }), ['a']);
  assert.deepEqual(titles({ payment: 'Mastercard' }), ['c']);
  // "I will spend Rp500.000": promos with no minimum or a minimum ≤ 500k
  assert.deepEqual(titles({ maxMinSpend: 500000 }).sort(), ['b', 'c']);
  assert.deepEqual(titles({ expiringDays: 7 }), ['a']);
  assert.deepEqual(titles({ hasCode: true }), ['a']);
  assert.deepEqual(titles({ kind: 'train' }), ['b']); // the expired one is hidden by default
  assert.deepEqual(titles({ kind: 'train', activeOnly: false }).sort(), ['b', 'old']);
  assert.deepEqual(titles({ sort: 'expiring' }), ['a', 'b', 'c']);
  assert.equal(titles({ sort: 'discount' })[0], 'a');
  assert.deepEqual(titles({ q: 'bali' }), ['a']);
});

test('facets count active promos per source, kind and payment method', () => {
  const store = createStore(openDb(':memory:'));
  seedPromos(store);
  const f = store.promoFacets();
  assert.equal(f.total, 3);
  assert.deepEqual(f.sources.find((s) => s.value === 'kai'), { value: 'kai', count: 1 });
  assert.deepEqual(f.paymentMethods.map((p) => p.value).sort(), ['BCA', 'Mastercard', 'QRIS']);
  assert.equal(f.expiring7, 1);
  assert.equal(f.withCode, 1);
});

test('saved promos get one expiry reminder inside the reminder window', () => {
  const store = createStore(openDb(':memory:'));
  seedPromos(store);
  const [a] = store.listPromos({ q: 'Bali' });
  const [b] = store.listPromos({ q: 'Kereta' });
  assert.equal(checkExpiry(store, { expiryReminderDays: 3 }).length, 0); // nothing saved yet
  assert.equal(store.savePromo(a.id), true);
  assert.equal(store.savePromo(b.id), true);
  assert.equal(store.savePromo(999), false);
  const first = checkExpiry(store, { expiryReminderDays: 3 });
  assert.deepEqual(first.map((x) => x.type), ['expiring']); // only a (2 days left), not b (20 days)
  assert.match(first[0].title, /Berakhir 2 hari lagi/);
  assert.equal(checkExpiry(store, { expiryReminderDays: 3 }).length, 0); // stored once
  assert.equal(store.listPromos({ savedOnly: true }).length, 2);
  assert.equal(store.unsavePromo(b.id), true);
  assert.equal(store.listPromos({ savedOnly: true }).length, 1);
});

test('expiryAlerts counts days in whole dates and ignores past or far promos', () => {
  const out = expiryAlerts(
    [{ id: 1, title: 'A', validUntil: '2027-01-10' }, { id: 2, title: 'B', validUntil: '2027-01-20' }, { id: 3, title: 'C', validUntil: '2027-01-01' }],
    { days: 3, today: '2027-01-10' },
  );
  assert.deepEqual(out.map((a) => a.title), ['Berakhir hari ini · A']);
});

// ---------- rules ----------

test('promo rule matching: keywords, payment methods, discount, spend and code', () => {
  const promo = { title: 'Hotel Bali', description: '', terms: '', code: 'X1', source: 'bca', kind: 'bank', paymentMethods: ['BCA'], discountPct: 25, minSpendIdr: 500000 };
  assert.equal(promoMatchesRule({ keywords: 'lombok, bali' }, promo), true);
  assert.equal(promoMatchesRule({ keywords: 'lombok' }, promo), false);
  assert.equal(promoMatchesRule({ paymentMethods: ['QRIS', 'BCA'] }, promo), true);
  assert.equal(promoMatchesRule({ paymentMethods: ['OVO'] }, promo), false);
  assert.equal(promoMatchesRule({ minDiscountPct: 30 }, promo), false);
  assert.equal(promoMatchesRule({ maxMinSpendIdr: 400000 }, promo), false);
  assert.equal(promoMatchesRule({ requireCode: true, kinds: ['bank'], sources: ['bca'] }, promo), true);
});

test('price rule matching needs a price condition and respects route and sites', () => {
  const obs = { origin: 'CGK', destination: 'DPS', site: 'skyscanner', priceIdr: 800000 };
  assert.equal(priceMatchesRule({ origin: 'CGK' }, obs, 1000000), false); // no price condition
  assert.equal(priceMatchesRule({ maxPriceIdr: 900000 }, obs, null), true);
  assert.equal(priceMatchesRule({ maxPriceIdr: 900000, destination: 'KNO' }, obs, null), false);
  assert.equal(priceMatchesRule({ maxPctOfMedian: 80 }, obs, 1000000), true);
  assert.equal(priceMatchesRule({ maxPctOfMedian: 70 }, obs, 1000000), false);
  assert.equal(priceMatchesRule({ maxPriceIdr: 900000, sites: ['google-flights'] }, obs, null), false);
});

test('rule validation rejects bad input with readable errors', () => {
  assert.equal(validateRule({ name: '', kind: 'promo' }).ok, false);
  assert.match(validateRule({ name: 'x', kind: 'nope' }).errors.join(), /kind/);
  assert.match(validateRule({ name: 'x', kind: 'price', conditions: { origin: 'CGK' } }).errors.join(), /maxPriceIdr or maxPctOfMedian/);
  assert.match(validateRule({ name: 'x', kind: 'promo', conditions: { paymentMethods: ['Bitcoin'] } }).errors.join(), /unknown/);
  assert.match(validateRule({ name: 'x', kind: 'promo', conditions: { sources: ['traveloka'] } }, { sourceIds: ['kai'] }).errors.join(), /traveloka/);
  const ok = validateRule({ name: ' Bali ', kind: 'promo', conditions: { keywords: 'bali', minDiscountPct: '20', paymentMethods: 'BCA,QRIS' } });
  assert.deepEqual(ok.value.conditions.paymentMethods, ['BCA', 'QRIS']);
  assert.equal(ok.value.conditions.minDiscountPct, 20);
  assert.equal(ok.value.name, 'Bali');
});

// ---------- prices: watchlist target, calendar, comparison ----------

test('target price alert respects the travel window', () => {
  const w = { targetPriceIdr: 900000, departFrom: '2027-01-01', departTo: '2027-01-31' };
  const obs = (priceIdr, departDate) => ({ origin: 'CGK', destination: 'DPS', priceIdr, departDate, site: 'skyscanner' });
  assert.equal(targetPriceAlert(obs(850000, '2027-01-15'), w).length, 1);
  assert.equal(targetPriceAlert(obs(950000, '2027-01-15'), w).length, 0);
  assert.equal(targetPriceAlert(obs(850000, '2027-02-15'), w).length, 0);
  assert.equal(targetPriceAlert(obs(850000, '2027-01-15'), null).length, 0);
});

test('recordPrice runs built-in, target and custom rules once per observation', () => {
  const store = createStore(openDb(':memory:'));
  store.watchRoute('CGK', 'DPS', { targetPriceIdr: 700000 });
  store.addRule({ name: 'murah', kind: 'price', conditions: { origin: 'CGK', destination: 'DPS', maxPriceIdr: 650000 } });
  const at = new Date().toISOString();
  for (const p of [1000000, 1010000, 990000]) recordPrice(store, { origin: 'CGK', destination: 'DPS', priceIdr: p, site: 'skyscanner', departDate: '2027-01-10' }, { at, acfg: acfg() });
  const r = recordPrice(store, { origin: 'CGK', destination: 'DPS', priceIdr: 600000, site: 'skyscanner', departDate: '2027-01-10' }, { at, acfg: acfg() });
  assert.deepEqual(r.alerts.map((a) => a.type).sort(), ['new_low', 'price_drop', 'rule', 'target_price']);
  const again = recordPrice(store, { origin: 'CGK', destination: 'DPS', priceIdr: 600000, site: 'skyscanner', departDate: '2027-01-10' }, { at, acfg: acfg() });
  assert.equal(again.inserted, false);
});

test('calendar keeps the lowest price per departure date; compare ranks sites', () => {
  const store = createStore(openDb(':memory:'));
  const now = new Date().toISOString();
  const add = (site, departDate, priceIdr, kind = 'extension') => store.addPrice({ origin: 'CGK', destination: 'DPS', site, departDate, priceIdr, airline: 'X', originKind: kind }, now);
  add('skyscanner', iso(10), 900000);
  add('google-flights', iso(10), 850000);
  add('google-flights', iso(11), 1100000);
  add('airasia', iso(10), 870000);
  add('airasia', iso(-5), 500000); // departure in the past: not in the calendar
  const cal = store.calendar('CGK', 'DPS');
  assert.deepEqual(cal.map((c) => [c.date, c.low]), [[iso(10), 850000], [iso(11), 1100000]]);
  assert.deepEqual(cal[0].sites.sort(), ['airasia', 'google-flights', 'skyscanner']);
  const cmp = store.compare('CGK', 'DPS', { departDate: iso(10) });
  assert.deepEqual(cmp.map((s) => [s.site, s.low]), [['google-flights', 850000], ['airasia', 870000], ['skyscanner', 900000]]);
});

// ---------- notifications: quiet hours and digest ----------

test('quiet hours handle windows across midnight in the configured time zone', () => {
  const s = { quietHours: { enabled: true, start: '22:00', end: '07:00' }, timezone: 'Asia/Jakarta' };
  // 16:00Z = 23:00 WIB (quiet), 03:00Z = 10:00 WIB (not quiet), 23:30Z = 06:30 WIB (quiet)
  assert.equal(isQuiet(s, Date.parse('2027-01-10T16:00:00Z')), true);
  assert.equal(isQuiet(s, Date.parse('2027-01-10T03:00:00Z')), false);
  assert.equal(isQuiet(s, Date.parse('2027-01-10T23:30:00Z')), true);
  assert.equal(isQuiet({ ...s, quietHours: { ...s.quietHours, enabled: false } }, Date.parse('2027-01-10T16:00:00Z')), false);
  assert.deepEqual(localClock(Date.parse('2027-01-10T18:30:00Z'), 'Asia/Jakarta'), { date: '2027-01-11', hour: 1, minutes: 90 });
});

function fakeNotifier() {
  const sent = [];
  return { channels: ['telegram'], sent, notify: async (alerts, opts = {}) => sent.push({ n: alerts.length, digest: !!opts.digest }) };
}

test('dispatcher: sends at once normally, queues during quiet hours, flushes afterwards', async () => {
  const store = createStore(openDb(':memory:'));
  const notifier = fakeNotifier();
  let t = Date.parse('2027-01-10T16:00:00Z'); // 23:00 WIB
  const d = createDispatcher({ store, notifier, now: () => t });
  const alert = { type: 'new_promo', title: 'x', refKey: 'k' };

  assert.deepEqual(await d.dispatch([alert]), { sent: 1, queued: 0 });
  store.setSetting('notify', { quietHours: { enabled: true, start: '22:00', end: '07:00' } });
  assert.deepEqual(await d.dispatch([alert, alert]), { sent: 0, queued: 2 });
  assert.deepEqual(await d.flush(), { sent: 0 }); // still quiet
  t = Date.parse('2027-01-11T01:00:00Z'); // 08:00 WIB
  assert.deepEqual(await d.flush(), { sent: 2 });
  assert.deepEqual(notifier.sent.at(-1), { n: 2, digest: true });
  assert.equal(store.queuedNotifications().length, 0);
});

test('dispatcher: daily digest waits for the digest hour and sends once a day; type filter applies', async () => {
  const store = createStore(openDb(':memory:'));
  const notifier = fakeNotifier();
  let t = Date.parse('2027-01-10T23:00:00Z'); // 06:00 WIB on the 11th
  const d = createDispatcher({ store, notifier, now: () => t });
  store.setSetting('notify', { digest: 'daily', digestHour: 8, types: ['price_drop', 'rule'] });
  assert.deepEqual(await d.dispatch([{ type: 'new_promo', title: 'skip me' }]), { sent: 0, queued: 0 });
  await d.dispatch([{ type: 'price_drop', title: 'a' }, { type: 'rule', title: 'b' }]);
  assert.deepEqual(await d.flush(), { sent: 0 });
  t = Date.parse('2027-01-11T01:05:00Z'); // 08:05 WIB
  assert.deepEqual(await d.flush(), { sent: 2 });
  await d.dispatch([{ type: 'rule', title: 'c' }]);
  t = Date.parse('2027-01-11T05:00:00Z'); // 12:00 WIB, same day
  assert.deepEqual(await d.flush(), { sent: 0 });
  t = Date.parse('2027-01-12T01:30:00Z'); // next day 08:30 WIB
  assert.deepEqual(await d.flush(), { sent: 1 });
});

test('notification settings validation', () => {
  const cur = { quietHours: { enabled: false, start: '22:00', end: '07:00' }, digest: 'off', digestHour: 8, timezone: 'Asia/Jakarta', types: [] };
  assert.equal(validateNotify({ quietHours: { start: '25:00' } }, cur).ok, false);
  assert.equal(validateNotify({ digest: 'weekly' }, cur).ok, false);
  assert.equal(validateNotify({ timezone: 'Mars/Olympus' }, cur).ok, false);
  const ok = validateNotify({ quietHours: { enabled: true, start: '7:30' }, digest: 'hourly', types: ['rule'] }, cur);
  assert.deepEqual(ok.value.quietHours, { enabled: true, start: '07:30', end: '07:00' });
  assert.equal(ok.value.digest, 'hourly');
  assert.equal(validateWatch({ origin: 'CGK', destination: 'DPS', departFrom: '2027-02-01', departTo: '2027-01-01' }).ok, false);
});

// ---------- export ----------

test('CSV export escapes quotes, separators and spreadsheet formulas', () => {
  assert.equal(cell('plain'), 'plain');
  assert.equal(cell('a,b'), '"a,b"');
  assert.equal(cell('say "hi"'), '"say ""hi"""');
  assert.equal(cell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(cell('-50%'), "'-50%");
  assert.equal(cell(-5), '-5');
  assert.equal(cell(['BCA', 'QRIS']), '"BCA; QRIS"');
  assert.equal(cell(null), '');
  const csv = toCsv([{ origin: 'CGK', destination: 'DPS', priceIdr: 900000 }], COLUMNS.prices);
  assert.ok(csv.startsWith('﻿observedAt,origin,destination'));
  assert.match(csv, /\r\n,CGK,DPS,,,,900000,,,\r\n$/);
});

// ---------- API ----------

test('API: promo filters, facets and save/unsave', async () => {
  const { app, store } = setup();
  seedPromos(store);
  const r = await request(app).get('/api/promos').query({ payment: 'BCA', expiringDays: 7 }).expect(200);
  assert.deepEqual(r.body.map((p) => p.externalId), ['a']);
  const f = await request(app).get('/api/promos/facets').expect(200);
  assert.equal(f.body.total, 3);
  const id = r.body[0].id;
  const saved = await request(app).post(`/api/promos/${id}/save`).expect(201);
  assert.equal(saved.body.saved, true);
  assert.equal((await request(app).get('/api/promos').query({ saved: 1 })).body.length, 1);
  await request(app).delete(`/api/promos/${id}/save`).expect(204);
  await request(app).post('/api/promos/999/save').expect(404);
});

test('API: rules CRUD; a new promo rule is checked against stored promos at once', async () => {
  const { app, store } = setup();
  seedPromos(store);
  await request(app).post('/api/rules').send({ name: 'x', kind: 'promo', conditions: { paymentMethods: ['Nope'] } }).expect(400);
  const created = await request(app).post('/api/rules').send({ name: 'Bali pakai BCA', kind: 'promo', conditions: { keywords: 'bali', paymentMethods: ['BCA'] } }).expect(201);
  assert.equal(created.body.matched, 1);
  const alerts = (await request(app).get('/api/alerts').query({ type: 'rule' })).body;
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].title, /Bali pakai BCA/);
  const updated = await request(app).put(`/api/rules/${created.body.id}`).send({ enabled: false }).expect(200);
  assert.equal(updated.body.enabled, false);
  assert.equal(updated.body.kind, 'promo');
  assert.equal((await request(app).get('/api/rules')).body.length, 1);
  await request(app).delete(`/api/rules/${created.body.id}`).expect(204);
  await request(app).delete(`/api/rules/${created.body.id}`).expect(404);
  await request(app).put('/api/rules/999').send({ name: 'x' }).expect(404);
});

test('API: watchlist with target price, calendar and comparison from extension prices', async () => {
  const { app } = setup();
  await request(app).post('/api/routes/watch').send({ origin: 'cgk', destination: 'dps', targetPriceIdr: 'abc' }).expect(400);
  await request(app).post('/api/routes/watch').send({ origin: 'cgk', destination: 'dps', targetPriceIdr: 900000 }).expect(201);
  const again = await request(app).post('/api/routes/watch').send({ origin: 'CGK', destination: 'DPS', targetPriceIdr: 800000 }).expect(200);
  assert.equal(again.body.targetPriceIdr, 800000);
  const seen = (site, departDate, priceIdr) => ({ type: 'promo-radar/price', site, url: `https://example.test/${site}`, origin: 'CGK', destination: 'DPS', departDate, prices: [{ priceIdr }] });
  await request(app).post('/api/prices').send(seen('google-flights', iso(10), 850000)).expect(201);
  await request(app).post('/api/prices').send(seen('skyscanner', iso(10), 790000)).expect(201);
  await request(app).post('/api/prices').send(seen('airasia', iso(12), 920000)).expect(201);
  const list = (await request(app).get('/api/watchlist')).body;
  assert.equal(list.length, 1);
  assert.equal(list[0].targetHit, false); // latest is 920k, target 800k
  assert.equal(list[0].summary.observations, 3);
  const cal = (await request(app).get('/api/routes/CGK/DPS/calendar')).body;
  assert.deepEqual(cal.cells.map((c) => [c.date, c.low]), [[iso(10), 790000], [iso(12), 920000]]);
  const cmp = (await request(app).get('/api/routes/CGK/DPS/compare')).body;
  assert.deepEqual(cmp.sites.map((s) => s.site), ['skyscanner', 'google-flights', 'airasia']);
  assert.ok(cmp.sites.every((s) => s.kind === 'extension'));
  const alerts = (await request(app).get('/api/alerts').query({ type: 'target_price' })).body;
  assert.equal(alerts.length, 1); // skyscanner 790k ≤ 800k
  await request(app).get('/api/routes/CG/DPS/calendar').expect(400);
});

test('API: settings save alert thresholds and notification schedule', async () => {
  const { app } = setup();
  await request(app).put('/api/settings').send({ notify: { digest: 'yearly' } }).expect(400);
  const r = await request(app).put('/api/settings').send({ alerts: { expiryReminderDays: 5 }, notify: { quietHours: { enabled: true, start: '23:00', end: '06:00' }, digest: 'daily', digestHour: 7 } }).expect(200);
  assert.equal(r.body.alerts.expiryReminderDays, 5);
  assert.deepEqual(r.body.notify.quietHours, { enabled: true, start: '23:00', end: '06:00' });
  assert.equal(r.body.notify.digest, 'daily');
  const o = (await request(app).get('/api/overview')).body;
  assert.equal(o.notify.digestHour, 7);
  assert.ok(o.paymentLabels.includes('QRIS'));
});

test('API: export as CSV and JSON with download names', async () => {
  const { app, store } = setup();
  seedPromos(store);
  const csv = await request(app).get('/api/export/promos.csv').expect(200);
  assert.match(csv.headers['content-type'], /text\/csv/);
  assert.match(csv.headers['content-disposition'], /promo-radar-promos-\d{4}-\d{2}-\d{2}\.csv/);
  assert.equal(csv.text.trim().split('\r\n').length, 5); // header + 4 promos (expired included)
  const json = await request(app).get('/api/export/alerts.json').expect(200);
  assert.ok(Array.isArray(JSON.parse(json.text)));
  await request(app).get('/api/export/secrets.csv').expect(404);
});

test('API: extension origins may read alerts but not other routes', async () => {
  const { app } = setup();
  const ext = 'chrome-extension://abcdefghijklmnop';
  const a = await request(app).get('/api/alerts').set('Origin', ext).expect(200);
  assert.equal(a.headers['access-control-allow-origin'], ext);
  const pre = await request(app).options('/api/alerts/read').set('Origin', ext).expect(204);
  assert.match(pre.headers['access-control-allow-methods'], /POST/);
  const o = await request(app).get('/api/overview').set('Origin', ext).expect(200);
  assert.equal(o.headers['access-control-allow-origin'], undefined);
  const web = await request(app).get('/api/alerts').set('Origin', 'https://evil.example').expect(200);
  assert.equal(web.headers['access-control-allow-origin'], undefined);
});

test('API: extension prices go through the dispatcher', async () => {
  const notifier = fakeNotifier();
  const store0 = createStore(openDb(':memory:'));
  const dispatcher = createDispatcher({ store: store0, notifier });
  const { app, store } = setup({ notifier, dispatcher });
  // dispatcher reads settings from its own store; quiet hours are off there, so alerts go out at once
  store.addRule({ name: 'under 1jt', kind: 'price', conditions: { maxPriceIdr: 1000000 } });
  const msg = { type: 'promo-radar/price', site: 'skyscanner', url: 'https://www.skyscanner.co.id/x', origin: 'CGK', destination: 'DPS', departDate: '2027-01-10', prices: [{ priceIdr: 950000 }, { priceIdr: 1200000 }] };
  const r = await request(app).post('/api/prices').send(msg).expect(201);
  assert.equal(r.body.stored, 2);
  assert.deepEqual(r.body.alerts.map((a) => a.type), ['rule']);
  await new Promise((res) => setImmediate(res));
  assert.equal(notifier.sent.length, 1);
});

test('PWA files are served with the right types', async () => {
  const { app } = setup();
  const m = await request(app).get('/manifest.webmanifest').expect(200);
  assert.match(m.headers['content-type'], /application\/manifest\+json/);
  const manifest = JSON.parse(m.text);
  assert.equal(manifest.start_url, '/');
  assert.ok(manifest.icons.some((i) => i.sizes === '512x512'));
  const sw = await request(app).get('/sw.js').expect(200);
  assert.equal(sw.headers['cache-control'], 'no-cache');
});

// ---------- migration ----------

test('a database from the first release is migrated in place', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'promo-radar-'));
  const file = path.join(dir, 'old.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE promos (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, external_id TEXT NOT NULL, title TEXT NOT NULL,
    description TEXT, code TEXT, discount_pct REAL, discount_amount_idr INTEGER, discount_text TEXT, min_spend_idr INTEGER, valid_from TEXT,
    valid_until TEXT, terms TEXT, link TEXT, image TEXT, content_hash TEXT NOT NULL, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL,
    UNIQUE (source, external_id));
    CREATE TABLE watched_routes (id INTEGER PRIMARY KEY AUTOINCREMENT, origin TEXT NOT NULL, destination TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE (origin, destination));
    INSERT INTO promos (source, external_id, title, content_hash, first_seen, last_seen) VALUES ('kai', '/promo/x', 'Lama', 'h', '2026-12-01', '2026-12-01');
    INSERT INTO watched_routes (origin, destination, created_at) VALUES ('CGK', 'DPS', '2026-12-01');`);
  old.close();
  const db = openDb(file);
  const store = createStore(db);
  const [p] = store.listPromos();
  assert.equal(p.title, 'Lama');
  assert.deepEqual(p.paymentMethods, []);
  assert.equal(store.listWatched()[0].targetPriceIdr, null);
  store.watchRoute('CGK', 'DPS', { targetPriceIdr: 500000 });
  assert.equal(store.getWatched('CGK', 'DPS').targetPriceIdr, 500000);
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('PANEL_PASSWORD protects the panel with Basic auth; health stays open', async () => {
  const { app } = setup({ panelPassword: 's3cret' });
  await request(app).get('/api/health').expect(200);
  const r = await request(app).get('/api/overview').expect(401);
  assert.match(r.headers['www-authenticate'], /^Basic/);
  await request(app).get('/').expect(401);
  await request(app).get('/api/overview').auth('anyone', 'wrong').expect(401);
  await request(app).get('/api/overview').auth('anyone', 's3cret').expect(200);
  const { isLoopback } = require('../src/auth');
  assert.ok(isLoopback('127.0.0.1') && isLoopback('localhost') && !isLoopback('0.0.0.0'));
});
