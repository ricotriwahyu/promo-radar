/* promo-radar panel — vanilla JS, no build step. */
(() => {
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const state = {
    lang: new URLSearchParams(location.search).get('lang') || localStorage.getItem('pr-lang') || 'id',
    overview: null,
    facets: null,
    promos: [],
    routes: [],
    route: null,
    routeTab: 'chart',
    compareDate: null,
    alertType: '',
    rules: [],
    lastAlertId: Number(localStorage.getItem('pr-last-alert') || 0),
  };

  // ---------- helpers ----------
  const t = (key, vars = {}) => {
    const s = (I18N[state.lang] && I18N[state.lang][key]) || I18N.id[key] || key;
    return s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const idr = (n) => (n == null ? '—' : new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n));
  const dayKey = (iso) => String(iso).slice(0, 10);
  const idrShort = (n) => (n == null ? '—' : n >= 1e6 ? `Rp${(n / 1e6).toLocaleString('id-ID', { maximumFractionDigits: 2 })}jt` : `Rp${Math.round(n / 1000)}rb`);
  const locale = () => (state.lang === 'en' ? 'en-GB' : 'id-ID');
  const fmtDate = (iso, opts = { day: 'numeric', month: 'short', year: 'numeric' }) => (iso ? new Date(iso.length === 10 ? iso + 'T00:00:00' : iso).toLocaleDateString(locale(), opts) : '—');
  const todayIso = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const daysLeft = (iso) => (iso ? Math.round((Date.parse(iso + 'T00:00:00Z') - Date.parse(todayIso() + 'T00:00:00Z')) / 864e5) : null);
  const ago = (iso) => {
    const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (m < 1) return t('time.now');
    if (m < 60) return t('time.m', { n: m });
    if (m < 1440) return t('time.h', { n: Math.round(m / 60) });
    return t('time.d', { n: Math.round(m / 1440) });
  };
  const safeUrl = (u) => (u && /^https:\/\//.test(u) ? u : null);
  const num = (v) => (v === '' || v == null ? undefined : Number(v));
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
  const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const ICONS = {
    new_promo: svg('M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v3a2 2 0 0 0 0 4v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 0 0 0-4z'),
    source_summary: svg('M4 6h16M4 12h16M4 18h10'),
    big_discount: svg('M19 5L5 19M7 7h.01M17 17h.01'),
    price_drop: svg('M3 7l6 6 4-4 8 8M21 11v6h-6'),
    new_low: svg('M12 5v14M5 12l7 7 7-7'),
    target_price: svg('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'),
    rule: svg('M4 6h10M4 12h16M4 18h7M17 4v4M20 16l-3 3-2-2'),
    expiring: svg('M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z'),
  };
  const SOURCE_LABEL = { kai: 'KAI', airasia: 'AirAsia', bca: 'BCA', danamon: 'Danamon', swissbelhotel: 'Swiss-Belhotel' };
  const KINDS = ['train', 'airline', 'bank', 'hotel'];

  // ---------- i18n + theme ----------
  function applyLang() {
    document.documentElement.lang = state.lang;
    $$('[data-i18n]').forEach((el) => (el.textContent = t(el.dataset.i18n)));
    $$('[data-i18n-placeholder]').forEach((el) => (el.placeholder = t(el.dataset.i18nPlaceholder)));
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
  const VIEWS = ['overview', 'promos', 'prices', 'alerts', 'search', 'settings'];
  function route() {
    const [name, arg, sub] = location.hash.replace('#', '').split('/');
    if (['chart', 'calendar', 'compare'].includes(sub)) state.routeTab = sub;
    const view = VIEWS.includes(name) ? name : 'overview';
    VIEWS.forEach((v) => ($(`#view-${v}`).hidden = v !== view));
    $$('.tabs a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === `#${view}`));
    if (view === 'promos') loadPromos(true);
    if (view === 'prices') loadRoutes(arg);
    if (view === 'alerts') (loadInbox(), (state.facets ? Promise.resolve() : loadFacets()).then(loadRules));
    if (view === 'overview') (loadOverview(), loadFeatured());
    if (view === 'settings') loadOverview();
    window.scrollTo(0, 0);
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

  function alertItem(a) {
    return `<li class="alert ${a.read ? '' : 'unread'}">
      <span class="ico ${esc(a.type)}">${ICONS[a.type] || ICONS.source_summary}</span>
      <div><div class="t">${safeUrl(a.link) ? `<a href="${esc(a.link)}" target="_blank" rel="noopener">${esc(a.title)}</a>` : esc(a.title)}</div>
      ${a.body ? `<div class="b">${esc(a.body)}</div>` : ''}<div class="when">${esc(t(`type.${a.type}`))} · ${esc(ago(a.createdAt))}</div></div></li>`;
  }

  function renderOverview() {
    const o = state.overview;
    if (!o) return;
    const c = o.counts;
    $('#kpis').innerHTML = [
      [t('kpi.promos'), c.promos, t('kpi.promosHint', { n: c.withCode }), '#promos'],
      [t('kpi.expiring'), c.expiring7, t('kpi.expiringHint', { n: c.saved }), '#promos'],
      [t('kpi.alerts'), c.unreadAlerts, t('kpi.alertsHint', { n: c.rules }), '#alerts'],
      [t('kpi.routes'), c.routes, `${c.prices} ${t('kpi.prices')}`, '#prices'],
    ].map(([l, v, h, href]) => `<a class="kpi" href="${href}"><div class="label">${esc(l)}</div><div class="value">${esc(v)}</div><div class="hint">${esc(h)}</div></a>`).join('');

    const p = o.provider;
    const badge = $('#provider-badge');
    badge.className = `notice ${p.active ? 'live' : ''}`;
    badge.innerHTML = `<strong>${esc(t(p.active ? 'provider.live' : 'provider.none'))}</strong><span>${esc(t(p.active ? 'provider.liveHelp' : 'provider.noneHelp'))}</span>`;

    $('#alerts').innerHTML = state.alerts.length ? state.alerts.slice(0, 7).map(alertItem).join('') : `<li class="empty">${esc(t('alerts.empty'))}</li>`;

    $('#sources').innerHTML = o.sources.map((s) => {
      const r = s.lastRun;
      const status = r ? r.status : 'never';
      const meta = r
        ? `${esc(ago(r.at))}${r.status === 'ok' ? ` · ${r.found} ${esc(t('sources.found'))}, ${r.newCount} ${esc(t('sources.new'))}` : r.message ? ` · ${esc(r.message)}` : ''}`
        : esc(t('sources.never'));
      return `<li class="source"><div><div class="name"><a href="${esc(s.homepage)}" target="_blank" rel="noopener">${esc(s.name)}</a> <span class="kind">${esc(t(`kind.${s.kind}`))}</span></div><div class="meta">${meta}</div></div><span class="status ${esc(status === 'skipped' ? 'ok' : status)}">${esc(t(`status.${status}`))}</span></li>`;
    }).join('');
    $('#ua-line').innerHTML = `${esc(t('sources.every', { h: o.watcher.intervalHours, s: o.watcher.hostDelayMs / 1000 }))} <code>${esc(o.watcher.userAgent)}</code>`;
    setUnread(c.unreadAlerts);
  }

  function setUnread(n) {
    const b = $('#unread');
    b.hidden = !n;
    b.textContent = n > 99 ? '99+' : n;
  }

  async function markAllRead() {
    await api('/api/alerts/read', { method: 'POST', body: '{}' });
    await loadOverview();
    if (!$('#view-alerts').hidden) loadInbox();
  }
  $('#mark-read').addEventListener('click', markAllRead);
  $('#mark-read-all').addEventListener('click', markAllRead);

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
  const pf = $('#promo-filter');
  async function loadFacets() {
    state.facets = await api('/api/promos/facets');
    renderFacets();
  }
  function renderFacets() {
    const f = state.facets;
    if (!f) return;
    const kind = pf.kind.value;
    const counts = Object.fromEntries(f.kinds.map((k) => [k.value, k.count]));
    $('#kind-chips').innerHTML = [['', t('promos.all'), f.total], ...KINDS.map((k) => [k, t(`kind.${k}`), counts[k] || 0])]
      .map(([v, label, n]) => `<button type="button" class="chip ${v === kind ? 'on' : ''}" data-kind="${esc(v)}">${esc(label)} <span>${n}</span></button>`).join('');
    const fill = (sel, items, label) => {
      const cur = sel.value;
      sel.length = 1;
      for (const it of items) sel.add(new Option(`${label(it.value)} (${it.count})`, it.value));
      sel.value = items.some((i) => i.value === cur) ? cur : '';
    };
    fill(pf.source, f.sources, (v) => SOURCE_LABEL[v] || v);
    fill(pf.payment, f.paymentMethods, (v) => v);
  }
  $('#kind-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-kind]');
    if (!b) return;
    pf.kind.value = b.dataset.kind;
    renderFacets();
    loadPromos();
  });

  async function loadPromos(withFacets = false) {
    if (withFacets || !state.facets) await loadFacets();
    const qs = new URLSearchParams();
    for (const [k, v] of new FormData(pf)) if (v !== '') qs.set(k, v);
    state.promos = await api(`/api/promos?${qs}`);
    renderPromos();
  }
  let filterTimer;
  pf.addEventListener('input', () => {
    clearTimeout(filterTimer);
    filterTimer = setTimeout(() => loadPromos(), 250);
  });
  pf.addEventListener('submit', (e) => e.preventDefault());

  function renderPromos() {
    const list = $('#promo-list');
    $('#promo-count').textContent = t('promos.count', { n: state.promos.length });
    list.innerHTML = state.promos.length ? state.promos.map(promoCard).join('') : `<div class="empty">${esc(t('promos.empty'))}</div>`;
  }

  function promoCard(p) {
    const pill = p.discountPct != null ? `${t('promo.off')} ${p.discountPct}%` : p.discountAmountIdr ? `${t('promo.cut')} ${idrShort(p.discountAmountIdr)}` : '';
    const img = safeUrl(p.image);
    const left = daysLeft(p.validUntil);
    const until = p.validUntil
      ? left != null && left <= 7
        ? `<span class="ends">${esc(left <= 0 ? t('promo.endsToday') : t('promo.endsIn', { n: left }))}</span>`
        : `<span>${esc(t('promo.until'))} <b>${esc(fmtDate(p.validUntil))}</b></span>`
      : `<span><b>${esc(t('promo.noEnd'))}</b></span>`;
    const meta = [until, p.minSpendIdr ? `<span>${esc(t('promo.min'))} <b>${esc(idr(p.minSpendIdr))}</b></span>` : ''].join('');
    const terms = p.terms ? p.terms.split('\n').filter(Boolean) : [];
    const pays = (p.paymentMethods || []).slice(0, 4);
    const src = SOURCE_LABEL[p.source] || p.source;
    return `<article class="promo">
      <div class="thumb">${img ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="placeholder">${esc(src)}</span>`}
        ${pill ? `<span class="pill">${esc(pill)}</span>` : ''}<span class="src">${esc(src)}</span></div>
      <div class="body">
        <h3>${esc(p.title)}</h3>
        ${p.description ? `<p>${esc(p.description)}</p>` : ''}
        <div class="meta">${meta}</div>
        ${pays.length ? `<div class="pays">${pays.map((m) => `<span>${esc(m)}</span>`).join('')}</div>` : ''}
        ${p.code ? `<div class="voucher"><span><span class="k">${esc(t('promo.code'))}</span><span class="c">${esc(p.code)}</span></span><button type="button" data-copy="${esc(p.code)}">${esc(t('promo.copy'))}</button></div>` : ''}
        ${terms.length ? `<details><summary>${esc(t('promo.terms'))} (${terms.length})</summary><ol>${terms.map((x) => `<li>${esc(x)}</li>`).join('')}</ol></details>` : ''}
        <div class="foot-row">
          <button type="button" class="save ${p.saved ? 'on' : ''}" data-save="${p.id}" aria-pressed="${p.saved}">${svg('M6 3h12v18l-6-4-6 4z')}<span>${esc(t(p.saved ? 'promo.saved' : 'promo.save'))}</span></button>
          ${safeUrl(p.link) ? `<a href="${esc(p.link)}" target="_blank" rel="noopener">${esc(t('promo.open'))}</a>` : ''}
        </div>
      </div></article>`;
  }

  async function loadFeatured() {
    const all = await api('/api/promos?limit=80');
    // Discounts first, then codes and pictures; one card per source where possible.
    const score = (p) => (p.discountPct || 0) + (p.discountAmountIdr ? 20 : 0) + (p.code ? 15 : 0) + (p.image ? 5 : 0);
    const sorted = [...all].sort((a, b) => score(b) - score(a));
    const top = [];
    for (const p of sorted) if (top.length < 4 && !top.some((x) => x.source === p.source)) top.push(p);
    for (const p of sorted) if (top.length < 4 && !top.includes(p)) top.push(p);
    $('#featured').innerHTML = top.length ? top.map(promoCard).join('') : `<div class="empty">${esc(t('promos.empty'))}</div>`;
  }

  document.addEventListener('click', async (e) => {
    const copy = e.target.closest('[data-copy]');
    if (copy) {
      try {
        await navigator.clipboard.writeText(copy.dataset.copy);
      } catch { /* clipboard may be blocked; still show the code */ }
      toast(`${t('promo.copied')}: ${copy.dataset.copy}`);
      return;
    }
    const save = e.target.closest('[data-save]');
    if (save) {
      const on = save.classList.contains('on');
      try {
        await api(`/api/promos/${save.dataset.save}/save`, { method: on ? 'DELETE' : 'POST' });
        $$(`[data-save="${save.dataset.save}"]`).forEach((b) => {
          b.classList.toggle('on', !on);
          b.setAttribute('aria-pressed', String(!on));
          b.querySelector('span').textContent = t(on ? 'promo.save' : 'promo.saved');
        });
        toast(t(on ? 'promo.unsavedToast' : 'promo.savedToast'));
      } catch (err) {
        toast(t('toast.error', { m: err.message }));
      }
    }
  });

  // ---------- prices ----------
  const watchedOf = (o, d) => (state.overview ? state.overview.watched.find((w) => w.origin === o && w.destination === d) : null);

  async function loadRoutes(arg) {
    state.routes = await api('/api/routes');
    const list = $('#routes');
    if (!state.routes.length) {
      list.innerHTML = `<li class="empty">${esc(t('prices.empty'))}</li>`;
      $('#route-detail').innerHTML = `<div class="empty">${esc(t('prices.empty'))}</div>`;
      return;
    }
    const wanted = arg || state.route || `${state.routes[0].origin}-${state.routes[0].destination}`;
    if (wanted !== state.route) state.compareDate = null;
    state.route = wanted;
    list.innerHTML = state.routes.map((r) => {
      const key = `${r.origin}-${r.destination}`;
      const good = r.median30 && r.latest <= r.median30;
      const w = watchedOf(r.origin, r.destination);
      const hit = w && w.targetPriceIdr && r.latest <= w.targetPriceIdr;
      return `<li><button type="button" data-route="${esc(key)}" class="${key === wanted ? 'active' : ''}">
        <span class="code3">${esc(r.origin)} → ${esc(r.destination)}${w ? ` <i class="eye" title="${esc(t('prices.isWatched'))}">●</i>` : ''}</span><span class="px">${esc(idrShort(r.latest))}</span>
        <span class="sub">${r.observations} ${esc(t('kpi.prices'))} · ${r.kinds.map((k) => esc(k)).join(', ')}</span>
        <span class="sub ${good ? 'good' : ''}">${esc(t('prices.median'))} ${esc(idrShort(r.median30))}</span>
        ${w && w.targetPriceIdr ? `<span class="sub target ${hit ? 'hit' : ''}">${esc(t('prices.target'))} ${esc(idrShort(w.targetPriceIdr))}${hit ? ' ✓' : ''}</span>` : ''}</button></li>`;
    }).join('');
    const [o, d] = wanted.split('-');
    loadRouteDetail(o, d);
  }
  $('#routes').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-route]');
    if (b) location.hash = `#prices/${b.dataset.route}`;
  });

  async function loadRouteDetail(o, d) {
    const qs = state.compareDate ? `?date=${state.compareDate}` : '';
    const [hist, cal, cmp] = await Promise.all([
      api(`/api/routes/${o}/${d}/history?days=45`),
      api(`/api/routes/${o}/${d}/calendar`),
      api(`/api/routes/${o}/${d}/compare${qs}`),
    ]);
    state.detail = { hist, cal, cmp };
    renderRouteDetail();
  }

  function renderRouteDetail() {
    const box = $('#route-detail');
    const { hist, cal, cmp } = state.detail || {};
    if (!hist || !hist.history.length || !hist.summary) {
      box.innerHTML = `<div class="empty">${esc(t('prices.pick'))}</div>`;
      return;
    }
    const { origin, destination, history, summary } = hist;
    const watched = hist.watched;
    const thrPct = state.overview ? state.overview.alerts.priceDropPct : 85;
    const vs = summary.median30 ? Math.round((summary.latest / summary.median30 - 1) * 100) : null;
    const tab = state.routeTab;
    const panels = {
      chart: () => `${chartSvg(history, summary.median30, summary.median30 ? (summary.median30 * thrPct) / 100 : null, watched && watched.targetPriceIdr)}
        <div class="legend"><span><i class="l1"></i>${esc(t('prices.legendPrice'))}</span><span><i class="l2"></i>${esc(t('prices.legendMedian'))}</span>
        <span><i class="l3"></i>${esc(t('prices.legendThreshold'))} (${thrPct}%)</span>${watched && watched.targetPriceIdr ? `<span><i class="l5"></i>${esc(t('prices.target'))}</span>` : ''}<span><i class="l4"></i>${esc(t('prices.legendExt'))}</span></div>`,
      calendar: () => heatmap(cal.cells),
      compare: () => compareTable(cmp),
    };
    box.innerHTML = `
      <div class="route-head"><div class="route-title">${esc(origin)}<span>→</span>${esc(destination)}</div>
        <div class="row-gap">
          <a class="btn-outline" href="?origin=${esc(origin)}&destination=${esc(destination)}#search">${esc(t('prices.searchSites'))}</a>
          ${watched ? `<button class="btn-outline" type="button" id="unwatch">${esc(t('prices.unwatch'))}</button>` : ''}
        </div></div>
      <div class="stats">
        <div><span class="k">${esc(t('prices.latest'))}</span><span class="v">${esc(idr(summary.latest))}</span></div>
        <div><span class="k">${esc(t('prices.median'))}</span><span class="v">${esc(idr(summary.median30))}</span></div>
        <div><span class="k">${esc(t('prices.low'))}</span><span class="v good">${esc(idr(summary.low))}</span></div>
        <div><span class="k">${esc(t('prices.vsMedian'))}</span><span class="v ${vs !== null && vs <= 0 ? 'good' : ''}">${vs === null ? '—' : `${vs > 0 ? '+' : ''}${vs}%`}</span></div>
        <div><span class="k">${esc(t('prices.obs'))}</span><span class="v">${summary.observations}</span></div>
      </div>
      <div class="seg tabs-seg" role="tablist">${['chart', 'calendar', 'compare'].map((k) => `<button type="button" role="tab" aria-selected="${k === tab}" class="${k === tab ? 'on' : ''}" data-tab="${k}">${esc(t(`prices.tab.${k}`))}</button>`).join('')}</div>
      <div class="tab-panel">${panels[tab]()}</div>
      <form id="watch-edit" class="watch-edit">
        <h2 class="sub-title">${esc(t(watched ? 'prices.editWatch' : 'prices.watchThis'))}</h2>
        <div class="watch-grid">
          <label class="field"><span>${esc(t('prices.targetLabel'))}</span><input name="targetPriceIdr" type="number" min="0" step="10000" value="${esc(watched && watched.targetPriceIdr != null ? watched.targetPriceIdr : '')}"></label>
          <label class="field"><span>${esc(t('prices.from'))}</span><input name="departFrom" type="date" value="${esc((watched && watched.departFrom) || '')}"></label>
          <label class="field"><span>${esc(t('prices.to'))}</span><input name="departTo" type="date" value="${esc((watched && watched.departTo) || '')}"></label>
          <button class="cta" type="submit">${esc(t(watched ? 'settings.save' : 'prices.watch'))}</button>
        </div>
        <p class="fine">${esc(t('prices.targetHelp'))}</p>
      </form>
      <h2 class="sub-title">${esc(t('prices.recent'))}</h2>
      <ul class="fares">${history.slice(-6).reverse().map((h) => `<li class="fare">
        <div><div class="air">${esc(h.airline || '—')}</div><div class="sub">${esc(origin)} → ${esc(destination)}</div></div>
        <div><div class="sub">${esc(t('prices.depart'))}</div><div>${esc(fmtDate(h.departDate))}</div></div>
        <div><div class="sub">${esc(t('prices.when'))}</div><div>${esc(fmtDate(h.observedAt))} <span class="tag ${esc(h.kind)}">${esc(h.kind === 'extension' ? h.site : h.kind)}</span></div></div>
        <div class="price">${esc(idr(h.priceIdr))}</div></li>`).join('')}</ul>`;

    $$('[data-tab]', box).forEach((b) => b.addEventListener('click', () => {
      state.routeTab = b.dataset.tab;
      renderRouteDetail();
    }));
    $$('[data-day]', box).forEach((c) => c.addEventListener('click', () => {
      state.compareDate = c.dataset.day;
      state.routeTab = 'compare';
      loadRouteDetail(origin, destination);
    }));
    const clear = $('#compare-clear');
    if (clear) clear.addEventListener('click', () => {
      state.compareDate = null;
      loadRouteDetail(origin, destination);
    });
    const un = $('#unwatch');
    if (un) un.addEventListener('click', async () => {
      await api(`/api/routes/watch/${origin}/${destination}`, { method: 'DELETE' });
      await loadOverview();
      loadRoutes(state.route);
    });
    $('#watch-edit').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      try {
        await api('/api/routes/watch', { method: 'POST', body: JSON.stringify({ origin, destination, targetPriceIdr: num(f.get('targetPriceIdr')), departFrom: f.get('departFrom') || null, departTo: f.get('departTo') || null }) });
        toast(t('settings.saved'));
        await loadOverview();
        loadRoutes(state.route);
      } catch (err) {
        toast(t('toast.error', { m: err.message }));
      }
    });
  }

  /** Month-style grid: one cell per departure date, colored by price quintile (cheapest = darkest green). */
  function heatmap(cells) {
    if (!cells.length) return `<div class="empty">${esc(t('prices.calEmpty'))}</div>`;
    const byDate = new Map(cells.map((c) => [c.date, c]));
    const lows = cells.map((c) => c.low).sort((a, b) => a - b);
    const q = (p) => lows[Math.min(lows.length - 1, Math.floor(p * lows.length))];
    const cuts = [q(0.2), q(0.4), q(0.6), q(0.8)];
    const level = (v) => 1 + cuts.filter((c) => v > c).length;
    const start = new Date(cells[0].date + 'T00:00:00Z');
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7)); // back to Monday
    const end = new Date(cells[cells.length - 1].date + 'T00:00:00Z');
    const days = [];
    for (let d = new Date(start); d <= end || days.length % 7; d.setUTCDate(d.getUTCDate() + 1)) days.push(d.toISOString().slice(0, 10));
    const head = [1, 2, 3, 4, 5, 6, 0].map((wd) => new Date(Date.UTC(2027, 1, wd || 7)).toLocaleDateString(locale(), { weekday: 'short', timeZone: 'UTC' }));
    const minLow = lows[0];
    return `<div class="heat">
      <div class="heat-grid">${head.map((h) => `<div class="hd">${esc(h)}</div>`).join('')}
      ${days.map((day) => {
        const c = byDate.get(day);
        const dnum = Number(day.slice(8));
        const month = dnum === 1 || day === days[0] ? `<span class="mo">${esc(fmtDate(day, { month: 'short' }))}</span>` : '';
        if (!c) return `<div class="cell none">${month}<span class="d">${dnum}</span></div>`;
        return `<button type="button" class="cell h${level(c.low)} ${c.low === minLow ? 'best' : ''} ${day === state.compareDate ? 'sel' : ''}" data-day="${day}" title="${esc(fmtDate(day))} · ${esc(idr(c.low))} · ${esc(c.sites.join(', '))}">
          ${month}<span class="d">${dnum}</span><span class="p">${esc(idrShort(c.low).replace('Rp', ''))}</span></button>`;
      }).join('')}</div>
      <div class="heat-legend"><span>${esc(t('prices.cheap'))}</span>${[1, 2, 3, 4, 5].map((i) => `<i class="h${i}"></i>`).join('')}<span>${esc(t('prices.pricey'))}</span><span class="fine top0">${esc(t('prices.calHelp'))}</span></div>
    </div>`;
  }

  function compareTable(cmp) {
    if (!cmp.sites.length) return `<div class="empty">${esc(t('prices.cmpEmpty'))}</div>`;
    const best = cmp.sites[0].low;
    return `<div class="cmp-head"><span>${cmp.departDate ? esc(t('prices.cmpFor', { d: fmtDate(cmp.departDate) })) : esc(t('prices.cmpAll'))}</span>
        ${cmp.departDate ? `<button type="button" class="btn-outline" id="compare-clear">${esc(t('prices.cmpClear'))}</button>` : ''}</div>
      <ul class="fares cmp">${cmp.sites.map((s) => `<li class="fare ${s.low === best ? 'best' : ''}">
        <div><div class="air">${esc(s.site)} <span class="tag ${esc(s.kind)}">${esc(s.kind)}</span></div><div class="sub">${s.observations} ${esc(t('kpi.prices'))} · ${esc(t('prices.when'))} ${esc(ago(s.latestAt))}</div></div>
        <div><div class="sub">${esc(t('prices.depart'))}</div><div>${esc(fmtDate(s.lowDepart))}</div></div>
        <div><div class="sub">${esc(t('prices.airline'))}</div><div>${esc(s.lowAirline || '—')}</div></div>
        <div class="price">${esc(idr(s.low))}${s.low === best ? `<div class="best-tag">${esc(t('prices.cheapest'))}</div>` : `<div class="sub">+${esc(idrShort(s.low - best))}</div>`}
        ${safeUrl(s.url) ? `<a class="sub" href="${esc(s.url)}" target="_blank" rel="noopener">${esc(t('search.open'))}</a>` : ''}</div></li>`).join('')}</ul>
      <p class="fine">${esc(t('prices.cmpHelp'))}</p>`;
  }

  function chartSvg(history, med, thr, target) {
    const W = 760, H = 260, L = 64, R = 16, T = 14, B = 30;
    const xs = history.map((h) => Date.parse(h.observedAt));
    const ys = history.map((h) => h.priceIdr);
    const minX = Math.min(...xs), maxX = Math.max(...xs) || minX + 1;
    const lo = Math.min(...ys, thr || Infinity, target || Infinity), hi = Math.max(...ys, med || 0);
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
    const hline = (cls, v) => `<line class="${cls}" x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/>`;
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Price history">
      ${ticks.map((v) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="axis" x="${L - 8}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end">${esc(idrShort(v))}</text>`).join('')}
      ${dates.filter((i, n, all) => n === 0 || dayKey(history[i].observedAt) !== dayKey(history[all[n - 1]].observedAt)).map((i, n, shown) => `<text class="axis" x="${X(xs[i]).toFixed(1)}" y="${H - 8}" text-anchor="${shown.length === 1 ? 'start' : ['start', 'middle', 'end'][n === shown.length - 1 ? 2 : n]}">${esc(fmtDate(history[i].observedAt, { day: 'numeric', month: 'short' }))}</text>`).join('')}
      <path class="area" d="${area}"/>
      ${thr ? hline('threshold', thr) : ''}${med ? hline('median', med) : ''}${target ? hline('target', target) : ''}
      <path class="line" d="${line}"/>
      ${pts.map((p, i) => `<circle class="dot ${history[i].kind === 'extension' ? 'ext' : ''} ${i === lowIdx ? 'low' : ''}" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${i === lowIdx ? 4.5 : 3}"><title>${esc(fmtDate(history[i].observedAt))} · ${esc(idr(ys[i]))}${history[i].airline ? ' · ' + esc(history[i].airline) : ''} · ${esc(history[i].site)}</title></circle>`).join('')}
    </svg>`;
  }

  $('#watch-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    try {
      const r = await api('/api/routes/watch', { method: 'POST', body: JSON.stringify({ origin: f.get('origin'), destination: f.get('destination'), targetPriceIdr: num(f.get('targetPriceIdr')) }) });
      toast(t('prices.watched'));
      form.reset();
      await loadOverview();
      location.hash = `#prices/${r.origin}-${r.destination}`;
    } catch (err) {
      toast(t('toast.error', { m: err.message }));
    }
  });

  // ---------- alerts inbox + rules ----------
  async function loadInbox() {
    const qs = new URLSearchParams({ limit: '150' });
    if (state.alertType) qs.set('type', state.alertType);
    const list = await api(`/api/alerts?${qs}`);
    const types = state.overview ? state.overview.alertTypes : [];
    $('#alert-types').innerHTML = [['', t('promos.all')], ...types.map((x) => [x, t(`type.${x}`)])]
      .map(([v, label]) => `<button type="button" class="chip ${v === state.alertType ? 'on' : ''}" data-atype="${esc(v)}">${esc(label)}</button>`).join('');
    $('#alert-inbox').innerHTML = list.length ? list.map(alertItem).join('') : `<li class="empty">${esc(t('alerts.empty'))}</li>`;
  }
  $('#alert-types').addEventListener('click', (e) => {
    const b = e.target.closest('[data-atype]');
    if (!b) return;
    state.alertType = b.dataset.atype;
    loadInbox();
  });

  const rf = $('#rule-form');
  function chipChecks(box, name, values, label) {
    const cur = new Set($$(`input[name="${name}"]:checked`, box).map((i) => i.value));
    box.innerHTML = values.map((v) => `<label class="chip check-chip"><input type="checkbox" name="${name}" value="${esc(v)}" ${cur.has(v) ? 'checked' : ''}><span>${esc(label(v))}</span></label>`).join('');
  }
  function renderRuleForm() {
    const o = state.overview;
    if (!o) return;
    chipChecks($('#rule-kinds'), 'kinds', o.kinds, (k) => t(`kind.${k}`));
    // Only methods that appear in current promos (top 10), not every label the parser knows.
    const pays = state.facets ? state.facets.paymentMethods.slice(0, 10).map((p) => p.value) : o.paymentLabels.slice(0, 10);
    chipChecks($('#rule-payments'), 'paymentMethods', pays, (v) => v);
    const isPrice = rf.kind.value === 'price';
    $('.rule-promo', rf).hidden = isPrice;
    $('.rule-price', rf).hidden = !isPrice;
  }
  rf.addEventListener('change', (e) => {
    if (e.target.name === 'kind') renderRuleForm();
  });
  rf.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(rf);
    const kind = f.get('kind');
    const conditions = kind === 'promo'
      ? {
        keywords: f.get('keywords'), kinds: f.getAll('kinds'), paymentMethods: f.getAll('paymentMethods'),
        minDiscountPct: num(f.get('minDiscountPct')), minDiscountIdr: num(f.get('minDiscountIdr')), maxMinSpendIdr: num(f.get('maxMinSpendIdr')),
        requireCode: f.get('requireCode') === 'on',
      }
      : {
        origin: f.get('origin') || null, destination: f.get('destination') || null, sites: f.get('sites'),
        maxPriceIdr: num(f.get('maxPriceIdr')), maxPctOfMedian: num(f.get('maxPctOfMedian')),
      };
    try {
      const r = await api('/api/rules', { method: 'POST', body: JSON.stringify({ name: f.get('name'), kind, conditions }) });
      toast(kind === 'promo' ? t('rules.createdMatches', { n: r.matched }) : t('rules.created'));
      rf.reset();
      renderRuleForm();
      loadRules();
      loadInbox();
      loadOverview();
    } catch (err) {
      toast(t('toast.error', { m: err.message }));
    }
  });

  function ruleSummary(r) {
    const c = r.conditions;
    const parts = [];
    if (r.kind === 'promo') {
      if (c.keywords) parts.push(`“${c.keywords}”`);
      if (c.kinds.length) parts.push(c.kinds.map((k) => t(`kind.${k}`)).join('/'));
      if (c.paymentMethods.length) parts.push(c.paymentMethods.join('/'));
      if (c.minDiscountPct != null) parts.push(`≥ ${c.minDiscountPct}%`);
      if (c.minDiscountIdr != null) parts.push(`≥ ${idrShort(c.minDiscountIdr)}`);
      if (c.maxMinSpendIdr != null) parts.push(`${t('promo.min')} ≤ ${idrShort(c.maxMinSpendIdr)}`);
      if (c.requireCode) parts.push(t('rules.withCode'));
    } else {
      parts.push(`${c.origin || '*'} → ${c.destination || '*'}`);
      if (c.maxPriceIdr != null) parts.push(`≤ ${idrShort(c.maxPriceIdr)}`);
      if (c.maxPctOfMedian != null) parts.push(`≤ ${c.maxPctOfMedian}% median`);
      if (c.sites.length) parts.push(c.sites.join(', '));
    }
    return parts.join(' · ') || t('rules.any');
  }

  async function loadRules() {
    state.rules = await api('/api/rules');
    renderRuleForm();
    $('#rules').innerHTML = state.rules.length
      ? state.rules.map((r) => `<li class="rule ${r.enabled ? '' : 'off'}">
          <div><div class="n">${esc(r.name)} <span class="kind">${esc(t(r.kind === 'promo' ? 'rules.kindPromo' : 'rules.kindPrice'))}</span></div><div class="sub">${esc(ruleSummary(r))}</div></div>
          <div class="row-gap"><label class="switch"><input type="checkbox" data-rule-toggle="${r.id}" ${r.enabled ? 'checked' : ''}><span>${esc(t('rules.on'))}</span></label>
          <button type="button" class="icon-btn small" data-rule-del="${r.id}" aria-label="${esc(t('rules.delete'))}">${svg('M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3')}</button></div></li>`).join('')
      : `<li class="empty">${esc(t('rules.empty'))}</li>`;
  }
  $('#rules').addEventListener('change', async (e) => {
    const id = e.target.dataset.ruleToggle;
    if (!id) return;
    await api(`/api/rules/${id}`, { method: 'PUT', body: JSON.stringify({ enabled: e.target.checked }) });
    loadRules();
  });
  $('#rules').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-rule-del]');
    if (!b || !confirm(t('rules.confirmDelete'))) return;
    await api(`/api/rules/${b.dataset.ruleDel}`, { method: 'DELETE' });
    loadRules();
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
    $$('#search-links .logo').forEach((el) => (el.style.background = tile[el.dataset.site] || '#556'));
    $('#open-all').addEventListener('click', () => {
      let blocked = 0;
      for (const l of state.links) if (!window.open(l.url, '_blank', 'noopener')) blocked++;
      if (blocked) toast(t('search.popup'));
    });
  });

  // ---------- settings ----------
  const nf = $('#notify-form');
  function renderSettings() {
    const o = state.overview;
    if (!o) return;
    const form = $('#settings-form');
    for (const [k, v] of Object.entries(o.alerts)) if (form[k] && document.activeElement !== form[k]) form[k].value = v;
    const n = o.notify;
    if (!nf.contains(document.activeElement)) {
      nf.quietEnabled.checked = n.quietHours.enabled;
      nf.quietStart.value = n.quietHours.start;
      nf.quietEnd.value = n.quietHours.end;
      nf.digest.value = n.digest;
      nf.digestHour.value = n.digestHour;
      nf.timezone.value = n.timezone;
      $('#notify-types').innerHTML = o.alertTypes.map((x) => `<label class="chip check-chip"><input type="checkbox" name="types" value="${esc(x)}" ${n.types.includes(x) ? 'checked' : ''}><span>${esc(t(`type.${x}`))}</span></label>`).join('');
    }
    $('#channels').textContent = `${t('settings.channels')} ${o.notifyChannels.length ? o.notifyChannels.join(', ') : t('settings.noChannels')}`;
    $('#flush-btn').hidden = !o.notifyChannels.length;
    // One short label per dropped source; the full reason is in the tooltip.
    const why = (r) => (/disallow/i.test(r) ? 'robots' : /403|406|cloudflare|bot/i.test(r) ? 'bot' : /javascript|by script|tiny/i.test(r) ? 'js' : /404|redirect/i.test(r) ? 'gone' : /connection/i.test(r) ? 'offline' : 'nodata');
    $('#dropped').innerHTML = o.dropped.map((d) => `<li title="${esc(d.reason)}"><span class="n">${esc(d.name)}</span><span class="why ${why(d.reason)}">${esc(t(`why.${why(d.reason)}`))}</span></li>`).join('');
    $('#dropped-count').textContent = o.dropped.length;
    $('#exports').innerHTML = ['promos', 'prices', 'alerts', 'watchlist'].map((name) => `<div class="export"><span>${esc(t(`export.${name}`))}</span>
      <a class="btn-outline" href="/api/export/${name}.csv">CSV</a><a class="btn-outline" href="/api/export/${name}.json">JSON</a></div>`).join('');
    updateNotifyBtn();
    if (!$('#view-alerts').hidden) renderRuleForm();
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
  nf.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(nf);
    const body = {
      notify: {
        quietHours: { enabled: f.get('quietEnabled') === 'on', start: f.get('quietStart'), end: f.get('quietEnd') },
        digest: f.get('digest'), digestHour: Number(f.get('digestHour')), timezone: f.get('timezone') || 'Asia/Jakarta', types: f.getAll('types'),
      },
    };
    const msg = $('#notify-msg');
    try {
      await api('/api/settings', { method: 'PUT', body: JSON.stringify(body) });
      msg.textContent = t('settings.saved');
      document.activeElement.blur();
      loadOverview();
    } catch (err) {
      msg.textContent = err.message;
    }
    msg.hidden = false;
  });
  $('#flush-btn').addEventListener('click', async () => {
    try {
      const r = await api('/api/notify/flush', { method: 'POST', body: '{}' });
      toast(t('settings.flushed', { n: r.sent }));
    } catch (err) {
      toast(t('toast.error', { m: err.message }));
    }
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

  /** Same quiet-hours rule as the server, so desktop notifications stay quiet too. */
  function quietNow() {
    const n = state.overview && state.overview.notify;
    if (!n || !n.quietHours.enabled) return false;
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: n.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
    const get = (k) => Number(parts.find((p) => p.type === k).value);
    const now = get('hour') * 60 + get('minute');
    const [sh, sm] = n.quietHours.start.split(':').map(Number);
    const [eh, em] = n.quietHours.end.split(':').map(Number);
    const s = sh * 60 + sm, e = eh * 60 + em;
    return s < e ? now >= s && now < e : now >= s || now < e;
  }

  async function pollAlerts() {
    try {
      const fresh = await api(`/api/alerts?sinceId=${state.lastAlertId}&limit=20`);
      if (!fresh.length) return;
      const maxId = Math.max(...fresh.map((a) => a.id));
      const types = (state.overview && state.overview.notify.types) || [];
      // Do not replay old alerts on the very first visit.
      if (state.lastAlertId && notifyEnabled() && !quietNow()) {
        for (const a of fresh.filter((x) => !types.length || types.includes(x.type)).slice(0, 3)) {
          const n = new Notification(a.title, { body: a.body || '', icon: '/icons/icon-192.png', tag: `pr-${a.id}` });
          if (safeUrl(a.link)) n.onclick = () => window.open(a.link, '_blank', 'noopener');
        }
      }
      state.lastAlertId = maxId;
      localStorage.setItem('pr-last-alert', String(maxId));
      if (!$('#view-overview').hidden) loadOverview();
      else {
        const o = await api('/api/overview');
        state.overview = o;
        setUnread(o.counts.unreadAlerts);
        if (!$('#view-alerts').hidden) loadInbox();
      }
    } catch { /* panel offline; try again next tick */ }
  }

  // ---------- PWA ----------
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  let installEvent = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installEvent = e;
    $('#install').hidden = false;
  });
  $('#install').addEventListener('click', async () => {
    if (!installEvent) return;
    installEvent.prompt();
    await installEvent.userChoice;
    installEvent = null;
    $('#install').hidden = true;
  });
  window.addEventListener('appinstalled', () => ($('#install').hidden = true));

  function renderAll() {
    renderOverview();
    renderSettings();
    if (!$('#view-promos').hidden) (renderFacets(), renderPromos());
    if (!$('#view-prices').hidden) loadRoutes(state.route);
    if (!$('#view-alerts').hidden) (loadInbox(), loadRules());
    if (!$('#view-overview').hidden) loadFeatured();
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
