const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** RSS 2.0 feed. items: [{ title, description, link, guid, date }] */
function renderRss({ title, link, description, items }) {
  const body = items
    .map(
      (i) => `    <item>
      <title>${esc(i.title)}</title>
      ${i.link ? `<link>${esc(i.link)}</link>` : ''}
      <description>${esc(i.description)}</description>
      <guid isPermaLink="false">${esc(i.guid)}</guid>
      <pubDate>${new Date(i.date).toUTCString()}</pubDate>
    </item>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${esc(title)}</title>
    <link>${esc(link)}</link>
    <description>${esc(description)}</description>
    <language>id</language>
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${body}
  </channel>
</rss>
`;
}

function promoDescription(p) {
  return [
    p.discountPct != null ? `Diskon ${p.discountPct}%` : p.discountText,
    p.code ? `Kode: ${p.code}` : null,
    p.minSpendIdr ? `Min. Rp${p.minSpendIdr.toLocaleString('id-ID')}` : null,
    p.validUntil ? `Berlaku s.d. ${p.validUntil}` : null,
    p.description,
  ]
    .filter(Boolean)
    .join(' · ');
}

function promosFeed(promos, link) {
  return renderRss({
    title: 'promo-radar — promo perjalanan',
    link,
    description: 'Travel promos from public, robots.txt-allowed pages.',
    items: promos.map((p) => ({
      title: `[${p.source}] ${p.title}`,
      description: promoDescription(p),
      link: p.link,
      guid: `${p.source}:${p.externalId}`,
      date: p.firstSeen,
    })),
  });
}

function alertsFeed(alerts, link) {
  return renderRss({
    title: 'promo-radar — alerts',
    link,
    description: 'New promos, big discounts and price drops.',
    items: alerts.map((a) => ({ title: a.title, description: a.body || '', link: a.link, guid: `alert:${a.id}`, date: a.createdAt })),
  });
}

module.exports = { renderRss, promosFeed, alertsFeed, promoDescription, esc };
