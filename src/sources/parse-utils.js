// Helpers that turn free-form promo copy (Indonesian or English) into structured fields.

const MONTHS = {
  januari: 1, january: 1, jan: 1,
  februari: 2, february: 2, feb: 2, pebruari: 2,
  maret: 3, march: 3, mar: 3,
  april: 4, apr: 4,
  mei: 5, may: 5,
  juni: 6, june: 6, jun: 6,
  juli: 7, july: 7, jul: 7,
  agustus: 8, august: 8, agu: 8, aug: 8, agt: 8,
  september: 9, sep: 9, sept: 9,
  oktober: 10, october: 10, okt: 10, oct: 10,
  november: 11, nov: 11, nopember: 11,
  desember: 12, december: 12, des: 12, dec: 12,
};

const pad = (n) => String(n).padStart(2, '0');

function cleanText(value) {
  return String(value || '')
    .replace(/ /g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "31 Januari 2027", "5 Nov 2028", "2027-01-31", "31/01/2027" → "2027-01-31" (or null). */
function parseDate(text) {
  const t = cleanText(text).toLowerCase();
  let m = t.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/(\d{1,2})[/.](\d{1,2})[/.](\d{4})/);
  if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  m = t.match(/(\d{1,2})\s+([a-z]+)\.?\s+(\d{4})/);
  if (m && MONTHS[m[2]]) return `${m[3]}-${pad(MONTHS[m[2]])}-${pad(m[1])}`;
  return null;
}

/** Finds a validity window like "Berlaku hingga 31 Januari 2027" or "Periode 1 - 31 Desember 2026". */
function parseValidity(text) {
  const t = cleanText(text);
  const range = t.match(
    /(?:periode|period|berlaku|valid)?[^0-9]{0,20}(\d{1,2})(?:\s+([A-Za-z]+))?(?:\s+(\d{4}))?\s*[-–—]\s*(\d{1,2})\s+([A-Za-z]+)\.?\s+(\d{4})/i,
  );
  if (range) {
    const until = parseDate(`${range[4]} ${range[5]} ${range[6]}`);
    if (until) {
      const fromMonth = range[2] && MONTHS[range[2].toLowerCase()] ? range[2] : range[5];
      const from = parseDate(`${range[1]} ${fromMonth} ${range[3] || range[6]}`);
      return { validFrom: from, validUntil: until };
    }
  }
  const until = t.match(
    /(?:berlaku\s+(?:hingga|sampai(?:\s+dengan)?|s\.?d\.?)|hingga|sampai|valid\s+(?:until|till|through)|until|ends?)\s*:?\s*(\d{1,2}\s+[A-Za-z]+\.?\s+\d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})/i,
  );
  if (until) return { validFrom: null, validUntil: parseDate(until[1]) };
  return { validFrom: null, validUntil: null };
}

