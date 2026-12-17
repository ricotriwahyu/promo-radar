const test = require('node:test');
const assert = require('node:assert/strict');
const { parseRobots, isAllowed, productToken, RobotsCache } = require('../src/robots');

const UA = 'promo-radar/1.0 (+https://github.com/ricotriwahyu/promo-radar)';

test('product token is the first UA word', () => {
  assert.equal(productToken(UA), 'promo-radar');
});

test('Disallow: / blocks everything (Traveloka-style)', () => {
  const r = parseRobots('User-agent: *\nDisallow: /\n');
  assert.equal(isAllowed(r, UA, '/promo').allowed, false);
  assert.equal(isAllowed(r, UA, '/').allowed, false);
});

test('Allow: / and empty file allow everything', () => {
  assert.equal(isAllowed(parseRobots('User-Agent: *\nAllow: /'), UA, '/promo?page=2').allowed, true);
  assert.equal(isAllowed(parseRobots(''), UA, '/anything').allowed, true);
  assert.equal(isAllowed(parseRobots('User-agent: *\nDisallow:'), UA, '/x').allowed, true);
});

test('wildcards and tiket.com-style rules', () => {
  const r = parseRobots(`# comment
User-agent: *
Disallow: */krakend-gateway-promo
Disallow: */pesawat/search?
Disallow: /en-id/pesawat
Allow: /
`);
  assert.equal(isAllowed(r, UA, '/promo').allowed, true);
  assert.equal(isAllowed(r, UA, '/ms/krakend-gateway-promo/v1/list').allowed, false);
  assert.equal(isAllowed(r, UA, '/pesawat/search?d=CGK').allowed, false);
  assert.equal(isAllowed(r, UA, '/pesawat').allowed, true);
  assert.equal(isAllowed(r, UA, '/en-id/pesawat/x').allowed, false);
});

test('Google-style Disallow beats shorter Allow; longest match wins', () => {
  const r = parseRobots('User-agent: *\nAllow: /travel/\nDisallow: /travel/flights/search\nDisallow: /travel/flights/s/');
  assert.equal(isAllowed(r, UA, '/travel/flights/search?tfs=abc').allowed, false);
  assert.equal(isAllowed(r, UA, '/travel/flights/s/xyz').allowed, false);
  assert.equal(isAllowed(r, UA, '/travel/explore').allowed, true);
});

test('equal-length tie goes to Allow; $ anchors the end', () => {
  const r = parseRobots('User-agent: *\nDisallow: /page\nAllow: /page\nDisallow: /*.pdf$');
  assert.equal(isAllowed(r, UA, '/page').allowed, true);
  assert.equal(isAllowed(r, UA, '/files/a.pdf').allowed, false);
  assert.equal(isAllowed(r, UA, '/files/a.pdf?x=1').allowed, true);
});

test('a group for our own product token overrides *', () => {
  const r = parseRobots('User-agent: *\nAllow: /\n\nUser-agent: promo-radar\nUser-agent: otherbot\nDisallow: /promo\n');
  assert.equal(isAllowed(r, UA, '/promo').allowed, false);
  assert.equal(isAllowed(r, 'somebot/1.0', '/promo').allowed, true);
});

test('Skyscanner-style /transport/* is blocked', () => {
  const r = parseRobots('User-agent: *\nDisallow: /transport/*\n');
  assert.equal(isAllowed(r, UA, '/transport/flights/cgk/dps/270110/').allowed, false);
});

function fakeFetch(map) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const entry = map[url];
    if (entry instanceof Error) throw entry;
    return { status: entry.status, text: async () => entry.body || '' };
  };
  fn.calls = calls;
  return fn;
}

test('RobotsCache: 404 allows, 5xx and network errors deny, results are cached', async () => {
  const f = fakeFetch({
    'https://a.test/robots.txt': { status: 404 },
    'https://b.test/robots.txt': { status: 503 },
    'https://c.test/robots.txt': new Error('ECONNRESET'),
    'https://d.test/robots.txt': { status: 200, body: 'User-agent: *\nDisallow: /private' },
  });
  const cache = new RobotsCache({ userAgent: UA, fetchImpl: f });
  assert.equal((await cache.check('https://a.test/promo')).allowed, true);
  assert.equal((await cache.check('https://b.test/promo')).allowed, false);
  assert.equal((await cache.check('https://c.test/promo')).allowed, false);
  assert.equal((await cache.check('https://d.test/private/x')).allowed, false);
  assert.equal((await cache.check('https://d.test/public')).allowed, true);
  assert.equal(f.calls.filter((u) => u.startsWith('https://d.test')).length, 1);
});
