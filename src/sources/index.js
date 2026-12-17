const kai = require('./kai');
const airasia = require('./airasia');

const SOURCES = { kai, airasia };

// Sources that were evaluated and dropped. They are listed in the panel and the README so the
// choice is visible. The watcher never requests them.
const DROPPED = [
  { id: 'traveloka', name: 'Traveloka', reason: 'robots.txt: "User-agent: * / Disallow: /".' },
  { id: 'tiket', name: 'tiket.com promo pages', reason: 'robots.txt allows /promo, but plain requests get HTTP 403 with a "Robot atau manusia?" challenge page. Promo data comes from */krakend-gateway-promo, which robots.txt disallows.' },
  { id: 'citilink', name: 'Citilink', reason: 'robots.txt allows /promo, but the page answers HTTP 406 to a non-browser client.' },
  { id: 'garuda', name: 'Garuda Indonesia', reason: 'robots.txt allows everything, but /special-offers answers HTTP 403 to a non-browser client.' },
  { id: 'pelita-superairjet', name: 'Pelita Air, Super Air Jet', reason: 'Even robots.txt answers HTTP 403 (bot protection).' },
  { id: 'lionair', name: 'Lion Air', reason: 'Reachable, but "Promosi Perjalanan" is a grid of destination images with no promo text, codes or dates to parse.' },
  { id: 'pegipegi', name: 'Pegipegi', reason: 'Connection failed during evaluation.' },
  { id: 'kai-booking', name: 'booking.kai.id', reason: 'Cloudflare block page. Not needed: the promo pages are on www.kai.id.' },
  { id: 'google-flights', name: 'Google Flights', reason: 'robots.txt disallows /travel/flights/search and /travel/flights/s/; prices come from an internal RPC. Covered by the price logger extension and deep links instead.' },
  { id: 'skyscanner', name: 'Skyscanner', reason: 'robots.txt disallows /transport/*; plain requests are redirected to a bot check. Covered by the extension and deep links.' },
];

function getSources(ids) {
  return ids.map((id) => SOURCES[id]).filter(Boolean);
}

module.exports = { SOURCES, DROPPED, getSources };