/** "Rp 1.250.000", "IDR 150rb", "Rp50 ribu", "Rp 1,5 juta" → integer rupiah (or null). */
function parseRupiah(text) {
  const m = cleanText(text).match(/(?:rp\.?|idr)\s?(\d+(?:[.,]\d+)*)\s*(rb|ribu|k|jt|juta)?\b/i);
  if (!m) return null;
  const unit = (m[2] || '').toLowerCase();
  let raw = m[1];
  if (unit) {
    // "1,5 juta" → 1.5 ; "150" rb → 150
    raw = raw.replace(/\./g, '').replace(',', '.');
    const n = Number(raw);
    if (!Number.isFinite(n)) return null;
    const mult = unit === 'jt' || unit === 'juta' ? 1_000_000 : 1_000;
    return Math.round(n * mult);
  }
  const digits = raw.replace(/[.,](?=\d{3}\b)/g, '').replace(/[.,]\d{1,2}$/, '');
  const n = Number(digits.replace(/[^\d]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Discount: percentage and/or a rupiah amount, plus the raw phrase.
 * Matches "Diskon 20%", "25% OFF", "hemat sampe 40%", "potongan Rp 100.000", "cashback Rp50rb".
 */
function parseDiscount(text) {
  const t = cleanText(text);
  const out = { pct: null, amountIdr: null, text: null };
  const pct =
    t.match(/(?:diskon|discount|potongan|hemat|save|cashback|off|hingga|sampai|sampe|up to)[^%\d]{0,15}(\d{1,2}(?:[.,]\d+)?)\s*%/i) ||
    t.match(/(\d{1,2}(?:[.,]\d+)?)\s*%\s*(?:off|diskon|discount|cashback|lebih hemat)/i);
  if (pct) {
    out.pct = Number(pct[1].replace(',', '.'));
    out.text = cleanText(pct[0]);
  }
  const amount = t.match(/(?:diskon|discount|potongan|hemat|cashback|off|save)\s*(?:hingga|sampai|up to|s\.?d\.?)?\s*((?:rp\.?|idr)\s?\d[\d.,]*\s*(?:(?:rb|ribu|k|jt|juta)\b)?)/i) ||
    t.match(/((?:rp\.?|idr)\s?\d[\d.,]*\s*(?:(?:rb|ribu|k|jt|juta)\b)?)\s*(?:off|diskon)/i);
  if (amount) {
    out.amountIdr = parseRupiah(amount[1]);
    out.text = out.text || cleanText(amount[0]);
  }
  if (!out.text) {
    const foreign = t.match(/\b([A-Z]{2,3}\s?\d+(?:[.,]\d+)?)\s*off\b/i);
    if (foreign) out.text = cleanText(foreign[0]);
  }
  return out;
}

/** "Min. transaksi Rp 500.000", "minimum purchase IDR 1.000.000" → integer rupiah. */
function parseMinSpend(text) {
  const m = cleanText(text).match(
    /(?:min(?:imal|imum)?\.?)\s*(?:transaksi|pembelian|belanja|pemesanan|spend|purchase|order|transaction)?\s*:?\s*((?:rp\.?|idr)\s?\d[\d.,]*\s*(?:(?:rb|ribu|k|jt|juta)\b)?)/i,
  );
  return m ? parseRupiah(m[1]) : null;
}

const CODE_STOPWORDS = new Set(['HTTPS', 'HTTP', 'PROMO', 'KODE', 'CODE', 'VOUCHER', 'DISKON', 'BERLAKU']);

/** "Use code [NEW2RIDE]", "Kode promo: LIBURANHEMAT", "Promo Code: FLYRIDE5" → the code. */
function parseCode(text) {
  const t = cleanText(text);
  const candidates = [
    ...t.matchAll(/\[([A-Z0-9]{4,20})\]/g),
    ...t.matchAll(/(?:(?:use|pakai|gunakan|masukkan)\s+)?(?:kode(?:\s+(?:promo|voucher|kupon))?|(?:promo|voucher|coupon)\s*code|code)\s*[:：]?\s*\[?["“]?([A-Za-z0-9]{4,20})/gi),
  ].map((m) => m[1]);
  for (const c of candidates) {
    const code = c.toUpperCase();
    if (CODE_STOPWORDS.has(code)) continue;
    if (!/\d/.test(c) && c !== c.toUpperCase()) continue; // "Kode promo berlaku..." is a word, not a code
    return code;
  }
  return null;
}

// Banks, card networks and e-wallets named in promo copy. Case-sensitive where the name is also
// an everyday word ("dana" = funds, "mandiri" = independent).
const PAYMENT_METHODS = [
  ['BCA', /\b(?:my)?BCA\b|\bSakuku\b/],
  ['Mandiri', /\bMandiri\b|\bLivin'?\b/],
  ['BNI', /\bBNI\b/],
  ['BRI', /\bBRI(?:mo)?\b/],
  ['CIMB Niaga', /\bCIMB\b/],
  ['Danamon', /\bDanamon\b/i],
  ['Bank Mega', /\bBank Mega\b|\bMega (?:Card|Kartu|Visa|Travel Card)\b/i],
  ['OCBC', /\bOCBC\b/],
  ['Permata', /\bPermata(?:Bank)?\b/],
  ['Maybank', /\bMaybank\b/i],
  ['UOB', /\bUOB\b/],
  ['DBS', /\bDBS\b|\bdigibank\b/],
  ['BSI', /\bBSI\b/],
  ['Jenius', /\bJenius\b/],
  ['Visa', /\bVisa\b(?!\s+(?:on arrival|kunjungan|turis|application))/],
  ['Mastercard', /\bMaster[Cc]ard\b/],
  ['JCB', /\bJCB\b/],
  ['QRIS', /\bQRIS\b/],
  ['GoPay', /\bGoPay(?:Later)?\b/i],
  ['OVO', /\bOVO\b/],
  ['DANA', /\bDANA\b/],
  ['ShopeePay', /\bShopeePay\b|\bSPayLater\b/i],
  ['LinkAja', /\bLinkAja\b/i],
  ['Kartu Kredit', /\bkartu kredit\b|\bcredit cards?\b/i],
  ['Kartu Debit', /\bkartu debit\b|\bdebit cards?\b/i],
];
const PAYMENT_LABELS = PAYMENT_METHODS.map(([label]) => label);

/** "Bagi pengguna myBCA, QRIS dan Kartu Kredit BCA" → ["BCA", "QRIS", "Kartu Kredit"]. */
function parsePaymentMethods(text) {
  const t = cleanText(text);
  return PAYMENT_METHODS.filter(([, re]) => re.test(t)).map(([label]) => label);
}

/** Pulls every structured field out of a block of promo copy. */
function extractFields(text) {
  const discount = parseDiscount(text);
  const validity = parseValidity(text);
  return {
    code: parseCode(text),
    discountPct: discount.pct,
    discountAmountIdr: discount.amountIdr,
    discountText: discount.text,
    minSpendIdr: parseMinSpend(text),
    validFrom: validity.validFrom,
    validUntil: validity.validUntil,
    paymentMethods: parsePaymentMethods(text),
  };
}

module.exports = {
  cleanText, parseDate, parseValidity, parseRupiah, parseDiscount, parseMinSpend, parseCode, parsePaymentMethods, extractFields, PAYMENT_LABELS,
};
