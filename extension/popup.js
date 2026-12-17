const $ = (id) => document.getElementById(id);
const { resolveSettings } = self.PanelSettings;
let S;

const show = (text) => ($('status').textContent = text);

function describe(r) {
  if (!r) return 'No answer from the page. Reload it and try again.';
  switch (r.status) {
    case 'sent': return `Sent ${r.found ?? r.stored} price(s). ${r.alerts ? r.alerts + ' new alert(s).' : ''}`;
    case 'no-route': return `Found ${r.found} price(s) but no route. Fill in the route above.`;
    case 'invalid': return `Not sent: ${r.errors.join('; ')}`;
    case 'offline': return r.error;
    case 'rejected': return `Panel rejected it: ${r.error}`;
    case 'unchanged': return 'Nothing new on this page.';
    case 'disabled': return 'Logging is off for this site (see options).';
    default: return r.error || r.status;
  }
}

function ago(iso) {
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 60) return `${Math.max(m, 1)} min`;
  if (m < 1440) return `${Math.round(m / 60)} h`;
  return `${Math.round(m / 1440)} d`;
}

// Text only: alert titles come from the panel, so they are never inserted as HTML.
function alertItem(a) {
  const li = document.createElement('li');
  li.className = a.readAt ? '' : 'unread';
  const link = document.createElement('a');
  link.href = a.url && /^https?:\/\//.test(a.url) ? a.url : `${S.panelUrl}/#alerts`;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = a.title;
  const meta = document.createElement('small');
  meta.textContent = `${a.type.replace('_', ' ')} · ${ago(a.createdAt)}`;
  li.append(link, meta);
  return li;
}

async function loadAlerts() {
  const list = $('alerts');
  try {
    const res = await fetch(`${S.panelUrl}/api/alerts?limit=6`);
    if (!res.ok) throw new Error(res.status);
    const alerts = await res.json();
    $('online').classList.add('on');
    list.replaceChildren(...(alerts.length ? alerts.map(alertItem) : [Object.assign(document.createElement('li'), { className: 'muted', textContent: 'No alerts yet.' })]));
    $('read').hidden = !alerts.some((a) => !a.readAt);
  } catch {
    $('online').classList.remove('on');
    $('read').hidden = true;
    list.replaceChildren(Object.assign(document.createElement('li'), { className: 'muted', textContent: `Panel not reachable at ${S.panelUrl}. Run npm start.` }));
  }
}

(async () => {
  const stored = await chrome.storage.local.get(null);
  S = resolveSettings(stored);
  $('enabled').checked = S.enabled;
  $('open').href = `${S.panelUrl}/#alerts`;
  const m = stored.manualRoute;
  if (m && m.until > Date.now()) {
    $('o').value = m.origin;
    $('d').value = m.destination;
    $('dt').value = m.departDate || '';
  }
  if (stored.last) show(`Last: ${stored.last.route} on ${stored.last.site}, ${stored.last.status}, ${new Date(stored.last.at).toLocaleTimeString()}`);
  loadAlerts();
})();

$('enabled').addEventListener('change', (e) => chrome.storage.local.set({ enabled: e.target.checked }));
$('opts').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('read').addEventListener('click', async () => {
  await fetch(`${S.panelUrl}/api/alerts/read`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
  await chrome.runtime.sendMessage({ kind: 'refresh-badge' }).catch(() => {});
  loadAlerts();
});

async function saveRoute() {
  const origin = $('o').value.trim().toUpperCase();
  const destination = $('d').value.trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(origin) && /^[A-Z]{3}$/.test(destination)) {
    await chrome.storage.local.set({ manualRoute: { origin, destination, departDate: $('dt').value || null, until: Date.now() + 3600000 } });
  }
}
['o', 'd', 'dt'].forEach((id) => $(id).addEventListener('change', saveRoute));

$('now').addEventListener('click', async () => {
  await saveRoute();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    show('Reading…');
    show(describe(await chrome.tabs.sendMessage(tab.id, { kind: 'collect-now' })));
    loadAlerts();
  } catch {
    show('This page is not a supported flight site.');
  }
});
