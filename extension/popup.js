const $ = (id) => document.getElementById(id);

function show(text) {
  $('status').textContent = text;
}

function describe(r) {
  if (!r) return 'No answer from the page. Reload it and try again.';
  switch (r.status) {
    case 'sent': return `Sent ${r.found ?? r.stored} price(s) (${r.method || 'ok'}). ${r.alerts ? r.alerts + ' alert(s)!' : ''}`;
    case 'no-route': return `Found ${r.found} price(s) but no route. Fill in the route above.`;
    case 'invalid': return `Not sent: ${r.errors.join('; ')}`;
    case 'offline': return r.error;
    case 'rejected': return `Panel rejected it: ${r.error}`;
    case 'unchanged': return 'Nothing new on this page.';
    default: return r.error || r.status;
  }
}

(async () => {
  const s = await chrome.storage.local.get(['enabled', 'panelUrl', 'manualRoute', 'last']);
  $('enabled').checked = s.enabled !== false;
  if (s.panelUrl) {
    $('panel').value = s.panelUrl;
    $('open').href = `${s.panelUrl}/#prices`;
  }
  if (s.manualRoute && s.manualRoute.until > Date.now()) {
    $('o').value = s.manualRoute.origin;
    $('d').value = s.manualRoute.destination;
    $('dt').value = s.manualRoute.departDate || '';
  }
  if (s.last) show(`Last: ${s.last.route} on ${s.last.site} — ${s.last.status}, ${new Date(s.last.at).toLocaleTimeString()}`);
})();

$('enabled').addEventListener('change', (e) => chrome.storage.local.set({ enabled: e.target.checked }));
$('panel').addEventListener('change', (e) => {
  const v = e.target.value.replace(/\/+$/, '');
  chrome.storage.local.set({ panelUrl: v });
  $('open').href = `${v}/#prices`;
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
  } catch {
    show('This page is not a supported flight site (see selectors.js).');
  }
});
