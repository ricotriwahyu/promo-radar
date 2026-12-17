const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { validatePriceMessage, parseIdr, TYPE } = require('../extension/lib/validate');
const { SITES } = require('../extension/selectors');

const good = () => ({
  type: TYPE,
  site: 'google-flights',
  url: 'https://www.google.com/travel/flights?q=x#frag',
  origin: 'cgk',
  destination: 'DPS',
  departDate: '2027-01-10',
  prices: [{ priceIdr: 1250000, airline: 'Demo Air' }, { priceIdr: 990000 }],
});

test('accepts a valid message and cleans it', () => {
  const r = validatePriceMessage(good());
  assert.equal(r.ok, true);
  assert.equal(r.value.origin, 'CGK');
  assert.equal(r.value.url, 'https://www.google.com/travel/flights?q=x');
  assert.equal(r.value.prices[1].airline, null);
});

test('rejects wrong type, site, route and dates', () => {
  for (const [patch, re] of [
    [{ type: 'other' }, /type/],
    [{ site: 'evil.com' }, /site/],
    [{ origin: 'JKTA' }, /origin/],
    [{ destination: 'CGK', origin: 'CGK' }, /differ/],
    [{ departDate: '10-01-2027' }, /departDate/],
    [{ url: 'http://example.com' }, /https/],
    [{ url: 'not a url' }, /valid URL/],
  ]) {
    const r = validatePriceMessage({ ...good(), ...patch });
    assert.equal(r.ok, false, JSON.stringify(patch));
    assert.match(r.errors.join(' '), re);
  }
});

test('rejects bad prices and oversized batches', () => {
  assert.equal(validatePriceMessage({ ...good(), prices: [] }).ok, false);
  assert.equal(validatePriceMessage({ ...good(), prices: [{ priceIdr: 15000 }] }).ok, false);
  assert.equal(validatePriceMessage({ ...good(), prices: [{ priceIdr: 1234.5 }] }).ok, false);
  assert.equal(validatePriceMessage({ ...good(), prices: [{ priceIdr: '1e12' }] }).ok, false);
  assert.equal(validatePriceMessage({ ...good(), prices: Array(51).fill({ priceIdr: 900000 }) }).ok, false);
  assert.equal(validatePriceMessage(null).ok, false);
  assert.equal(validatePriceMessage([1]).ok, false);
});

test('airline text is trimmed and stripped of markup characters', () => {
  const r = validatePriceMessage({ ...good(), prices: [{ priceIdr: 900000, airline: '  <b>Demo</b> Air ' + 'x'.repeat(100) }] });
  assert.equal(r.ok, true);
  assert.ok(!/[<>]/.test(r.value.prices[0].airline));
  assert.ok(r.value.prices[0].airline.length <= 60);
});

test('parseIdr reads the formats flight sites use', () => {
  assert.equal(parseIdr('Rp 1.234.567'), 1234567);
  assert.equal(parseIdr('IDR 1,234,567'), 1234567);
  assert.equal(parseIdr('Rp1,2 jt'), 1200000);
  assert.equal(parseIdr('Rp 850rb'), 850000);
  assert.equal(parseIdr('1.234.567'), null);
});

test('selector config: route parsing from URLs', () => {
  const loc = (href) => new URL(href);
  const by = Object.fromEntries(SITES.map((s) => [s.id, s]));
  assert.deepEqual(by.skyscanner.route(loc('https://www.skyscanner.co.id/transport/flights/cgk/dps/270110/270115/?adultsv2=1')), {
    origin: 'CGK', destination: 'DPS', departDate: '2027-01-10', returnDate: '2027-01-15',
  });
  assert.deepEqual(by['google-flights'].route(loc('https://www.google.com/travel/flights?q=Flights%20from%20CGK%20to%20KNO%20on%202027-02-01%20one%20way')), {
    origin: 'CGK', destination: 'KNO', departDate: '2027-02-01', returnDate: null,
  });
  assert.equal(by['google-flights'].route(loc('https://www.google.com/travel/flights?tfs=CBwQAhoe')), null);
  assert.deepEqual(by.airasia.route(loc('https://www.airasia.com/flights/search/?origin=CGK&destination=PNK&departDate=10%2F01%2F2027')), {
    origin: 'CGK', destination: 'PNK', departDate: '2027-01-10', returnDate: null,
  });
  assert.ok(by['google-flights'].match(loc('https://www.google.com/travel/flights/search?tfs=x')));
  assert.ok(!by['google-flights'].match(loc('https://www.google.com/search?q=x')));
});

test('manifest: MV3, local-only host permissions, every content-script file exists', () => {
  const dir = path.join(__dirname, '..', 'extension');
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  assert.equal(m.manifest_version, 3);
  for (const h of m.host_permissions) assert.match(h, /^http:\/\/(127\.0\.0\.1|localhost):3999\/\*$/);
  assert.deepEqual(m.permissions, ['storage']);
  for (const cs of m.content_scripts) for (const f of cs.js) assert.ok(fs.existsSync(path.join(dir, f)), f);
  assert.ok(fs.existsSync(path.join(dir, m.background.service_worker)));
  for (const icon of Object.values(m.icons)) assert.ok(fs.existsSync(path.join(dir, icon)), icon);
});
