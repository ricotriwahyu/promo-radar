// Search-everywhere: builds search URLs for flight sites so the user opens them in their own browser.
// Nothing is fetched. Shared by the panel (browser) and the API (Node).
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DeepLinks = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const IATA = /^[A-Z]{3}$/;
  const ISO = /^\d{4}-\d{2}-\d{2}$/;

  function validateSearch(input) {
    const errors = [];
    const s = {
      origin: String(input.origin || '').trim().toUpperCase(),
      destination: String(input.destination || '').trim().toUpperCase(),
      departDate: String(input.departDate || '').trim(),
      returnDate: String(input.returnDate || '').trim() || null,
      adults: Number(input.adults ?? 1),
      children: Number(input.children ?? 0),
      infants: Number(input.infants ?? 0),
    };
    if (!IATA.test(s.origin)) errors.push('origin must be a 3-letter IATA code');
    if (!IATA.test(s.destination)) errors.push('destination must be a 3-letter IATA code');
    if (s.origin && s.origin === s.destination) errors.push('origin and destination must differ');
    if (!ISO.test(s.departDate) || Number.isNaN(Date.parse(s.departDate))) errors.push('departDate must be YYYY-MM-DD');
    if (s.returnDate && (!ISO.test(s.returnDate) || s.returnDate < s.departDate)) errors.push('returnDate must be YYYY-MM-DD and not before departDate');
    for (const k of ['adults', 'children', 'infants']) {
      if (!Number.isInteger(s[k]) || s[k] < 0 || s[k] > 9) errors.push(`${k} must be 0–9`);
    }
    if (s.adults < 1) errors.push('at least 1 adult');
    if (s.infants > s.adults) errors.push('infants cannot exceed adults');
    return { ok: errors.length === 0, errors, search: s };
  }

  const ymd = (iso) => iso.replace(/-/g, '');
  const yymmdd = (iso) => ymd(iso).slice(2);
  const dmy = (iso, sep) => iso.split('-').reverse().join(sep);

  const BUILDERS = [
    {
      id: 'google-flights',
      name: 'Google Flights',
      build: (s) => {
        const q = `Flights from ${s.origin} to ${s.destination} on ${s.departDate}` +
          (s.returnDate ? ` through ${s.returnDate}` : ' one way') +
          (s.adults > 1 ? ` ${s.adults} adults` : '') + (s.children ? ` ${s.children} children` : '');
        return `https://www.google.com/travel/flights?q=${encodeURIComponent(q)}&curr=IDR&hl=id`;
      },
    },
    {
      id: 'skyscanner',
      name: 'Skyscanner',
      build: (s) =>
        `https://www.skyscanner.co.id/transport/flights/${s.origin.toLowerCase()}/${s.destination.toLowerCase()}/${yymmdd(s.departDate)}/` +
        (s.returnDate ? `${yymmdd(s.returnDate)}/` : '') +
        `?adultsv2=${s.adults}&cabinclass=economy&childrenv2=${Array(s.children).fill(8).concat(Array(s.infants).fill(0)).join('|')}&currency=IDR`,
    },
    {
      id: 'tiket',
      name: 'tiket.com',
      build: (s) => {
        const p = new URLSearchParams({
          d: s.origin, a: s.destination, date: s.departDate,
          adult: s.adults, child: s.children, infant: s.infants, class: 'economy', dType: 'AIRPORT', aType: 'AIRPORT',
        });
        if (s.returnDate) p.set('returnDate', s.returnDate);
        return `https://www.tiket.com/pesawat/search?${p}`;
      },
    },
    {
      id: 'traveloka',
      name: 'Traveloka',
      build: (s) =>
        `https://www.traveloka.com/id-id/flight/fullsearch?ap=${s.origin}.${s.destination}` +
        `&dt=${dmy(s.departDate, '-')}.${s.returnDate ? dmy(s.returnDate, '-') : 'NA'}` +
        `&ps=${s.adults}.${s.children}.${s.infants}&sc=ECONOMY`,
    },
    {
      id: 'airasia',
      name: 'AirAsia',
      build: (s) => {
        const p = new URLSearchParams({
          origin: s.origin, destination: s.destination, departDate: dmy(s.departDate, '/'),
          tripType: s.returnDate ? 'R' : 'O', adult: s.adults, child: s.children, infant: s.infants,
          locale: 'id-id', currency: 'IDR',
        });
        if (s.returnDate) p.set('returnDate', dmy(s.returnDate, '/'));
        return `https://www.airasia.com/flights/search/?${p}`;
      },
    },
    {
      id: 'kayak',
      name: 'KAYAK',
      build: (s) =>
        `https://www.kayak.co.id/flights/${s.origin}-${s.destination}/${s.departDate}` +
        (s.returnDate ? `/${s.returnDate}` : '') +
        `/${s.adults}adults` + (s.children ? `/children-${Array(s.children).fill(11).join('-')}` : '') + '?sort=price_a',
    },
  ];

  function buildLinks(input) {
    const v = validateSearch(input);
    if (!v.ok) return { ok: false, errors: v.errors, links: [] };
    return { ok: true, errors: [], search: v.search, links: BUILDERS.map((b) => ({ id: b.id, name: b.name, url: b.build(v.search) })) };
  }

  return { validateSearch, buildLinks, SITES: BUILDERS.map((b) => ({ id: b.id, name: b.name })) };
});
