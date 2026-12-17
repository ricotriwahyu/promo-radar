// Extension settings shared by the background worker, popup and options page.
// The panel must run on this machine: the extension never sends data anywhere else.
(function (root) {
  const DEFAULTS = {
    enabled: true, // log prices on supported pages you open
    panelUrl: 'http://127.0.0.1:3999',
    disabledSites: [], // site ids from selectors.js to skip
    checkAlerts: true, // show the unread alert count on the toolbar icon
    checkMinutes: 15,
  };

  /** Normalises a panel URL; returns null unless it is http://127.0.0.1 or http://localhost (any port). */
  function normalizePanelUrl(input) {
    try {
      const u = new URL(String(input || '').trim());
      if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(u.hostname)) return null;
      if (u.username || u.password || u.search || u.hash || (u.pathname && u.pathname !== '/')) return null;
      return `http://${u.hostname}${u.port ? `:${u.port}` : ''}`;
    } catch {
      return null;
    }
  }

  /** Merges stored values over the defaults, dropping anything invalid. */
  function resolveSettings(stored = {}) {
    const s = { ...DEFAULTS };
    if (typeof stored.enabled === 'boolean') s.enabled = stored.enabled;
    if (typeof stored.checkAlerts === 'boolean') s.checkAlerts = stored.checkAlerts;
    const url = normalizePanelUrl(stored.panelUrl);
    if (url) s.panelUrl = url;
    if (Array.isArray(stored.disabledSites)) s.disabledSites = stored.disabledSites.filter((x) => typeof x === 'string' && /^[a-z0-9-]{1,40}$/.test(x));
    const m = Number(stored.checkMinutes);
    if (Number.isInteger(m) && m >= 5 && m <= 240) s.checkMinutes = m;
    return s;
  }

  const api = { DEFAULTS, normalizePanelUrl, resolveSettings };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelSettings = api;
})(typeof self !== 'undefined' ? self : this);
