// Forwards validated price messages to the local panel and keeps the toolbar badge in step with
// the panel's unread alerts. It only talks to the panel URL (127.0.0.1/localhost); it never
// requests any travel site.
importScripts('lib/validate.js', 'lib/settings.js');

const { resolveSettings } = self.PanelSettings;
const settings = async () => resolveSettings(await chrome.storage.local.get(null));

async function panel(path, init) {
  const { panelUrl } = await settings();
  const res = await fetch(`${panelUrl}${path}`, init);
  const body = await res.json().catch(() => ({}));
  return { res, body };
}

async function refreshBadge() {
  const s = await settings();
  if (!s.checkAlerts) return chrome.action.setBadgeText({ text: '' });
  try {
    const { res, body } = await panel('/api/alerts?unread=1&limit=100');
    if (!res.ok) throw new Error(String(res.status));
    const n = Array.isArray(body) ? body.length : 0;
    await chrome.action.setBadgeBackgroundColor({ color: '#ff6a13' });
    await chrome.action.setBadgeText({ text: n ? (n > 99 ? '99+' : String(n)) : '' });
    await chrome.storage.local.set({ panelOnline: true });
  } catch {
    await chrome.action.setBadgeText({ text: '' });
    await chrome.storage.local.set({ panelOnline: false });
  }
}

async function schedule() {
  const s = await settings();
  await chrome.alarms.clear('alerts');
  if (s.checkAlerts) chrome.alarms.create('alerts', { periodInMinutes: s.checkMinutes, delayInMinutes: 0.1 });
  else chrome.action.setBadgeText({ text: '' });
}

chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);
chrome.alarms.onAlarm.addListener((a) => a.name === 'alerts' && refreshBadge());
chrome.storage.onChanged.addListener((changes) => {
  if (changes.checkAlerts || changes.checkMinutes || changes.panelUrl) schedule();
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg && msg.kind === 'refresh-badge' && !sender.tab) {
    refreshBadge().then(() => reply({ ok: true }));
    return true;
  }
  if (!msg || msg.kind !== 'price' || !sender.tab) return false;
  (async () => {
    const v = self.PriceMessage.validatePriceMessage(msg.payload);
    if (!v.ok) return { status: 'invalid', errors: v.errors };
    const s = await settings();
    if (s.disabledSites.includes(v.value.site) && !msg.manual) return { status: 'disabled' };
    try {
      const { res, body } = await panel('/api/prices', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(v.value),
      });
      const result = res.ok
        ? { status: 'sent', stored: body.stored, alerts: (body.alerts || []).length }
        : { status: 'rejected', error: body.error, details: body.details };
      await chrome.storage.local.set({ last: { ...result, at: Date.now(), route: `${v.value.origin}-${v.value.destination}`, site: v.value.site } });
      if (result.alerts) refreshBadge();
      return result;
    } catch {
      return { status: 'offline', error: 'Panel not reachable. Is `npm start` running?' };
    }
  })().then(reply);
  return true;
});
