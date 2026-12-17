const test = require('node:test');
const assert = require('node:assert/strict');
const { median, isBigDiscount, promoAlerts, priceAlerts } = require('../src/alerts');

const cfg = { bigDiscountPct: 30, bigDiscountIdr: 200000, priceDropPct: 85, minObservationsForLow: 3 };
const promo = (over = {}) => ({ source: 'kai', sourceName: 'KAI', externalId: '/promo/x', title: 'Promo X', link: 'https://www.kai.id/promo/x', discountPct: null, discountAmountIdr: null, code: null, ...over });

test('median of odd, even and empty lists', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 3); // (2+3)/2 rounded
  assert.equal(median([]), null);
});

test('big discount by percent or by rupiah amount', () => {
  assert.equal(isBigDiscount(promo({ discountPct: 30 }), cfg), true);
  assert.equal(isBigDiscount(promo({ discountPct: 29 }), cfg), false);
  assert.equal(isBigDiscount(promo({ discountAmountIdr: 250000 }), cfg), true);
  assert.equal(isBigDiscount(promo({ discountAmountIdr: 50000 }), cfg), false);
});

test('new promo alerts, but not on a source\'s first run', () => {
  assert.deepEqual(promoAlerts(promo(), { isNew: true, firstRun: true }, cfg), []);
  const a = promoAlerts(promo({ code: 'ABC123' }), { isNew: true, firstRun: false }, cfg);
  assert.equal(a.length, 1);
  assert.equal(a[0].type, 'new_promo');
  assert.match(a[0].body, /ABC123/);
  assert.equal(a[0].refKey, 'new:kai:/promo/x');
});

test('big discount alert fires even on first run, and again when the value grows', () => {
  const a1 = promoAlerts(promo({ discountPct: 40 }), { isNew: true, firstRun: true }, cfg);
  assert.deepEqual(a1.map((a) => a.type), ['big_discount']);
  const a2 = promoAlerts(promo({ discountPct: 50 }), { isNew: false, firstRun: false }, cfg);
  assert.notEqual(a1[0].refKey, a2[0].refKey);
});

const obs = (priceIdr) => ({ origin: 'CGK', destination: 'DPS', departDate: '2027-01-10', priceIdr, site: 'google-flights', airline: 'Demo Air' });

test('no price alerts until there is enough history', () => {
  assert.deepEqual(priceAlerts(obs(100000), [1000000, 1000000], cfg), []);
});

test('price ≤ X% of the 30-day median raises price_drop', () => {
  const a = priceAlerts(obs(840000), [1000000, 1000000, 1000000, 900000], cfg);
  assert.ok(a.some((x) => x.type === 'price_drop'));
  assert.match(a.find((x) => x.type === 'price_drop').title, /16% di bawah median/);
});

test('price just above the threshold does not raise price_drop', () => {
  const a = priceAlerts(obs(860000), [1000000, 1000000, 1000000], cfg);
  assert.equal(a.some((x) => x.type === 'price_drop'), false);
});

test('new low raises new_low even when not far below the median', () => {
  const a = priceAlerts(obs(950000), [1000000, 990000, 1100000], cfg);
  assert.deepEqual(a.map((x) => x.type), ['new_low']);
});
