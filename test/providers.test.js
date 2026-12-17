const test = require('node:test');
const assert = require('node:assert/strict');
const { selectProvider, pollRoute } = require('../src/providers');
const { createTravelpayouts } = require('../src/providers/travelpayouts');
const { loadConfig } = require('../src/config');
const { openDb } = require('../src/db');
const { createStore } = require('../src/store');

test('without a token there is no price provider: prices come only from the extension', async () => {
  const p = selectProvider(loadConfig({}));
  assert.equal(p.id, 'none');
  assert.equal(p.isActive(), false);
  assert.deepEqual(await p.getPrices({ origin: 'CGK', destination: 'DPS' }), []);
});

test('with a token Travelpayouts is selected, and never called without one', async () => {
  const p = selectProvider(loadConfig({ TRAVELPAYOUTS_TOKEN: 'test-token' }), { fetchImpl: async () => { throw new Error('no network in tests'); } });
  assert.equal(p.id, 'travelpayouts');
  assert.equal(p.isActive(), true);
  const noToken = createTravelpayouts({ token: '', fetchImpl: () => assert.fail('must not fetch') });
  await assert.rejects(noToken.getPrices({ origin: 'CGK', destination: 'DPS' }), /not set/);
});

test('Travelpayouts response is mapped to the provider Price shape', async () => {
  let seen;
  const tp = createTravelpayouts({
    token: 'abc',
    fetchImpl: async (url, opts) => {
      seen = { url: new URL(url), headers: opts.headers };
      return { ok: true, json: async () => ({ success: true, data: [{ origin_airport: 'CGK', destination_airport: 'DPS', departure_at: '2027-01-10T06:00:00+07:00', airline: 'QZ', price: 912345, link: '/search/CGK1001DPS1' }] }) };
    },
  });
  const [p] = await tp.getPrices({ origin: 'CGK', destination: 'DPS', month: '2027-01' });
  assert.equal(seen.url.searchParams.get('currency'), 'idr');
  assert.equal(seen.url.searchParams.get('departure_at'), '2027-01');
  assert.equal(seen.url.searchParams.has('token'), false); // token goes in a header, not the URL
  assert.equal(seen.headers['x-access-token'], 'abc');
  assert.deepEqual({ ...p, observedAt: undefined }, {
    origin: 'CGK', destination: 'DPS', departDate: '2027-01-10', returnDate: null, airline: 'QZ', priceIdr: 912345,
    url: 'https://www.aviasales.com/search/CGK1001DPS1', observedAt: undefined,
  });
});

test('poll stores provider prices and runs the alert engine', async () => {
  const store = createStore(openDb(':memory:'));
  const at = new Date().toISOString();
  for (const p of [1000000, 1020000, 980000]) store.addPrice({ origin: 'CGK', destination: 'DPS', priceIdr: p, site: 'skyscanner', departDate: '2027-02-01' }, at);
  const cheap = { id: 'fake', isActive: () => true, getPrices: async () => [{ origin: 'CGK', destination: 'DPS', departDate: '2027-02-01', airline: 'QZ', priceIdr: 100000, observedAt: new Date().toISOString() }] };
  const cfg = loadConfig({});
  const r = await pollRoute(cheap, { store, cfg, origin: 'CGK', destination: 'DPS' });
  assert.equal(r.count, 1);
  assert.deepEqual(r.alerts.map((a) => a.type).sort(), ['new_low', 'price_drop']);
});
