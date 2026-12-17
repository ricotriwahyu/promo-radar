// Validates the price message the extension sends to the panel.
// Used by the extension (before sending) and by the API (before storing), so both agree.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PriceMessage = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const TYPE = 'promo-radar/price';
  const IATA = /^[A-Z]{3}$/;
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  const SITES = ['google-flights', 'skyscanner', 'airasia', 'citilink', 'garuda', 'lionair', 'tiket', 'traveloka', 'other'];
  const MIN_PRICE = 50000; // Rp50k: anything lower is a fee or a parse error
  const MAX_PRICE = 200000000; // Rp200m
  const MAX_PRICES = 50;

  /**
   * Message: { type, site, url, origin, destination, departDate?, returnDate?, prices: [{ priceIdr, airline? }] }
   * Returns { ok, errors, value } with a cleaned value.
   */
  function validatePriceMessage(msg) {
    const errors = [];
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return { ok: false, errors: ['message must be an object'] };
    if (msg.type !== TYPE) errors.push(`type must be "${TYPE}"`);
    const site = String(msg.site || '');
    if (!SITES.includes(site)) errors.push(`site must be one of ${SITES.join(', ')}`);
    const origin = String(msg.origin || '').toUpperCase();
    const destination = String(msg.destination || '').toUpperCase();
    if (!IATA.test(origin)) errors.push('origin must be a 3-letter IATA code');
    if (!IATA.test(destination)) errors.push('destination must be a 3-letter IATA code');
    if (origin && origin === destination) errors.push('origin and destination must differ');
    const departDate = msg.departDate ? String(msg.departDate) : null;
    const returnDate = msg.returnDate ? String(msg.returnDate) : null;
    if (departDate && !ISO.test(departDate)) errors.push('departDate must be YYYY-MM-DD');
    if (returnDate && !ISO.test(returnDate)) errors.push('returnDate must be YYYY-MM-DD');
    let url = null;
    if (msg.url) {
      try {
        const u = new URL(String(msg.url));
        if (u.protocol !== 'https:') errors.push('url must be https');
        url = u.origin + u.pathname + u.search; // drop fragments
      } catch {
        errors.push('url is not a valid URL');
      }
    }
    if (!Array.isArray(msg.prices) || msg.prices.length === 0) errors.push('prices must be a non-empty array');
    else if (msg.prices.length > MAX_PRICES) errors.push(`at most ${MAX_PRICES} prices per message`);
    const prices = [];
    for (const [i, p] of (Array.isArray(msg.prices) ? msg.prices.slice(0, MAX_PRICES) : []).entries()) {
      const n = Number(p && p.priceIdr);
      if (!Number.isInteger(n) || n < MIN_PRICE || n > MAX_PRICE) {
        errors.push(`prices[${i}].priceIdr must be an integer between ${MIN_PRICE} and ${MAX_PRICE}`);
        continue;
      }
      const airline = p.airline ? String(p.airline).replace(/[<>]/g, '').trim().slice(0, 60) : null;
      prices.push({ priceIdr: n, airline });
    }
    if (errors.length) return { ok: false, errors };
    return { ok: true, errors: [], value: { type: TYPE, site, url, origin, destination, departDate, returnDate, prices } };
  }

  /** "Rp 1.234.567", "IDR 1,234,567", "Rp1,2 jt" → 1234567 (or null). */
  function parseIdr(text) {
    const t = String(text || '').replace(/ /g, ' ');
    const m = t.match(/(?:Rp\.?|IDR)\s?(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(jt|juta|rb|ribu|k)?/i);
    if (!m) return null;
    const unit = (m[2] || '').toLowerCase();
    if (unit) {
      const n = Number(m[1].replace(/\./g, '').replace(',', '.'));
      return Math.round(n * (unit === 'jt' || unit === 'juta' ? 1e6 : 1e3));
    }
    const n = Number(m[1].replace(/[.,]/g, ''));
    return Number.isFinite(n) ? n : null;
  }

  return { TYPE, SITES, validatePriceMessage, parseIdr };
});
