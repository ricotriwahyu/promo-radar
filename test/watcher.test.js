const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openDb } = require('../src/db');
const { createStore } = require('../src/store');
const { createPoliteFetch, BlockedError } = require('../src/polite-fetch');
const { runSource } = require('../src/watcher');
const kai = require('../src/sources/kai');
const { loadConfig } = require('../src/config');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');
const UA = 'promo-radar/1.0 (+test)';

function response(status, body = '', headers = {}) {
  return { status, ok: status >= 200 && status < 300, headers: new Headers(headers), text: async () => body };
}

/** A fake web: robots.txt + pages, recording every request with its User-Agent. */
function fakeWeb(pages) {
  const calls = [];
  const fn = async (url, opts = {}) => {
    calls.push({ url, ua: opts.headers?.['user-agent'] });
    const p = pages[url];
    if (!p) return response(404, 'not found');
    return typeof p === 'function' ? p() : response(p.status || 200, p.body, p.headers);
  };
  fn.calls = calls;
  return fn;
}

const cfg = () => {
  const c = loadConfig({});
  c.watcher.maxDetailPages = 5;
  return c;
};

function deps(web, extra = {}) {
  const store = createStore(openDb(':memory:'));
  const sleeps = [];
  const politeFetch = createPoliteFetch({ userAgent: UA, hostDelayMs: 4000, fetchImpl: web, sleepImpl: async (ms) => sleeps.push(ms) });
  return { store, politeFetch, cfg: cfg(), sleeps, ...extra };
}

const kaiWeb = (robots = 'User-Agent: *\nAllow: /') =>
  fakeWeb({
    'https://www.kai.id/robots.txt': { body: robots },
    'https://www.kai.id/promo': { body: fixture('kai-list.html') },
    'https://www.kai.id/promo?page=2': { body: '<html><body></body></html>' },
    'https://www.kai.id/promo/diskon-contoh-hotel-semarang': { body: fixture('kai-detail.html') },
    'https://www.kai.id/promo/potongan-kereta-contoh': { body: '<h1>x</h1><div>Berlaku sampai 5 November 2028</div><div class="cms-article"><p>Potongan Rp50.000 untuk kereta contoh.</p></div>' },
    'https://www.kai.id/promo/acara-contoh': { body: '<h1>Seminar</h1><div></div><div class="cms-article"><p>Acara.</p></div>' },
  });

test('first run stores promos, fetches details, sends honest UA, waits between requests', async () => {
  const web = kaiWeb();
  const d = deps(web);
  const r = await runSource(kai, d);
  assert.equal(r.status, 'ok');
  assert.equal(r.found, 3);
  assert.equal(r.newCount, 3);
  // First run: a summary instead of one alert per promo, plus no big-discount (25% < 30%).
  assert.deepEqual(r.alerts.map((a) => a.type), ['source_summary']);
  const stored = d.store.hasPromo('kai', '/promo/diskon-contoh-hotel-semarang');
  assert.equal(stored.code, 'KERETA25');
  assert.equal(stored.minSpendIdr, 500000);
  assert.match(stored.terms, /Tunjukkan tiket/);
  // robots.txt fetched once, every page request uses the project UA
  assert.equal(web.calls.filter((c) => c.url.endsWith('/robots.txt')).length, 1);
  assert.ok(web.calls.every((c) => c.ua === UA));
  // 1 list + 1 page 2 + 3 details = 5 page requests → 4 waits
  assert.equal(d.sleeps.length, 4);
});

test('second run within the interval is skipped without any request', async () => {
  const web = kaiWeb();
  const d = deps(web);
  await runSource(kai, d);
  const before = web.calls.length;
  const r = await runSource(kai, d);
  assert.equal(r.status, 'skipped');
  assert.equal(web.calls.length, before);
});

test('later run: one alert per new promo, no repeat for known ones, details kept', async () => {
  const web = kaiWeb();
  let t = Date.parse('2026-12-17T00:00:00Z');
  const d = deps(web, { now: () => t });
  await runSource(kai, d);
  t += 4 * 3600 * 1000;
  // A new card appears on page 1.
  const extra = '<div><a href="/promo/baru"><h3>Diskon 40% Promo Baru</h3><span>Berlaku hingga 1 Maret 2027</span></a></div>';
  web.calls.length = 0;
  const orig = fixture('kai-list.html').replace('<div class="grid">', `<div class="grid">${extra}`);
  const web2 = fakeWeb({
    'https://www.kai.id/robots.txt': { body: 'User-Agent: *\nAllow: /' },
    'https://www.kai.id/promo': { body: orig },
    'https://www.kai.id/promo?page=2': { body: '' },
    'https://www.kai.id/promo/baru': { body: '<h1>Diskon 40% Promo Baru</h1><div>Berlaku sampai 1 Maret 2027</div><div class="cms-article"><p>Hemat.</p></div>' },
  });
  const d2 = { ...d, politeFetch: createPoliteFetch({ userAgent: UA, hostDelayMs: 0, fetchImpl: web2 }) };
  const r = await runSource(kai, d2);
  assert.equal(r.status, 'ok');
  assert.equal(r.newCount, 1);
  assert.deepEqual(r.alerts.map((a) => a.type).sort(), ['big_discount', 'new_promo']);
  // Known promos were not re-fetched, and their stored details survive the thinner list card.
  assert.ok(!web2.calls.some((c) => c.url.endsWith('diskon-contoh-hotel-semarang')));
  assert.equal(d.store.hasPromo('kai', '/promo/diskon-contoh-hotel-semarang').code, 'KERETA25');
});

test('robots.txt Disallow stops the source before any page request', async () => {
  const web = kaiWeb('User-agent: *\nDisallow: /promo');
  const d = deps(web);
  const r = await runSource(kai, d);
  assert.equal(r.status, 'blocked');
  assert.match(r.message, /robots\.txt disallows/);
  assert.deepEqual(web.calls.map((c) => c.url), ['https://www.kai.id/robots.txt']);
});

test('a 403 or a bot-challenge page is reported, never retried', async () => {
  for (const page of [{ status: 403, body: 'denied' }, { body: '<html><head><title>Robot atau manusia?</title></head></html>' }]) {
    const web = fakeWeb({ 'https://www.kai.id/robots.txt': { body: '' }, 'https://www.kai.id/promo': page });
    const d = deps(web);
    const r = await runSource(kai, d);
    assert.equal(r.status, 'blocked');
    assert.equal(web.calls.filter((c) => c.url === 'https://www.kai.id/promo').length, 1);
  }
});

test('redirect hops are checked against the target host\'s robots.txt', async () => {
  const web = fakeWeb({
    'https://a.test/robots.txt': { body: '' },
    'https://a.test/promo': { status: 301, headers: { location: 'https://b.test/secret/promo' } },
    'https://b.test/robots.txt': { body: 'User-agent: *\nDisallow: /secret' },
    'https://b.test/secret/promo': { body: 'should never be fetched' },
  });
  const pf = createPoliteFetch({ userAgent: UA, hostDelayMs: 0, fetchImpl: web });
  await assert.rejects(pf('https://a.test/promo'), BlockedError);
  assert.ok(!web.calls.some((c) => c.url === 'https://b.test/secret/promo'));
});
