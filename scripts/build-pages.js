#!/usr/bin/env node
// Runs the promo watcher and writes a static site for GitHub Pages:
//   site/promos.json, site/promos.csv, site/promos.xml (RSS), site/alerts.xml (RSS), site/index.html
// Used by .github/workflows/pages.yml, so the feed works without a server or any account.
const fs = require('node:fs');
const path = require('node:path');
const { createRuntime } = require('../src/server');
const { promosFeed, alertsFeed, esc, promoDescription } = require('../src/rss');
const { DROPPED } = require('../src/sources');
const { COLUMNS, toCsv } = require('../src/export');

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
  fs.writeFileSync(path.join(OUT, 'promos.csv'), toCsv(promos, COLUMNS.promos));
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
<style>body{font:15px/1.5 "Segoe UI",system-ui,sans-serif;margin:0;color:#1a2233;background:#f2f4f7}
header{background:#1463d8;color:#fff;padding:22px 16px}header h1{margin:0 auto;max-width:860px;font-size:1.35rem}
main{max-width:860px;margin:0 auto;padding:16px}li{margin:.6rem 0;list-style:none;padding:.8rem 1rem;background:#fff;border:1px solid #e2e6ee;border-radius:10px}
li a{color:#1a2233;font-weight:600;text-decoration:none}li a:hover{color:#1463d8}
.src{font:700 11px system-ui,sans-serif;text-transform:uppercase;background:#e8f0fd;color:#1463d8;padding:2px 7px;border-radius:4px;margin-right:.4rem}
.meta{color:#687385;font-size:13px}ul{padding:0}small{color:#687385}small a{color:#1463d8}</style></head><body>
<header><h1>promo-radar · promo perjalanan</h1></header><main>
<p><small>Generated ${esc(generatedAt)} from public pages that robots.txt allows (${Object.entries(results).map(([k, v]) => `${esc(k)}: ${esc(v.status)}`).join(', ')}).
Feeds: <a href="promos.xml">promos.xml</a> · <a href="alerts.xml">alerts.xml</a> · <a href="promos.json">promos.json</a> · <a href="promos.csv">promos.csv</a> ·
<a href="https://github.com/ricotriwahyu/promo-radar">source</a></small></p>
<ul>${rows}</ul>
<p><small>Not watched on purpose: ${DROPPED.map((d) => esc(d.name)).join(', ')}. See the README for why.</small></p>
</main></body></html>`,
  );
  console.log(`Wrote ${promos.length} promos to ${OUT}/`, results);
  rt.db.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
