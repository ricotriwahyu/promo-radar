const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const u = require('../src/sources/parse-utils');
const kai = require('../src/sources/kai');
const airasia = require('../src/sources/airasia');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');

test('parseDate handles Indonesian, English, ISO and d/m/y', () => {
  assert.equal(u.parseDate('31 Januari 2027'), '2027-01-31');
  assert.equal(u.parseDate('5 Nov 2028'), '2028-11-05');
  assert.equal(u.parseDate('1 Agustus 2027'), '2027-08-01');
  assert.equal(u.parseDate('17 December 2026'), '2026-12-17');
  assert.equal(u.parseDate('2027-03-09'), '2027-03-09');
  assert.equal(u.parseDate('09/03/2027'), '2027-03-09');
  assert.equal(u.parseDate('besok'), null);
});

test('parseValidity finds "until" dates and ranges', () => {
  assert.deepEqual(u.parseValidity('Berlaku hingga 21 Desember 2026'), { validFrom: null, validUntil: '2026-12-21' });
  assert.deepEqual(u.parseValidity('valid until 3 March 2027'), { validFrom: null, validUntil: '2027-03-03' });
  assert.deepEqual(u.parseValidity('Periode 1 - 31 Januari 2027'), { validFrom: '2027-01-01', validUntil: '2027-01-31' });
  assert.deepEqual(u.parseValidity('Periode 20 Desember 2026 - 5 Januari 2027'), { validFrom: '2026-12-20', validUntil: '2027-01-05' });
});

test('parseRupiah understands dots, rb and juta', () => {
  assert.equal(u.parseRupiah('Rp 1.250.000'), 1250000);
  assert.equal(u.parseRupiah('IDR 150rb'), 150000);
  assert.equal(u.parseRupiah('Rp50 ribu'), 50000);
  assert.equal(u.parseRupiah('Rp 1,5 juta'), 1500000);
  assert.equal(u.parseRupiah('Rp 499.000,00'), 499000);
  assert.equal(u.parseRupiah('gratis'), null);
});

test('parseDiscount: percent, amount and foreign-currency text', () => {
  assert.equal(u.parseDiscount('Diskon 20% untuk tiket masuk').pct, 20);
  assert.equal(u.parseDiscount('25% OFF* All-in Fare').pct, 25);
  assert.equal(u.parseDiscount('Beli duluan, hemat sampe 40% !').pct, 40);
  assert.equal(u.parseDiscount('Potongan Rp100.000 untuk pengguna baru').amountIdr, 100000);
  assert.equal(u.parseDiscount('cashback hingga Rp 75rb').amountIdr, 75000);
  const rm = u.parseDiscount('Use code for RM5 OFF your first trip');
  assert.equal(rm.pct, null);
  assert.equal(rm.amountIdr, null);
  assert.equal(rm.text, 'RM5 OFF');
});

test('parseMinSpend and parseCode', () => {
  assert.equal(u.parseMinSpend('Min. transaksi Rp 500.000'), 500000);
  assert.equal(u.parseMinSpend('minimum purchase IDR 1.000.000'), 1000000);
  assert.equal(u.parseCode('Use code [NEW2RIDE] for RM5 OFF'), 'NEW2RIDE');
  assert.equal(u.parseCode('Promo Code: FLYRIDE5'), 'FLYRIDE5');
  assert.equal(u.parseCode('Gunakan kode LIBURANHEMAT saat bayar'), 'LIBURANHEMAT');
  assert.equal(u.parseCode('Kode promo berlaku untuk semua rute'), null);
  assert.equal(u.parseCode('Tanpa kode'), null);
});

test('KAI listing: cards, dedupe, absolute links, validity, page count', () => {
  const html = fixture('kai-list.html');
  const items = kai.parseList(html);
  assert.equal(items.length, 3);
  assert.deepEqual(items.map((i) => i.externalId), ['/promo/diskon-contoh-hotel-semarang', '/promo/potongan-kereta-contoh', '/promo/acara-contoh']);
  assert.equal(items[0].discountPct, 25);
  assert.equal(items[0].validUntil, '2027-01-31');
  assert.equal(items[1].link, 'https://www.kai.id/promo/potongan-kereta-contoh');
  assert.equal(items[0].image, 'https://example.test/a.webp');
  assert.equal(items[1].discountAmountIdr, 50000);
  assert.equal(items[1].validUntil, '2028-11-05');
  assert.equal(items[2].validUntil, null);
  assert.equal(kai.parsePageCount(html), 3);
  assert.equal(kai.listUrl(1), 'https://www.kai.id/promo');
  assert.equal(kai.listUrl(2), 'https://www.kai.id/promo?page=2');
});

test('KAI detail: description, terms list, code, min spend, validity', () => {
  const d = kai.parseDetail(fixture('kai-detail.html'));
  assert.equal(d.title, 'Diskon 25% di Contoh Hotel Semarang');
  assert.match(d.description, /Penawaran Khusus/);
  assert.match(d.description, /kode promo: KERETA25/);
  assert.doesNotMatch(d.description, /Minimal transaksi/);
  assert.equal(d.terms.split('\n').length, 3);
  assert.equal(d.code, 'KERETA25');
  assert.equal(d.discountPct, 25);
  assert.equal(d.minSpendIdr, 500000);
  assert.equal(d.validUntil, '2027-01-31');
});

test('AirAsia promotions: skips tabs and timers, finds code, % and links', () => {
  const items = airasia.parseList(fixture('airasia-promotions.html'), 'https://static.airasia.com/seo/promotions/id/id/index.html');
  assert.equal(items.length, 3);
  const [hemat, route, change] = items;
  assert.equal(hemat.title, 'Terbang Hemat');
  assert.equal(hemat.code, 'HEMAT30');
  assert.equal(hemat.discountPct, 30);
  assert.equal(hemat.minSpendIdr, 1000000);
  assert.equal(hemat.validUntil, '2027-02-28');
  assert.equal(route.title, 'Pontianak');
  assert.match(route.description, /Terbang dari Jakarta/);
  assert.doesNotMatch(route.description, /Starting in/);
  assert.equal(route.discountPct, 15);
  assert.equal(route.link, 'https://www.airasia.com/flights/search/?origin=CGK&destination=PNK');
  assert.equal(change.link, 'https://static.airasia.com/aa/about-us/id/id/zero-change-fee.html');
  assert.equal(change.discountPct, null);
  // Stable ids across runs
  assert.equal(airasia.parseList(fixture('airasia-promotions.html'))[0].externalId, hemat.externalId);
});
