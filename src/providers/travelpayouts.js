// Travelpayouts (Aviasales Data API) — an official, documented price API.
// Active only when TRAVELPAYOUTS_TOKEN is set in .env. Without a token it is never called.
// Docs: https://support.travelpayouts.com/hc/en-us/articles/203956163

const ENDPOINT = 'https://api.travelpayouts.com/aviasales/v3/prices_for_dates';

function createTravelpayouts({ token, fetchImpl = fetch, userAgent }) {
  return {
    id: 'travelpayouts',
    label: 'Travelpayouts (official API)',
    isDemo: false,
    isActive: () => Boolean(token),

    async getPrices({ origin, destination, month }) {
      if (!token) throw new Error('TRAVELPAYOUTS_TOKEN is not set');
      const params = new URLSearchParams({
        origin,
        destination,
        currency: 'idr',
        sorting: 'price',
        limit: '30',
        one_way: 'true',
      });
      if (month) params.set('departure_at', month);
      const res = await fetchImpl(`${ENDPOINT}?${params}`, {
        headers: { 'x-access-token': token, 'user-agent': userAgent || 'promo-radar', accept: 'application/json' },
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw new Error(`Travelpayouts answered ${res.status}`);
      const json = await res.json();
      if (json.success === false) throw new Error(`Travelpayouts error: ${json.error || 'unknown'}`);
      const now = new Date().toISOString();
      return (json.data || [])
        .filter((d) => Number.isFinite(Number(d.price)))
        .map((d) => ({
          origin: d.origin_airport || d.origin || origin,
          destination: d.destination_airport || d.destination || destination,
          departDate: d.departure_at ? String(d.departure_at).slice(0, 10) : null,
          returnDate: d.return_at ? String(d.return_at).slice(0, 10) : null,
          airline: d.airline || null,
          priceIdr: Math.round(Number(d.price)),
          url: d.link ? `https://www.aviasales.com${d.link}` : null,
          observedAt: now,
        }));
    },
  };
}

module.exports = { createTravelpayouts, ENDPOINT };
