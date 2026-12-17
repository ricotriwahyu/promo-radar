const cheerio = require('cheerio');
const { cleanText, parseDate, extractFields, parsePaymentMethods } = require('./parse-utils');

// BCA's promo site, "Travel and Leisure" category. Server-rendered (Next.js streaming HTML).
// robots.txt at promo.bca.co.id: "Allow: /" with "Disallow: /*/search" (search pages are never requested).
const BASE = 'https://promo.bca.co.id';
const LIST = `${BASE}/id/all/c/travel`;

function absolute(href) {
  try {
    return new URL(href, BASE).toString();
  } catch {
    return null;
  }
}

/** Listing: a grid of cards with a cover image, a title link and "Periode 18 - 31 Des 2026". */
function parseList(html) {
  const $ = cheerio.load(html);
  const items = [];
  const seen = new Set();
  $('[class*="cardPromo__info"]').each((_, el) => {
    const info = $(el);
    const a = info.find('h3 a[href]').first();
    const title = cleanText(a.text());
    const link = absolute(a.attr('href'));
    if (!title || !link) return;
    const externalId = new URL(link).pathname;
    if (seen.has(externalId)) return;
    seen.add(externalId);
    const validityText = cleanText(info.find('[class*="cardPromo__date"]').text());
    const image = info.parent().find('figure img').first().attr('src') || null;
    const fields = extractFields(`${title}. ${validityText}`);
    items.push({
      externalId,
      title,
      link,
      image: image ? absolute(image) : null,
      ...fields,
      validUntil: fields.validUntil || parseDate(validityText),
      // Every promo on this site is a BCA promo, even when the card does not say so.
      paymentMethods: fields.paymentMethods.length ? fields.paymentMethods : ['BCA'],
    });
  });
  return items;
}

/** Highest "?page=N" in the pagination links. */
function parsePageCount(html) {
  let max = 1;
  for (const m of String(html).matchAll(/href="\/id\/all\/c\/travel\?page=(\d+)"/g)) max = Math.max(max, Number(m[1]));
  return max;
}

/** Detail page: title, validity, "Bagi Pengguna" (payment methods) and the description/terms block. */
function parseDetail(html) {
  const $ = cheerio.load(html);
  const h1 = $('h1').first();
  const title = cleanText(h1.text());
  const validityText = cleanText(h1.next().text());

  const users = $('h3')
    .filter((_, el) => /bagi pengguna/i.test($(el).text()))
    .first()
    .next()
    .find('a')
    .map((_, a) => cleanText($(a).text()))
    .get()
    .filter(Boolean);

  const block = $('.promo').first();
  const terms = block
    .find('li')
    .map((_, li) => cleanText($(li).text()))
    .get()
    .filter(Boolean);
  const copy = block.clone();
  copy.find('ul, ol').remove();
  const description = cleanText(copy.text())
    .replace(/syarat\s*(?:&|dan)\s*ketentuan\s*:?/i, '·')
    .replace(/\s*·\s*$/, '')
    .slice(0, 800);

  const fields = extractFields(`${title} ${description} ${terms.join(' ')} ${validityText}`);
  const methods = [...new Set([...parsePaymentMethods(users.join(', ')), ...fields.paymentMethods, 'BCA'])];
  return {
    title: title || null,
    description,
    terms: terms.join('\n'),
    ...fields,
    validUntil: fields.validUntil || parseDate(validityText),
    paymentMethods: methods,
  };
}

module.exports = {
  id: 'bca',
  name: 'BCA — Promo Travel & Leisure',
  homepage: LIST,
  kind: 'bank',
  bank: 'BCA',
  listUrl: (page) => (page > 1 ? `${LIST}?page=${page}` : LIST),
  maxPages: 2,
  parseList,
  parsePageCount,
  parseDetail,
};
