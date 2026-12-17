const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const u = require('../src/sources/parse-utils');
const bca = require('../src/sources/bca');
const danamon = require('../src/sources/danamon');
const swissbelhotel = require('../src/sources/swissbelhotel');
const { SOURCES, DROPPED } = require('../src/sources');
const { openDb } = require('../src/db');
const { createStore } = require('../src/store');
const { createPoliteFetch } = require('../src/polite-fetch');
const { runSource } = require('../src/watcher');
const { loadConfig } = require('../src/config');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');

test('parsePaymentMethods finds banks, networks and wallets without everyday-word false positives', () => {
  assert.deepEqual(u.parsePaymentMethods('Bagi pengguna myBCA, QRIS dan Kartu Kredit BCA'), ['BCA', 'QRIS', 'Kartu Kredit']);
  assert.deepEqual(u.parsePaymentMethods('Bayar pakai GoPay, OVO atau DANA'), ['GoPay', 'OVO', 'DANA']);
  assert.deepEqual(u.parsePaymentMethods('Kartu kredit Mandiri dan BNI, Visa atau Mastercard'), ['Mandiri', 'BNI', 'Visa', 'Mastercard', 'Kartu Kredit']);
  // "dana" (funds), "mandiri" (independent) and a travel visa are not payment methods
  assert.deepEqual(u.parsePaymentMethods('Pengembalian dana untuk wisatawan mandiri, visa on arrival tersedia'), []);
});

test('parseValidity handles BCA-style ranges with abbreviated months', () => {
  assert.deepEqual(u.parseValidity('Periode 18 - 31 Des 2026'), { validFrom: '2026-12-18', validUntil: '2026-12-31' });
  assert.deepEqual(u.parseValidity('Periode 01 Mei 2026 - 30 Jan 2027'), { validFrom: '2026-05-01', validUntil: '2027-01-30' });
  assert.deepEqual(u.parseValidity('Berlaku Hingga 31 Mar 2027'), { validFrom: null, validUntil: '2027-03-31' });
});

test('BCA list: cards, absolute links and images, validity, discounts, pagination', () => {
  const items = bca.parseList(fixture('bca-list.html'));
  assert.equal(items.length, 3);
  const [hotel, park, resort] = items;
  assert.equal(hotel.externalId, '/id/all/2026/12/16/16/Contoh-Hotel');
  assert.equal(hotel.link, 'https://promo.bca.co.id/id/all/2026/12/16/16/Contoh-Hotel');
  assert.equal(hotel.image, 'https://cdn.example.test/promo/contoh-hotel-thumb.jpg');
  assert.equal(hotel.discountPct, 20);
  assert.deepEqual([hotel.validFrom, hotel.validUntil], ['2026-12-18', '2026-12-31']);
  assert.deepEqual(hotel.paymentMethods, ['BCA']);
  assert.equal(park.discountAmountIdr, 75000);
  assert.equal(park.validUntil, '2027-01-30');
  assert.equal(resort.image, 'https://promo.bca.co.id/img/resort.jpg');
  assert.deepEqual(resort.paymentMethods, ['BCA', 'QRIS']);
  assert.equal(bca.parsePageCount(fixture('bca-list.html')), 7);
  assert.equal(bca.listUrl(2), 'https://promo.bca.co.id/id/all/c/travel?page=2');
});

test('BCA detail: payment methods from "Bagi Pengguna", terms, code and min spend', () => {
  const d = bca.parseDetail(fixture('bca-detail.html'));
  assert.equal(d.title, 'Contoh Hotel Bandung - Diskon 20% Akhir Tahun');
  assert.deepEqual(d.paymentMethods, ['BCA', 'QRIS', 'Kartu Kredit']);
  assert.equal(d.code, 'CONTOH20');
  assert.equal(d.minSpendIdr, 1000000);
  assert.equal(d.validUntil, '2026-12-31');
  assert.match(d.description, /Lokasi: Contoh Hotel/);
  assert.doesNotMatch(d.description, /Syarat/);
  assert.equal(d.terms.split('\n').length, 3);
});

