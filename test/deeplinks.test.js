const test = require('node:test');
const assert = require('node:assert/strict');
const { buildLinks, validateSearch, SITES } = require('../public/deeplinks');

const base = { origin: 'cgk', destination: 'dps', departDate: '2027-01-10', returnDate: '2027-01-15', adults: 2, children: 1, infants: 0 };

test('validation rejects bad input', () => {
  assert.equal(validateSearch({ ...base, origin: 'JAKARTA' }).ok, false);
  assert.equal(validateSearch({ ...base, destination: 'CGK' }).ok, false);
  assert.equal(validateSearch({ ...base, departDate: '10/01/2027' }).ok, false);
  assert.equal(validateSearch({ ...base, returnDate: '2027-01-01' }).ok, false);
  assert.equal(validateSearch({ ...base, adults: 0 }).ok, false);
  assert.equal(validateSearch({ ...base, infants: 3 }).ok, false);
  assert.equal(validateSearch(base).ok, true);
});

test('builds one https link per site, all mentioning the route', () => {
  const r = buildLinks(base);
  assert.equal(r.ok, true);
  assert.equal(r.links.length, SITES.length);
  for (const l of r.links) {
    const u = new URL(l.url);
    assert.equal(u.protocol, 'https:');
    assert.match(decodeURIComponent(l.url).toUpperCase(), /CGK/);
    assert.match(decodeURIComponent(l.url).toUpperCase(), /DPS/);
  }
});

test('site-specific formats', () => {
  const by = Object.fromEntries(buildLinks(base).links.map((l) => [l.id, l.url]));
  assert.match(by.skyscanner, /\/transport\/flights\/cgk\/dps\/270110\/270115\/\?adultsv2=2/);
  assert.match(by.traveloka, /ap=CGK\.DPS&dt=10-01-2027\.15-01-2027&ps=2\.1\.0/);
  assert.match(decodeURIComponent(by['google-flights']), /Flights from CGK to DPS on 2027-01-10 through 2027-01-15 2 adults 1 children/);
  const tiket = new URL(by.tiket);
  assert.equal(tiket.searchParams.get('d'), 'CGK');
  assert.equal(tiket.searchParams.get('returnDate'), '2027-01-15');
  const aa = new URL(by.airasia);
  assert.equal(aa.searchParams.get('departDate'), '10/01/2027');
  assert.equal(aa.searchParams.get('tripType'), 'R');
  assert.match(by.kayak, /\/flights\/CGK-DPS\/2027-01-10\/2027-01-15\/2adults\/children-11/);
});

test('one-way searches', () => {
  const by = Object.fromEntries(buildLinks({ ...base, returnDate: '' }).links.map((l) => [l.id, l.url]));
  assert.match(by.traveloka, /dt=10-01-2027\.NA/);
  assert.match(by.skyscanner, /\/270110\/\?/);
  assert.equal(new URL(by.airasia).searchParams.get('tripType'), 'O');
  assert.match(decodeURIComponent(by['google-flights']), /one way/);
});
