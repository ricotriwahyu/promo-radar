const cheerio = require('cheerio');
const { cleanText, extractFields } = require('./parse-utils');

// Swiss-Belhotel International "Offers": hotel packages plus bank and airline partner offers.
// Server-rendered; robots.txt has "User-agent: *" with no Disallow rules.
const BASE = 'https://www.swiss-belhotel.com';
const LIST = `${BASE}/offers`;

function absolute(href) {
  try {
    return new URL(href, BASE).toString();
  } catch {
    return null;
  }
}

/** Each offer is a ".caption-container" (title, blurb, "SEE MORE" link) next to an ".image-container". */
function parseList(html) {
  const $ = cheerio.load(html);
  const items = [];
  const seen = new Set();
  $('.caption-container').each((_, el) => {
    const card = $(el);
    const href = card.find('a[href*="/offers/"]').first().attr('href') || card.prev().find('a[href*="/offers/"]').first().attr('href');
    const link = href ? absolute(href) : null;
    const title = cleanText(card.find('.caption-title').first().text());
    if (!title || !link) return;
    const externalId = new URL(link).pathname;
    // The same offer is repeated under several tabs (all / packages / bank / airline).
    if (seen.has(externalId)) return;
    seen.add(externalId);
    const description = cleanText(card.find('.caption-text').first().text()).slice(0, 600);
    const imgHolder = card.prev().find('[data-image-url]').first();
    const image = imgHolder.attr('data-image-url') || card.prev().find('img').first().attr('data-src') || null;
    const fields = extractFields(`${title}. ${description}`);
    items.push({
      externalId,
      title,
      description: description || null,
      link,
      image: image ? absolute(image) : null,
      ...fields,
    });
  });
  return items;
}

module.exports = {
  id: 'swissbelhotel',
  name: 'Swiss-Belhotel — Offers',
  homepage: LIST,
  kind: 'hotel',
  listUrl: () => LIST,
  maxPages: 1,
  parseList,
};
