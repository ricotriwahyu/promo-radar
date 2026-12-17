// Demo provider: SYNTHETIC prices, generated from a seeded random walk.
// It exists so the dashboard, history chart and alert engine work without any account.
// Nothing here comes from a real airline or OTA.

const AIRLINES = ['Demo Air', 'Sample Jet', 'Contoh Airways', 'Nusantara Demo'];

function hashSeed(str) {
  let h = 2166136261;
  for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

function rng(seed) {
  let s = seed || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
}

/** Rough base fare from the route string, between Rp600k and Rp2.4m. */
function baseFare(origin, destination) {
  return 600000 + (hashSeed(`${origin}${destination}`) % 1800) * 1000;
}

// Synthetic "sites" for the fare comparison view. Labelled as demo everywhere they appear.
const DEMO_SITES = ['demo-a', 'demo-b', 'demo-c'];

/**
 * Prices for each day in the window, as if checked once a day.
 * Deterministic for a given route and day, so tests and screenshots are stable.
 * With sites > 1, each day also gets one price per synthetic site, for other departure dates.
 */
function syntheticSeries(origin, destination, { days = 30, endDate = new Date(), sites = 1 } = {}) {
  const base = baseFare(origin, destination);
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date(endDate.getTime() - i * 86400000);
    const iso = day.toISOString().slice(0, 10);
    for (let k = 0; k < sites; k++) {
      const r = rng(hashSeed(`${origin}${destination}${iso}${k ? DEMO_SITES[k] : ''}`));
      const weekly = Math.sin((day.getUTCDay() / 7) * Math.PI * 2) * 0.06;
      let factor = 1 + weekly + (r() - 0.5) * 0.18 + k * 0.03;
      if (r() > 0.93) factor *= 0.72; // occasional flash sale, so the alert rules have something to fire on
      const ahead = k ? 3 + Math.floor(r() * 57) : 14 + Math.floor(r() * 30);
      const depart = new Date(day.getTime() + ahead * 86400000);
      // Weekend departures cost a little more, so the calendar heatmap has a pattern.
      if ([0, 5, 6].includes(depart.getUTCDay())) factor *= 1.08;
      out.push({
        origin,
        destination,
        departDate: depart.toISOString().slice(0, 10),
        airline: AIRLINES[Math.floor(r() * AIRLINES.length)],
        priceIdr: Math.round((base * factor) / 1000) * 1000,
        observedAt: `${iso}T0${Math.floor(r() * 9)}:${k}0:00.000Z`,
        ...(sites > 1 ? { site: DEMO_SITES[k] } : {}),
      });
    }
  }
  return out;
}

module.exports = {
  id: 'demo',
  label: 'Demo provider (synthetic data)',
  isDemo: true,
  isActive: () => true,
  async getPrices({ origin, destination }) {
    // The latest synthetic point only; backfill uses syntheticSeries directly.
    return syntheticSeries(origin, destination, { days: 1, sites: 3 });
  },
  syntheticSeries,
  DEMO_SITES,
};
