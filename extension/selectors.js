// All site-specific selectors live here, so a layout change is a one-file fix.
// Each site has:
//   match(location)  → true when this config applies
//   route(location, document) → { origin, destination, departDate?, returnDate? } or null
//   card / price / airline → CSS selectors for result cards (optional)
// When selectors find nothing, content.js falls back to scanning visible text for rupiah prices.
(function (root) {
  const yymmdd = (s) => (s && /^\d{6}$/.test(s) ? `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4, 6)}` : null);
  const dmy = (s) => {
    const m = String(s || '').match(/^(\d{2})[/-](\d{2})[/-](\d{4})$/);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
  };

  const SITES = [
    {
      id: 'google-flights',
      match: (loc) => /(^|\.)google\.[a-z.]+$/.test(loc.hostname) && loc.pathname.startsWith('/travel/flights'),
      route: (loc) => {
        // Links built by the panel use ?q=Flights from CGK to DPS on 2027-01-10 through 2027-01-15
        const q = new URL(loc.href).searchParams.get('q') || '';
        const m = q.match(/from\s+([A-Z]{3})\s+to\s+([A-Z]{3})(?:\s+on\s+(\d{4}-\d{2}-\d{2}))?(?:\s+through\s+(\d{4}-\d{2}-\d{2}))?/i);
        return m ? { origin: m[1].toUpperCase(), destination: m[2].toUpperCase(), departDate: m[3] || null, returnDate: m[4] || null } : null;
      },
      card: 'li[class] div[role="link"], ul[role="list"] > li',
      price: '[aria-label*="Rp"], [data-gs] span[role="text"], span[aria-label*="rupiah" i]',
      airline: 'div[class] > span:not([aria-label])',
    },
    {
      id: 'skyscanner',
      match: (loc) => /(^|\.)skyscanner\./.test(loc.hostname) && loc.pathname.includes('/transport/flights/'),
      route: (loc) => {
        const m = loc.pathname.match(/\/transport\/flights\/([a-z]{3})\/([a-z]{3})\/(\d{6})\/?(\d{6})?/i);
        return m ? { origin: m[1].toUpperCase(), destination: m[2].toUpperCase(), departDate: yymmdd(m[3]), returnDate: yymmdd(m[4]) } : null;
      },
      card: '[data-testid*="ticket" i], [class*="FlightsTicket"]',
      price: '[data-testid*="price" i], [class*="Price_mainPriceContainer"] span',
      airline: '[data-testid*="carrier" i], [class*="LogoImage"] img[alt]',
    },
    {
      id: 'airasia',
      match: (loc) => loc.hostname.endsWith('airasia.com') && loc.pathname.includes('/flights/'),
      route: (loc) => {
        const p = new URL(loc.href).searchParams;
        const o = p.get('origin'), d = p.get('destination');
        return o && d ? { origin: o.toUpperCase(), destination: d.toUpperCase(), departDate: dmy(p.get('departDate')), returnDate: dmy(p.get('returnDate')) } : null;
      },
      card: '[id*="fare-card" i], [class*="FareCard"], [class*="flight-card" i]',
      price: '[class*="Price"], [id*="price" i]',
      airline: null,
    },
    {
      id: 'citilink',
      match: (loc) => loc.hostname.endsWith('citilink.co.id'),
      route: () => null,
      card: '[class*="flight-list"] li, [class*="flight-item"]',
      price: '[class*="price"]',
      airline: null,
    },
    {
      id: 'garuda',
      match: (loc) => loc.hostname.endsWith('garuda-indonesia.com'),
      route: () => null,
      card: '[class*="flight-row"], [class*="bound-row"]',
      price: '[class*="price"]',
      airline: null,
    },
    {
      id: 'lionair',
      match: (loc) => loc.hostname.endsWith('lionair.co.id'),
      route: () => null,
      card: '[class*="flight"] tr, [class*="flight-item"]',
      price: '[class*="price"], [class*="fare"]',
      airline: null,
    },
  ];

  root.PriceSelectors = { SITES, yymmdd, dmy };
  if (typeof module === 'object' && module.exports) module.exports = root.PriceSelectors;
})(typeof self !== 'undefined' ? self : globalThis);
