/* promo-radar panel — vanilla JS, no build step. */
(() => {
  const $ = (sel, root = document) => root.querySelector(sel);
  const state = {
    lang: new URLSearchParams(location.search).get('lang') || localStorage.getItem('pr-lang') || 'id',
    overview: null,
    promos: [],
    routes: [],
    route: null,
    lastAlertId: Number(localStorage.getItem('pr-last-alert') || 0),
  };

  // ---------- helpers ----------
  const t = (key, vars = {}) => {
    const s = (I18N[state.lang] && I18N[state.lang][key]) || I18N.id[key] || key;
    return s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const idr = (n) => (n == null ? '—' : new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n));
  const idrShort = (n) => (n >= 1e6 ? `Rp${(n / 1e6).toLocaleString('id-ID', { maximumFractionDigits: 2 })}jt` : `Rp${Math.round(n / 1000)}rb`);
  const fmtDate = (iso) => (iso ? new Date(iso.length === 10 ? iso + 'T00:00:00' : iso).toLocaleDateString(state.lang === 'en' ? 'en-GB' : 'id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
  const ago = (iso) => {
    const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (m < 1) return t('time.now');
    if (m < 60) return t('time.m', { n: m });
    if (m < 1440) return t('time.h', { n: Math.round(m / 60) });
    return t('time.d', { n: Math.round(m / 1440) });
  };
  const safeUrl = (u) => (u && /^https:\/\//.test(u) ? u : null);
  async function api(path, opts = {}) {
    const res = await fetch(path, { headers: { 'content-type': 'application/json' }, ...opts });
    const body = res.status === 204 ? null : await res.json();
    if (!res.ok) throw new Error((body && (body.error + (body.details ? ': ' + body.details.join(', ') : ''))) || res.statusText);
    return body;
  }
  let toastTimer;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.hidden = true), 2800);
  }

  // ---------- i18n + theme ----------
  function applyLang() {
    document.documentElement.lang = state.lang;
    document.querySelectorAll('[data-i18n]').forEach((el) => (el.textContent = t(el.dataset.i18n)));
    $('#lang').textContent = state.lang === 'id' ? 'EN' : 'ID';
  }
  $('#lang').addEventListener('click', () => {
    state.lang = state.lang === 'id' ? 'en' : 'id';
    localStorage.setItem('pr-lang', state.lang);
    applyLang();
    renderAll();
  });
  $('#theme').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('pr-theme', next);
  });

  // ---------- routing ----------
  const VIEWS = ['overview', 'promos', 'prices', 'search', 'settings'];
  function route() {
    const [name, arg] = location.hash.replace('#', '').split('/');
    const view = VIEWS.includes(name) ? name : 'overview';
    VIEWS.forEach((v) => ($(`#view-${v}`).hidden = v !== view));
    document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === `#${view}`));
    if (view === 'promos') loadPromos();
    if (view === 'prices') loadRoutes(arg);
    if (view === 'overview') (loadOverview(), loadFeatured());
    window.scrollTo(0, 0);
    if (view === 'settings') loadOverview();
  }
  window.addEventListener('hashchange', route);

  // ---------- overview ----------
  async function loadOverview() {
    const [overview, alerts] = await Promise.all([api('/api/overview'), api('/api/alerts?limit=40')]);
    state.overview = overview;
    state.alerts = alerts;
    renderOverview();
    renderSettings();
  }

  function renderOverview() {
    const o = state.overview;
    if (!o) return;
    const c = o.counts;
    $('#kpis').innerHTML = [
      [t('kpi.promos'), c.promos, t('kpi.promosHint')],
      [t('kpi.withCode'), c.withCode, t('kpi.codeHint')],
      [t('kpi.alerts'), c.unreadAlerts, t('kpi.alertsHint')],
      [t('kpi.routes'), c.routes, `${c.prices} ${t('kpi.prices')}`],
    ].map(([l, v, h]) => `<div class="kpi"><div class="label">${esc(l)}</div><div class="value">${esc(v)}</div><div class="hint">${esc(h)}</div></div>`).join('');

    const p = o.provider;
    const badge = $('#provider-badge');
    badge.className = `notice ${p.isDemo ? '' : 'live'}`;
    badge.innerHTML = `<strong>${esc(t(p.isDemo ? 'provider.demo' : 'provider.live'))}</strong><span>${esc(t(p.isDemo ? 'provider.demoHelp' : 'provider.liveHelp'))}</span>`;

    const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
    const icons = {
      new_promo: svg('M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v3a2 2 0 0 0 0 4v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 0 0 0-4z'),
      source_summary: svg('M4 6h16M4 12h16M4 18h10'),
      big_discount: svg('M19 5L5 19M7 7h.01M17 17h.01'),
      price_drop: svg('M3 7l6 6 4-4 8 8M21 11v6h-6'),
      new_low: svg('M12 5v14M5 12l7 7 7-7'),
    };
    $('#alerts').innerHTML = state.alerts.length
      ? state.alerts.slice(0, 8).map((a) => `<li class="alert ${a.read ? '' : 'unread'}">
          <span class="ico ${esc(a.type)}">${icons[a.type] || icons.source_summary}</span>
          <div><div class="t">${safeUrl(a.link) ? `<a href="${esc(a.link)}" target="_blank" rel="noopener">${esc(a.title)}</a>` : esc(a.title)}</div>
          ${a.body ? `<div class="b">${esc(a.body)}</div>` : ''}<div class="when">${esc(ago(a.createdAt))}</div></div></li>`).join('')
      : `<li class="empty">${esc(t('alerts.empty'))}</li>`;

    $('#sources').innerHTML = o.sources.map((s) => {
      const r = s.lastRun;
      const status = r ? r.status : 'never';
      const meta = r
        ? `${esc(ago(r.at))}${r.status === 'ok' ? ` · ${r.found} ${esc(t('sources.found'))}, ${r.newCount} ${esc(t('sources.new'))}` : r.message ? ` · ${esc(r.message)}` : ''}`
        : esc(t('sources.never'));
      return `<li class="source"><div><div class="name"><a href="${esc(s.homepage)}" target="_blank" rel="noopener">${esc(s.name)}</a></div><div class="meta">${meta}</div></div><span class="status ${esc(status === 'skipped' ? 'ok' : status)}">${esc(status)}</span></li>`;
    }).join('');
    $('#ua-line').innerHTML = `${esc(t('sources.every', { h: o.watcher.intervalHours, s: o.watcher.hostDelayMs / 1000 }))} <code>${esc(o.watcher.userAgent)}</code>`;
    setUnread(c.unreadAlerts);
  }

  function setUnread(n) {
    const b = $('#unread');
    b.hidden = !n;
    b.textContent = n > 99 ? '99+' : n;
  }

  $('#mark-read').addEventListener('click', async () => {
    await api('/api/alerts/read', { method: 'POST', body: '{}' });
    loadOverview();
  });

  $('#run-watcher').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    toast(t('toast.running'));
    try {
      const r = await api('/api/watcher/run', { method: 'POST', body: '{}' });
      const n = Object.values(r.results).reduce((s, x) => s + (x.newCount || 0), 0);
      toast(t('toast.done', { n }));
      loadOverview();
    } catch (err) {
      toast(t('toast.error', { m: err.message }));
    } finally {
      btn.disabled = false;
    }
  });

  // ---------- promos ----------
  async function loadPromos() {
    const f = new FormData($('#promo-filter'));
    const qs = new URLSearchParams();
    for (const k of ['q', 'source', 'minDiscount']) if (f.get(k)) qs.set(k, f.get(k));
    state.promos = await api(`/api/promos?${qs}`);
    if (f.get('codeOnly')) state.promos = state.promos.filter((p) => p.code);
    renderPromos();
    const sel = $('#promo-filter select[name="source"]');
    if (sel.options.length === 1 && state.overview) {
      for (const s of state.overview.sources) sel.add(new Option(s.name, s.id));
    }
  }
  let filterTimer;
  $('#promo-filter').addEventListener('input', () => {
    clearTimeout(filterTimer);
    filterTimer = setTimeout(loadPromos, 250);
  });
  $('#promo-filter').addEventListener('submit', (e) => e.preventDefault());

  function renderPromos() {
    const big = state.overview ? state.overview.alerts.bigDiscountPct : 30;
    const list = $('#promo-list');
    if (!state.promos.length) {
      list.innerHTML = `<div class="empty">${esc(t('promos.empty'))}</div>`;
      return;
    }
    list.innerHTML = state.promos.map(promoCard).join('');
  }

  const SOURCE_LABEL = { kai: 'KAI', airasia: 'AirAsia' };
  function promoCard(p) {
    const pill = p.discountPct != null ? `${t('promo.off')} ${p.discountPct}%` : p.discountAmountIdr ? `${t('promo.cut')} ${idrShort(p.discountAmountIdr)}` : '';
    const img = safeUrl(p.image);
    const meta = [
      p.validUntil ? `${t('promo.until')} <b>${esc(fmtDate(p.validUntil))}</b>` : `<b>${esc(t('promo.noEnd'))}</b>`,
      p.minSpendIdr ? `${t('promo.min')} <b>${esc(idr(p.minSpendIdr))}</b>` : null,
    ].filter(Boolean);
    const terms = p.terms ? p.terms.split('\n').filter(Boolean) : [];
    return `<article class="promo">
      <div class="thumb">${img ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="placeholder">${esc(SOURCE_LABEL[p.source] || p.source)}</span>`}
        ${pill ? `<span class="pill">${esc(pill)}</span>` : ''}<span class="src">${esc(SOURCE_LABEL[p.source] || p.source)}</span></div>
      <div class="body">
        <h3>${esc(p.title)}</h3>
        ${p.description ? `<p>${esc(p.description)}</p>` : ''}
        <div class="meta">${meta.map((m) => `<span>${m}</span>`).join('')}</div>
        ${p.code ? `<div class="voucher"><span><span class="k">${esc(t('promo.code'))}</span><span class="c">${esc(p.code)}</span></span><button type="button" data-copy="${esc(p.code)}">${esc(t('promo.copy'))}</button></div>` : ''}
        ${terms.length ? `<details><summary>${esc(t('promo.terms'))} (${terms.length})</summary><ol>${terms.map((x) => `<li>${esc(x)}</li>`).join('')}</ol></details>` : ''}
        <div class="foot-row"><span class="seen">${esc(t('promo.seen'))} ${esc(ago(p.firstSeen))}</span>${safeUrl(p.link) ? `<a href="${esc(p.link)}" target="_blank" rel="noopener">${esc(t('promo.open'))}</a>` : ''}</div>
      </div></article>`;
  }

  async function loadFeatured() {
    const all = await api('/api/promos?limit=60');
    // Discounts first, then ones with a picture.
    const score = (p) => (p.discountPct || 0) + (p.discountAmountIdr ? 20 : 0) + (p.code ? 15 : 0) + (p.image ? 5 : 0);
    const top = [...all].sort((a, b) => score(b) - score(a)).slice(0, 4);
    $('#featured').innerHTML = top.length ? top.map(promoCard).join('') : `<div class="empty">${esc(t('promos.empty'))}</div>`;
  }

  document.addEventListener('click', async (e) => {
    const code = e.target.dataset && e.target.dataset.copy;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
    } catch { /* clipboard may be blocked; still show the code */ }
    toast(`${t('promo.copied')}: ${code}`);
  });

  // ---------- prices ----------
  async function loadRoutes(arg) {
    state.routes = await api('/api/routes');
    const list = $('#routes');
    if (!state.routes.length) {
      list.innerHTML = `<li class="empty">${esc(t('prices.empty'))}</li>`;
      $('#route-detail').innerHTML = `<div class="empty">${esc(t('prices.empty'))}</div>`;
      return;
    }
    const wanted = arg || state.route || `${state.routes[0].origin}-${state.routes[0].destination}`;
    state.route = wanted;
    list.innerHTML = state.routes.map((r) => {
      const key = `${r.origin}-${r.destination}`;
      const good = r.median30 && r.latest <= r.median30;
      return `<li><button type="button" data-route="${esc(key)}" class="${key === wanted ? 'active' : ''}">
        <span class="code3">${esc(r.origin)} → ${esc(r.destination)}</span><span class="px">${esc(idrShort(r.latest))}</span>
        <span class="sub">${r.observations} ${esc(t('kpi.prices'))} · ${r.kinds.map((k) => esc(k)).join(', ')}</span>
        <span class="sub ${good ? 'good' : ''}">${esc(t('prices.median'))} ${esc(r.median30 ? idrShort(r.median30) : '—')}</span></button></li>`;
    }).join('');
    const [o, d] = wanted.split('-');
    loadHistory(o, d);
  }
  $('#routes').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-route]');
    if (b) location.hash = `#prices/${b.dataset.route}`;
  });

  async function loadHistory(o, d) {
    const data = await api(`/api/routes/${o}/${d}/history?days=45`);
    renderHistory(data);
  }

  function renderHistory({ origin, destination, history, summary }) {
    const box = $('#route-detail');
    if (!history.length || !summary) {
      box.innerHTML = `<div class="empty">${esc(t('prices.pick'))}</div>`;
      return;
    }
    const thrPct = state.overview ? state.overview.alerts.priceDropPct : 85;
    const vs = summary.median30 ? Math.round((summary.latest / summary.median30 - 1) * 100) : null;
    const watched = state.overview && state.overview.watched.some((w) => w.origin === origin && w.destination === destination);
    box.innerHTML = `
      <div class="route-head"><div class="route-title">${esc(origin)}<span>→</span>${esc(destination)}</div>
        ${watched ? `<button class="btn-outline" type="button" id="unwatch">${esc(t('prices.unwatch'))}</button>` : ''}</div>
      <div class="stats">
        <div><span class="k">${esc(t('prices.latest'))}</span><span class="v">${esc(idr(summary.latest))}</span></div>
        <div><span class="k">${esc(t('prices.median'))}</span><span class="v">${esc(idr(summary.median30))}</span></div>
        <div><span class="k">${esc(t('prices.low'))}</span><span class="v good">${esc(idr(summary.low))}</span></div>
        <div><span class="k">${esc(t('prices.vsMedian'))}</span><span class="v ${vs !== null && vs <= 0 ? 'good' : ''}">${vs === null ? '—' : `${vs > 0 ? '+' : ''}${vs}%`}</span></div>
        <div><span class="k">${esc(t('prices.obs'))}</span><span class="v">${summary.observations}</span></div>
      </div>
      ${chartSvg(history, summary.median30, summary.median30 ? (summary.median30 * thrPct) / 100 : null)}
      <div class="legend"><span><i class="l1"></i>${esc(t('prices.legendPrice'))}</span><span><i class="l2"></i>${esc(t('prices.legendMedian'))}</span>
        <span><i class="l3"></i>${esc(t('prices.legendThreshold'))} (${thrPct}%)</span><span><i class="l4"></i>${esc(t('prices.legendExt'))}</span></div>
      <h2 class="sub-title">${esc(t('prices.recent'))}</h2>
      <ul class="fares">${history.slice(-6).reverse().map((h) => `<li class="fare">
        <div><div class="air">${esc(h.airline || '—')}</div><div class="sub">${esc(origin)} → ${esc(destination)}</div></div>
        <div><div class="sub">${esc(t('prices.depart'))}</div><div>${esc(fmtDate(h.departDate))}</div></div>
        <div><div class="sub">${esc(t('prices.when'))}</div><div>${esc(fmtDate(h.observedAt))} <span class="tag ${esc(h.kind)}">${esc(h.kind === 'extension' ? h.site : h.kind)}</span></div></div>
        <div class="price">${esc(idr(h.priceIdr))}</div></li>`).join('')}</ul>`;
    const un = $('#unwatch');
    if (un) un.addEventListener('click', async () => {
      await api(`/api/routes/watch/${origin}/${destination}`, { method: 'DELETE' });
      await loadOverview();
      renderHistory({ origin, destination, history, summary });
    });
  }

  function chartSvg(history, med, thr) {
    const W = 760, H = 260, L = 64, R = 16, T = 14, B = 30;
    const xs = history.map((h) => Date.parse(h.observedAt));
    const ys = history.map((h) => h.priceIdr);
    const minX = Math.min(...xs), maxX = Math.max(...xs) || minX + 1;
    const lo = Math.min(...ys, thr || Infinity), hi = Math.max(...ys, med || 0);
    const pad = (hi - lo) * 0.12 || hi * 0.1;
    const y0 = lo - pad, y1 = hi + pad;
    const X = (x) => L + ((x - minX) / (maxX - minX || 1)) * (W - L - R);
    const Y = (y) => T + (1 - (y - y0) / (y1 - y0)) * (H - T - B);
    const pts = history.map((h, i) => [X(xs[i]), Y(ys[i])]);
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
    const area = `${line}L${pts[pts.length - 1][0].toFixed(1)},${H - B}L${pts[0][0].toFixed(1)},${H - B}Z`;
    const ticks = [0, 1, 2, 3].map((i) => y0 + ((y1 - y0) * i) / 3);
    const lowIdx = ys.indexOf(Math.min(...ys));
    const dates = [0, Math.floor(history.length / 2), history.length - 1];
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Price history">
      ${ticks.map((v) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="axis" x="${L - 8}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end">${esc(idrShort(v))}</text>`).join('')}
      ${dates.map((i, n) => `<text class="axis" x="${X(xs[i]).toFixed(1)}" y="${H - 8}" text-anchor="${['start', 'middle', 'end'][n]}">${esc(fmtDate(history[i].observedAt).replace(/ \d{4}$/, ''))}</text>`).join('')}
      <path class="area" d="${area}"/>
      ${thr ? `<line class="threshold" x1="${L}" x2="${W - R}" y1="${Y(thr).toFixed(1)}" y2="${Y(thr).toFixed(1)}"/>` : ''}
      ${med ? `<line class="median" x1="${L}" x2="${W - R}" y1="${Y(med).toFixed(1)}" y2="${Y(med).toFixed(1)}"/>` : ''}
      <path class="line" d="${line}"/>
      ${pts.map((p, i) => `<circle class="dot ${history[i].kind === 'extension' ? 'ext' : ''} ${i === lowIdx ? 'low' : ''}" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${i === lowIdx ? 4.5 : 3}"><title>${esc(fmtDate(history[i].observedAt))} · ${esc(idr(ys[i]))}${history[i].airline ? ' · ' + esc(history[i].airline) : ''}</title></circle>`).join('')}
    </svg>`;
  }

  $('#watch-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const r = await api('/api/routes/watch', { method: 'POST', body: JSON.stringify({ origin: f.get('origin'), destination: f.get('destination') }) });
      toast(t('prices.watched', { n: r.backfilled }));
      await loadOverview();
      location.hash = `#prices/${r.origin}-${r.destination}`;
      loadRoutes(`${r.origin}-${r.destination}`);
    } catch (err) {
      toast(t('toast.error', { m: err.message }));
    }
  });

  // ---------- search everywhere ----------
  const sf = $('#search-form');
  const inTwoWeeks = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
  sf.departDate.value = inTwoWeeks;
  sf.departDate.min = new Date().toISOString().slice(0, 10);
  $('#swap').addEventListener('click', () => {
    [sf.origin.value, sf.destination.value] = [sf.destination.value, sf.origin.value];
  });
  const hf = $('#hero-search');
  hf.departDate.value = inTwoWeeks;
  hf.departDate.min = sf.departDate.min;
  $('#hero-swap').addEventListener('click', () => {
    [hf.origin.value, hf.destination.value] = [hf.destination.value, hf.origin.value];
  });
  hf.addEventListener('submit', (e) => {
    e.preventDefault();
    for (const k of ['origin', 'destination', 'departDate', 'returnDate', 'adults']) sf[k].value = hf[k].value;
    location.hash = '#search';
    sf.requestSubmit();
  });
  sf.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = Object.fromEntries(new FormData(sf));
    const r = DeepLinks.buildLinks(input);
    const err = $('#search-errors');
    err.hidden = r.ok;
    err.textContent = r.errors.join(' · ');
    if (!r.ok) {
      $('#search-links').innerHTML = '';
      return;
    }
    state.links = r.links;
    const s = r.search;
    // Neutral initials in a colored tile; no third-party logos.
    const tile = { 'google-flights': '#3b6fd8', skyscanner: '#0b8fa8', tiket: '#1d4f9c', traveloka: '#2a86d6', airasia: '#d23a3a', kayak: '#e0701b' };
    $('#search-links').innerHTML =
      `<div class="results-head"><span class="count">${esc(s.origin)} → ${esc(s.destination)} · ${esc(fmtDate(s.departDate))}${s.returnDate ? ' – ' + esc(fmtDate(s.returnDate)) : ''} · ${s.adults + s.children + s.infants} pax</span>
        <button type="button" class="cta" id="open-all">${esc(t('search.openAll'))} (${r.links.length})</button></div>` +
      r.links.map((l) => `<a class="link-row" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">
        <span class="logo" data-site="${esc(l.id)}">${esc(l.name.replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase())}</span>
        <span><span class="n">${esc(l.name)}</span><span class="u">${esc(l.url.replace(/^https:\/\//, ''))}</span></span>
        <span class="btn-outline go">${esc(t('search.open'))}</span></a>`).join('');
    document.querySelectorAll('#search-links .logo').forEach((el) => (el.style.background = tile[el.dataset.site] || '#556'));
    $('#open-all').addEventListener('click', () => {
      let blocked = 0;
      for (const l of state.links) if (!window.open(l.url, '_blank', 'noopener')) blocked++;
      if (blocked) toast(t('search.popup'));
    });
  });

  // ---------- settings ----------
  function renderSettings() {
    const o = state.overview;
    if (!o) return;
    const form = $('#settings-form');
    for (const [k, v] of Object.entries(o.alerts)) if (form[k] && document.activeElement !== form[k]) form[k].value = v;
    $('#channels').textContent = `${t('settings.channels')} ${o.notifyChannels.length ? o.notifyChannels.join(', ') : t('settings.noChannels')}`;
    $('#dropped').innerHTML = o.dropped.map((d) => `<li><b>${esc(d.name)}</b> — ${esc(d.reason)}</li>`).join('');
    updateNotifyBtn();
  }
  $('#settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = { alerts: Object.fromEntries([...new FormData(e.currentTarget)].map(([k, v]) => [k, Number(v)])) };
    const msg = $('#settings-msg');
    try {
      await api('/api/settings', { method: 'PUT', body: JSON.stringify(body) });
      msg.textContent = t('settings.saved');
      loadOverview();
    } catch (err) {
      msg.textContent = err.message;
    }
    msg.hidden = false;
  });

  // ---------- desktop notifications ----------
  const notifyEnabled = () => 'Notification' in window && Notification.permission === 'granted' && localStorage.getItem('pr-notify') === '1';
  function updateNotifyBtn() {
    const b = $('#notify-btn');
    if (!('Notification' in window)) return (b.hidden = true);
    if (Notification.permission === 'denied') b.textContent = t('settings.notifyDenied');
    else if (notifyEnabled()) b.textContent = `✓ ${t('settings.notifyOn')}`;
    else b.textContent = t('settings.enableNotify');
  }
  $('#notify-btn').addEventListener('click', async () => {
    if (notifyEnabled()) localStorage.setItem('pr-notify', '0');
    else if ((await Notification.requestPermission()) === 'granted') localStorage.setItem('pr-notify', '1');
    updateNotifyBtn();
  });

  async function pollAlerts() {
    try {
      const fresh = await api(`/api/alerts?sinceId=${state.lastAlertId}&limit=20`);
      if (!fresh.length) return;
      const maxId = Math.max(...fresh.map((a) => a.id));
      // Do not replay old alerts on the very first visit.
      if (state.lastAlertId && notifyEnabled()) {
        for (const a of fresh.slice(0, 3)) {
          const n = new Notification(a.title, { body: a.body || '', icon: '/icon.svg', tag: `pr-${a.id}` });
          if (safeUrl(a.link)) n.onclick = () => window.open(a.link, '_blank', 'noopener');
        }
      }
      state.lastAlertId = maxId;
      localStorage.setItem('pr-last-alert', String(maxId));
      if (!$('#view-overview').hidden) loadOverview();
      else {
        const o = await api('/api/overview');
        setUnread(o.counts.unreadAlerts);
      }
    } catch { /* panel offline; try again next tick */ }
  }

  function renderAll() {
    renderOverview();
    renderSettings();
    if (!$('#view-promos').hidden) renderPromos();
    if (!$('#view-prices').hidden) loadRoutes(state.route);
  }

  // Shareable searches: /?origin=CGK&destination=DPS&departDate=2027-01-10#search fills the form and builds links.
  const qp = new URLSearchParams(location.search);
  if (qp.get('origin') && qp.get('destination')) {
    for (const k of ['origin', 'destination', 'departDate', 'returnDate', 'adults', 'children', 'infants']) if (qp.get(k)) sf[k].value = qp.get(k);
    sf.requestSubmit();
  }

  applyLang();
  loadOverview().then(() => route());
  pollAlerts();
  setInterval(pollAlerts, 60000);
})();
