const crypto = require('node:crypto');
const cheerio = require('cheerio');
const { cleanText, extractFields } = require('./parse-utils');

// AirAsia's Indonesian promotions page. www.airasia.com/promotions/id/id redirects to a
// static, server-rendered copy on static.airasia.com; robots.txt is checked on both hosts.
const LIST_URL = 'https://www.airasia.com/promotions/id/id';

function absolute(href, base) {
  try {
    return new URL(href, base).toString();
  } catch {
    return null;
  }
}

/** Each promotion is a ".carousel-card" with a title, a blurb, a CTA link and sometimes "25% OFF*". */
function parseList(html, pageUrl = LIST_URL) {
  const $ = cheerio.load(html);
  const items = [];
  $('.carousel-card').each((_, el) => {
    const card = $(el);
    const texts = card
      .find('p')
      .map((__, p) => cleanText($(p).text()))
      .get()
      // Countdown labels ("Starting in", "Mulai dalam") and placeholders are not content.
      .filter((t) => t && !/^(starting in|mulai dalam|berakhir dalam|ends in|\.\.\.|…)$/i.test(t));
    const aria = cleanText(card.find('[aria-label]').first().attr('aria-label') || '').replace(/\s+at\s*(M Y R|I D R)?\s*$/i, '');
    const title = texts[0] || aria;
    if (!title) return;
    const description = texts.slice(1).join(' · ');
    const href = card.find('a[href]').first().attr('href') || '';
    const link = /^javascript:|\/undefined$/i.test(href) || !href ? null : absolute(href, pageUrl);
    // Category tabs ("Ride", "Rewards") render as empty cards with no link: skip them.
    if (!description && !link) return;
    const image = card.find('img').first().attr('src') || null;
    const fields = extractFields(`${title} ${description} ${aria}`);
    // Cards have no stable id: hash title + link so the same card dedupes across runs.
    const externalId = crypto.createHash('sha1').update(`${title}|${link || ''}`).digest('hex').slice(0, 16);
    items.push({ externalId, title, description, link, image: image ? absolute(image, pageUrl) : null, ...fields });
  });
  return items;
}

module.exports = {
  id: 'airasia',
  name: 'AirAsia — Promosi (ID)',
  homepage: LIST_URL,
  kind: 'airline',
  listUrl: () => LIST_URL,
  maxPages: 1,
  parseList,
};
