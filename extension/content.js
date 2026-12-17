// Reads prices from the page the user has open. It never clicks, scrolls, navigates or
// makes requests of its own: it only reads the DOM that the user's own visit rendered.
(function () {
  const { SITES } = self.PriceSelectors;
  const { TYPE, parseIdr, validatePriceMessage } = self.PriceMessage;
  const site = SITES.find((s) => s.match(location));
  if (!site) return;

  let lastSent = '';

  function visible(el) {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function fromSelectors() {
    if (!site.card || !site.price) return [];
    const out = [];
    for (const card of document.querySelectorAll(site.card)) {
      if (!visible(card)) continue;
      const priceEl = card.querySelector(site.price);
      const text = priceEl ? priceEl.getAttribute('aria-label') || priceEl.textContent : '';
      const priceIdr = parseIdr(text);
      if (!priceIdr) continue;
      let airline = null;
      if (site.airline) {
        const a = card.querySelector(site.airline);
        airline = a ? (a.getAttribute('alt') || a.textContent || '').trim() || null : null;
      }
      out.push({ priceIdr, airline });
    }
    return out;
  }

  // Fallback: visible text nodes that look like a rupiah price.
  function fromText() {
    const out = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode()) && out.length < 200) {
      const text = node.nodeValue;
      if (!/(Rp|IDR)\s?\d/.test(text) || text.length > 60) continue;
      const el = node.parentElement;
      if (!el || !visible(el) || el.closest('s, del, [style*="line-through"]')) continue; // skip struck-out prices
      const priceIdr = parseIdr(text);
      if (priceIdr) out.push({ priceIdr, airline: null });
    }
    return out;
  }

  function routeFromText() {
    const m = (document.title + ' ' + (document.querySelector('h1')?.textContent || '')).match(/\b([A-Z]{3})\s*(?:–|-|→|to|ke)\s*([A-Z]{3})\b/);
    return m ? { origin: m[1], destination: m[2] } : null;
  }

  async function collect() {
    const { manualRoute } = await chrome.storage.local.get('manualRoute');
    const route = site.route(location, document) || routeFromText() || (manualRoute && manualRoute.until > Date.now() ? manualRoute : null);
    let prices = fromSelectors();
    const method = prices.length ? 'selectors' : 'text-fallback';
    if (!prices.length) prices = fromText();
    // Dedupe and keep the 30 cheapest.
    const seen = new Set();
    prices = prices
      .filter((p) => (seen.has(p.priceIdr + '|' + p.airline) ? false : seen.add(p.priceIdr + '|' + p.airline)))
      .sort((a, b) => a.priceIdr - b.priceIdr)
      .slice(0, 30);
    return { route, prices, method };
  }

  async function run(manual = false) {
    const { enabled = true, disabledSites = [] } = await chrome.storage.local.get(['enabled', 'disabledSites']);
    if ((!enabled || disabledSites.includes(site.id)) && !manual) return { status: 'disabled' };
    const { route, prices, method } = await collect();
    if (!route) return { status: 'no-route', found: prices.length };
    const msg = {
      type: TYPE,
      site: site.id,
      url: location.href,
      origin: route.origin,
      destination: route.destination,
      departDate: route.departDate || null,
      returnDate: route.returnDate || null,
      prices: prices.filter((p) => p.priceIdr >= 50000),
    };
    const v = validatePriceMessage(msg);
    if (!v.ok) return { status: 'invalid', errors: v.errors, found: prices.length };
    const key = JSON.stringify([msg.origin, msg.destination, msg.departDate, msg.prices.map((p) => p.priceIdr)]);
    if (key === lastSent && !manual) return { status: 'unchanged' };
    lastSent = key;
    const res = await chrome.runtime.sendMessage({ kind: 'price', payload: v.value, manual });
    return { ...res, method, found: msg.prices.length };
  }

  let timer;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => run().catch(() => {}), 2500);
  };
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  schedule();

  chrome.runtime.onMessage.addListener((m, _sender, reply) => {
    if (m && m.kind === 'collect-now') {
      run(true).then(reply, (e) => reply({ status: 'error', error: e.message }));
      return true;
    }
    return false;
  });
})();
