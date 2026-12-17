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

/**
 * Prices for each day in the window, as if checked once a day.
 * Deterministic for a given route and day, so tests and screenshots are stable.
 */
function syntheticSeries(origin, destination, { days = 30, endDate = new Date() } = {}) {
  const base = baseFare(origin, destination);
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date(endDate.getTime() - i * 86400000);
    const iso = day.toISOString().slice(0, 10);
    const r = rng(hashSeed(`${origin}${destination}${iso}`));
    const weekly = Math.sin((day.getUTCDay() / 7) * Math.PI * 2) * 0.06;
    let factor = 1 + weekly + (r() - 0.5) * 0.18;
    if (r() > 0.93) factor *= 0.72; // occasional flash sale, so the alert rules have something to fire on
    const depart = new Date(day.getTime() + (14 + Math.floor(r() * 30)) * 86400000).toISOString().slice(0, 10);
    out.push({
      origin,
      destination,
      departDate: depart,
      airline: AIRLINES[Math.floor(r() * AIRLINES.length)],
      priceIdr: Math.round((base * factor) / 1000) * 1000,
      observedAt: `${iso}T0${Math.floor(r() * 9)}:00:00.000Z`,
    });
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
    return syntheticSeries(origin, destination, { days: 1 });
  },
  syntheticSeries,
};
