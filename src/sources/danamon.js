const cheerio = require('cheerio');
const { cleanText, extractFields } = require('./parse-utils');

// Bank Danamon's promo page. Server-rendered cards; robots.txt has no Disallow rules for it.
// The page mixes banking offers with travel ones, so only travel-related cards are kept.
const BASE = 'https://www.danamon.co.id';
const LIST = `${BASE}/id/promo`;

const TRAVEL = /travel|lounge|bandara|airport|luar negeri|overseas|hotel|resort|tiket|pesawat|penerbangan|flight|airline|liburan|wisata|holiday|kereta|garuda|airasia|citilink|traveloka|agoda|klook|trip/i;

function absolute(href) {
  try {
    return new URL(href, BASE).toString();
  } catch {
    return null;
  }
}

function parseList(html) {
  const $ = cheerio.load(html);
  const items = [];
  const seen = new Set();
  $('a.card-contents[href*="/promo/"]').each((_, el) => {
    const a = $(el);
    const link = absolute(a.attr('href'));
    const title = cleanText(a.find('.dcw-card-title').first().text());
    const category = cleanText(a.find('.dcw-card-subtitle').first().text());
    if (!title || !link || !TRAVEL.test(`${title} ${category}`)) return;
    const externalId = new URL(link).pathname;
    if (seen.has(externalId)) return;
    seen.add(externalId);
    const validityText = cleanText(a.find('.dcw-time-desc').first().text());
    const image = a.find('img.dcw-card-background').first().attr('src') || null;
    const fields = extractFields(`${title}. ${category}. Periode ${validityText}`);
    const methods = new Set(['Danamon', ...fields.paymentMethods]);
    if (/kartu kredit/i.test(category)) methods.add('Kartu Kredit');
    items.push({
      externalId,
      title,
      description: category && !/penawaran/i.test(category) ? category : null,
      link,
      image: image ? absolute(image) : null,
      ...fields,
      paymentMethods: [...methods],
    });
  });
  return items;
}

module.exports = {
  id: 'danamon',
  name: 'Danamon — Promo (travel)',
  homepage: LIST,
  kind: 'bank',
  bank: 'Danamon',
  listUrl: () => LIST,
  maxPages: 1,
  parseList,
};
