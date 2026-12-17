const kai = require('./kai');
const airasia = require('./airasia');
const bca = require('./bca');
const danamon = require('./danamon');
const swissbelhotel = require('./swissbelhotel');

const SOURCES = { kai, airasia, bca, danamon, swissbelhotel };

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
  { id: 'batikair', name: 'Batik Air', reason: '/id/promo answered HTTP 404; no other public promo page found.' },
  { id: 'transnusa', name: 'TransNusa', reason: 'Promo page is rendered in the browser by JavaScript; the HTML only says no promotions are available.' },
  { id: 'pelni', name: 'PELNI', reason: 'No public promo page (404).' },
  { id: 'asdp-ferizy', name: 'ASDP / Ferizy (ferries)', reason: 'Promo URLs answered HTTP 404.' },
  { id: 'krl-kaiwisata', name: 'KRL, KAI Wisata', reason: 'Connection failed during evaluation.' },
  { id: 'redbus', name: 'redBus (buses)', reason: 'Connection failed during evaluation.' },
  { id: 'trip-com', name: 'Trip.com deals', reason: 'The deals page loads its content with JavaScript; the HTML has no offers to parse.' },
  { id: 'misteraladin', name: 'Mister Aladin', reason: 'Tiny JavaScript shell page with no promo content in the HTML.' },
  { id: 'accor-santika-archipelago', name: 'Accor, Santika, Archipelago', reason: 'Promo URLs answered 404 or redirected to the homepage.' },
  { id: 'mandiri-cimb', name: 'Bank Mandiri, CIMB Niaga', reason: 'Promo lists are rendered by JavaScript; no promo cards in the HTML.' },
  { id: 'bank-mega', name: 'Bank Mega', reason: 'The page mentions promos but the HTML has no promo links to parse (loaded by script).' },
  { id: 'ocbc', name: 'OCBC', reason: 'Cards have no title text (image + "Selengkapnya" only), and robots.txt disallows every URL with a query string.' },
  { id: 'bni-bsi-permata', name: 'BNI, BSI, PermataBank', reason: 'robots.txt or the promo page answers HTTP 403 (bot protection).' },
  { id: 'bri-maybank-jenius', name: 'BRI, Maybank, Jenius', reason: 'Promo URLs redirected away or answered 404.' },
  { id: 'ewallets', name: 'OVO, DANA, GoPay', reason: 'No server-rendered promo list (404, connection failure, or blog only).' },
];

function getSources(ids) {
  return ids.map((id) => SOURCES[id]).filter(Boolean);
}

module.exports = { SOURCES, DROPPED, getSources };
