const cheerio = require('cheerio');
const { cleanText, parseDate, extractFields } = require('./parse-utils');

// KAI (PT Kereta Api Indonesia) publishes "Kegiatan dan Promo" as server-rendered HTML.
// robots.txt at www.kai.id: "User-Agent: * / Allow: /" (checked again on every run).
const BASE = 'https://www.kai.id';

function absolute(href) {
  try {
    const u = new URL(href, BASE);
    // Next.js image proxy ("/_next/image?url=<original>&w=..."): keep the original image URL.
    if (u.pathname === '/_next/image' && u.searchParams.get('url')) return new URL(u.searchParams.get('url'), BASE).toString();
    return u.toString();
  } catch {
    return null;
  }
}

/** Listing page: one card per promo (title, link, image, "Berlaku hingga ..."). */
function parseList(html) {
  const $ = cheerio.load(html);
  const items = [];
  $('a[href*="/promo/"]').each((_, el) => {
    const a = $(el);
    const title = cleanText(a.find('h3').first().text());
    const link = absolute(a.attr('href'));
    if (!title || !link) return;
    const validityText = cleanText(a.find('span').last().text());
    const img = a.find('img').first();
    const fields = extractFields(`${title}. ${validityText}`);
    items.push({
      externalId: new URL(link).pathname,
      title,
      link,
      image: img.attr('src') ? absolute(img.attr('src')) : null,
      ...fields,
      validUntil: fields.validUntil || parseDate(validityText),
    });
  });
  // The same card can appear twice (featured + grid).
  const seen = new Set();
  return items.filter((i) => (seen.has(i.externalId) ? false : seen.add(i.externalId)));
}

/** Number of listing pages, from "?page=N" links in the pagination. */
function parsePageCount(html) {
  let max = 1;
  for (const m of String(html).matchAll(/href="\/promo\?page=(\d+)"/g)) max = Math.max(max, Number(m[1]));
  return max;
}

/** Detail page: description, benefit lines and the "Syarat dan Ketentuan" list. */
function parseDetail(html) {
  const $ = cheerio.load(html);
  const title = cleanText($('h1').first().text());
  const validityText = cleanText($('h1').first().next().text());
  const article = $('.cms-article').first();

  const paragraphs = [];
  const terms = [];
  let section = 'intro';
  article.children().each((_, el) => {
    const node = $(el);
    const text = cleanText(node.text());
    if (!text) return;
    if (/^(syarat|ketentuan|terms)/i.test(text) && text.length < 60) {
      section = 'terms';
      return;
    }
    if (/^(benefit|keuntungan|promo)$/i.test(text)) {
      section = 'benefit';
      return;
    }
    if (section === 'terms' && (el.tagName === 'ol' || el.tagName === 'ul')) {
      node.find('li').each((__, li) => terms.push(cleanText($(li).text())));
      section = 'outro';
      return;
    }
    if (el.tagName === 'ul' || el.tagName === 'ol') {
      node.find('li').each((__, li) => paragraphs.push(cleanText($(li).text())));
    } else {
      paragraphs.push(text);
    }
  });

  const description = paragraphs.join(' ').slice(0, 800);
  const fields = extractFields(`${description} ${terms.join(' ')} ${validityText}`);
  return {
    title: title || null,
    description,
    terms: terms.join('\n'),
    ...fields,
    validUntil: parseDate(validityText) || fields.validUntil,
  };
}

module.exports = {
  id: 'kai',
  name: 'KAI — Kegiatan dan Promo',
  homepage: `${BASE}/promo`,
  kind: 'train',
  listUrl: (page) => (page > 1 ? `${BASE}/promo?page=${page}` : `${BASE}/promo`),
  maxPages: 2,
  parseList,
  parsePageCount,
  parseDetail,
};
