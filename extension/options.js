const $ = (id) => document.getElementById(id);
const { resolveSettings, normalizePanelUrl } = self.PanelSettings;
const SITE_IDS = self.PriceSelectors.SITES.map((s) => s.id);

function render(s) {
  $('panelUrl').value = s.panelUrl;
  $('enabled').checked = s.enabled;
  $('checkAlerts').checked = s.checkAlerts;
  $('checkMinutes').value = String(s.checkMinutes);
  $('sites').replaceChildren(
    ...SITE_IDS.map((id) => {
      const label = document.createElement('label');
      const box = Object.assign(document.createElement('input'), { type: 'checkbox', value: id, checked: !s.disabledSites.includes(id) });
      label.append(box, ` ${id}`);
      return label;
    }),
  );
}

chrome.storage.local.get(null).then((stored) => render(resolveSettings(stored)));

$('test').addEventListener('click', async () => {
  const url = normalizePanelUrl($('panelUrl').value);
  const msg = $('testMsg');
  if (!url) return Object.assign(msg, { className: 'bad', textContent: 'Must be http://127.0.0.1 or http://localhost.' });
  try {
    const res = await fetch(`${url}/api/health`);
    const body = await res.json();
    Object.assign(msg, { className: res.ok ? 'good' : 'bad', textContent: res.ok ? `OK · ${body.name || 'panel'}` : `HTTP ${res.status}` });
  } catch {
    Object.assign(msg, { className: 'bad', textContent: 'Not reachable. Is npm start running?' });
  }
});

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const panelUrl = normalizePanelUrl($('panelUrl').value);
  if (!panelUrl) return ($('saved').textContent = 'Panel URL must be http://127.0.0.1 or http://localhost.');
  const next = resolveSettings({
    panelUrl,
    enabled: $('enabled').checked,
    checkAlerts: $('checkAlerts').checked,
    checkMinutes: Number($('checkMinutes').value),
    disabledSites: [...$('sites').querySelectorAll('input')].filter((b) => !b.checked).map((b) => b.value),
  });
  await chrome.storage.local.set(next);
  render(next);
  $('saved').textContent = 'Saved.';
  setTimeout(() => ($('saved').textContent = ''), 2000);
});
