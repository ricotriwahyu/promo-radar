// Forwards validated price messages to the local panel. It only talks to the panel URL
// (localhost by default); it never requests any travel site.
importScripts('lib/validate.js');

const DEFAULT_PANEL = 'http://127.0.0.1:3999';

function isLocalPanel(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname);
  } catch {
    return false;
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || msg.kind !== 'price' || !sender.tab) return false;
  (async () => {
    const v = self.PriceMessage.validatePriceMessage(msg.payload);
    if (!v.ok) return { status: 'invalid', errors: v.errors };
    const { panelUrl = DEFAULT_PANEL } = await chrome.storage.local.get('panelUrl');
    if (!isLocalPanel(panelUrl)) return { status: 'error', error: 'panel URL must be localhost' };
    try {
      const res = await fetch(`${panelUrl}/api/prices`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(v.value),
      });
      const body = await res.json().catch(() => ({}));
      const result = res.ok
        ? { status: 'sent', stored: body.stored, alerts: (body.alerts || []).length }
        : { status: 'rejected', error: body.error, details: body.details };
      await chrome.storage.local.set({ last: { ...result, at: Date.now(), route: `${v.value.origin}-${v.value.destination}`, site: v.value.site } });
      if (result.alerts) chrome.action.setBadgeText({ text: String(result.alerts), tabId: sender.tab.id });
      return result;
    } catch (error) {
      return { status: 'offline', error: 'Panel not reachable. Is `npm start` running?' };
    }
  })().then(reply);
  return true;
});
