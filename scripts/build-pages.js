#!/usr/bin/env node
// Runs the promo watcher and writes a static site for GitHub Pages:
//   site/promos.json, site/promos.xml (RSS), site/alerts.xml (RSS), site/index.html
// Used by .github/workflows/pages.yml, so the feed works without a server or any account.
const fs = require('node:fs');
const path = require('node:path');
const { createRuntime } = require('../src/server');
const { promosFeed, alertsFeed, esc, promoDescription } = require('../src/rss');
const { DROPPED } = require('../src/sources');

const OUT = process.env.PAGES_DIR || 'site';

(async () => {
  const rt = createRuntime();
  const { results } = await rt.runWatcher();
  const promos = rt.store.listPromos({ limit: 300 });
  const alerts = rt.store.listAlerts({ limit: 100 });
  const base = rt.cfg.publicUrl || 'https://ricotriwahyu.github.io/promo-radar/';
  const generatedAt = new Date().toISOString();

  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'promos.json'), JSON.stringify({ generatedAt, runs: results, promos }, null, 2));
  fs.writeFileSync(path.join(OUT, 'promos.xml'), promosFeed(promos, base));
  fs.writeFileSync(path.join(OUT, 'alerts.xml'), alertsFeed(alerts, base));

  const rows = promos
    .map(
      (p) => `<li><span class="src">${esc(p.source)}</span> ${p.link ? `<a href="${esc(p.link)}" rel="noopener">${esc(p.title)}</a>` : esc(p.title)}
        <div class="meta">${esc(promoDescription(p)).slice(0, 300)}</div></li>`,
    )
    .join('\n');
  fs.writeFileSync(
    path.join(OUT, 'index.html'),
    `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>promo-radar feed</title><link rel="alternate" type="application/rss+xml" href="promos.xml" title="promo-radar promos">
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:860px;margin:2rem auto;padding:0 1rem;color:#1d2433;background:#fbf7ef}
h1{font-size:1.4rem}li{margin:.6rem 0;list-style:none;padding:.6rem .8rem;background:#fff;border:1px solid #e7dfcf;border-radius:10px}
.src{font:600 11px ui-monospace,monospace;text-transform:uppercase;background:#ffb547;padding:2px 6px;border-radius:4px;margin-right:.4rem}
.meta{color:#5b6475;font-size:13px}ul{padding:0}a{color:#0b6e69}small{color:#5b6475}</style></head><body>
<h1>promo-radar — promo perjalanan</h1>
<p><small>Generated ${esc(generatedAt)} from public pages that robots.txt allows (${Object.entries(results).map(([k, v]) => `${esc(k)}: ${esc(v.status)}`).join(', ')}).
Feeds: <a href="promos.xml">promos.xml</a> · <a href="alerts.xml">alerts.xml</a> · <a href="promos.json">promos.json</a> ·
<a href="https://github.com/ricotriwahyu/promo-radar">source</a></small></p>
<ul>${rows}</ul>
<p><small>Not watched on purpose: ${DROPPED.map((d) => esc(d.name)).join(', ')}. See the README for why.</small></p>
</body></html>`,
  );
  console.log(`Wrote ${promos.length} promos to ${OUT}/`, results);
  rt.db.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