test('Danamon: keeps only travel cards, dedupes, adds card type', () => {
  const items = danamon.parseList(fixture('danamon-promo.html'));
  assert.deepEqual(items.map((i) => i.title), ['Cashback 10% Tiket Pesawat JCB', 'Akses Lounge Bandara Contoh']);
  const [card, lounge] = items;
  assert.equal(card.discountPct, 10);
  assert.deepEqual(card.paymentMethods, ['Danamon', 'JCB', 'Kartu Kredit']);
  assert.equal(card.description, 'Kartu Kredit');
  assert.equal(card.image, 'https://www.danamon.co.id/-/media/promo/contoh-travel.jpg?h=378&w=1512');
  assert.deepEqual([card.validFrom, card.validUntil], ['2026-01-01', '2027-09-30']);
  assert.equal(lounge.description, null); // "Penawaran Khusus" is a label, not a description
});

test('Swiss-Belhotel: offers with images, deduped across tabs, discounts and card networks', () => {
  const items = swissbelhotel.parseList(fixture('swissbelhotel-offers.html'));
  assert.equal(items.length, 2);
  const [stay, bank] = items;
  assert.equal(stay.link, 'https://www.swiss-belhotel.com/offers/contoh-new-year');
  assert.equal(stay.image, 'https://cdn.example.test/offers/new-year.jpg');
  assert.equal(stay.discountPct, 35);
  assert.equal(bank.discountPct, 15);
  assert.equal(bank.validUntil, '2027-06-30');
  assert.deepEqual(bank.paymentMethods, ['Mastercard', 'Kartu Kredit']);
});

test('every source declares kind and a robots-checked homepage; dropped list explains each choice', () => {
  for (const s of Object.values(SOURCES)) {
    assert.ok(['train', 'airline', 'bank', 'hotel'].includes(s.kind), s.id);
    assert.match(s.homepage, /^https:\/\//);
  }
  assert.ok(DROPPED.length >= 20);
  for (const d of DROPPED) assert.ok(d.reason.length > 20, d.id);
  // A dropped source is never also an active one
  for (const d of DROPPED) assert.equal(SOURCES[d.id], undefined);
});

test('watcher stores kind, bank and payment methods for a bank source', async () => {
  const pages = {
    'https://promo.bca.co.id/robots.txt': 'User-agent: *\nAllow: /\nDisallow: /*/search',
    'https://promo.bca.co.id/id/all/c/travel': fixture('bca-list.html'),
    'https://promo.bca.co.id/id/all/c/travel?page=2': '<html></html>',
    'https://promo.bca.co.id/id/all/2026/12/16/16/Contoh-Hotel': fixture('bca-detail.html'),
  };
  const web = async (url) => {
    const body = pages[url];
    return { status: body ? 200 : 404, ok: !!body, headers: new Headers(), text: async () => body || 'nf' };
  };
  const store = createStore(openDb(':memory:'));
  const politeFetch = createPoliteFetch({ userAgent: 'promo-radar/test', hostDelayMs: 0, fetchImpl: web, sleepImpl: async () => {} });
  const r = await runSource(bca, { store, politeFetch, cfg: loadConfig({}) });
  assert.equal(r.status, 'ok');
  const hotel = store.hasPromo('bca', '/id/all/2026/12/16/16/Contoh-Hotel');
  assert.equal(hotel.kind, 'bank');
  assert.equal(hotel.bank, 'BCA');
  assert.deepEqual(hotel.paymentMethods, ['BCA', 'QRIS', 'Kartu Kredit']);
  assert.equal(hotel.code, 'CONTOH20');
  assert.equal(store.listPromos({ payment: 'QRIS' }).length >= 1, true);
});
