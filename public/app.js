'use strict';
const $ = id => document.getElementById(id);
const storage = {
  get(key, fallback = '') { try { return localStorage.getItem(key) || fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { $('status').textContent = 'Browser storage is unavailable; this change will not survive a reload.'; } },
  remove(key) { try { localStorage.removeItem(key); } catch {} },
};
let token = storage.get('nexus-pairing-key');
let authenticated = false, local = false, busy = false;
let pairingKey = '';
let requestNumber = 0;
function connection(text, online = false) {
  $('connection').textContent = text;
  $('connection').classList.toggle('online', online);
}
function setControls() {
  for (const button of document.querySelectorAll('[data-action]')) button.disabled = !authenticated || busy;
}
function needPairing() {
  authenticated = false;
  $('pair-panel').hidden = false;
  $('setup-panel').hidden = true;
  $('forget-device').hidden = true;
  for (const id of ['cpu', 'ram', 'disk']) $(id).textContent = '--';
  connection('Pair this device to connect');
  setControls();
}
async function api(url, body) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(url, { method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' });
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401 && url !== '/api/pair') needPairing();
    throw Error(data.error || 'Could not connect to your Mac');
  }
  return data;
}
function clock() {
  const date = new Date();
  $('clock').textContent = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  $('date').textContent = date.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
}
clock();
setInterval(clock, 1000);
async function copyText(value) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(value); return; }
  } catch {}
  // Home network HTTP pages may not have the modern Clipboard API.
  const field = document.createElement('textarea');
  field.value = value;
  field.className = 'sr-only';
  field.setAttribute('readonly', '');
  document.body.append(field);
  const previous = document.activeElement;
  field.focus();
  field.select();
  field.setSelectionRange(0, field.value.length);
  try { if (!document.execCommand('copy')) throw Error('Copy unavailable. Select and copy the text manually.'); }
  finally { field.remove(); previous?.focus(); }
}
async function showSetup() {
  const setup = await api('/api/pairing');
  pairingKey = setup.key;
  $('setup-key').value = pairingKey;
  const root = $('pair-links');
  root.replaceChildren();
  if (!setup.urls.length) root.textContent = 'No home network address found. Connect your Mac to Wi-Fi and restart NEXUS.';
  for (const url of setup.urls) {
    const row = document.createElement('div');
    row.className = 'pair-link';
    const label = document.createElement('code');
    label.textContent = url;
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = 'Copy pairing link';
    copy.onclick = async () => {
      try {
        await copyText(`${url}/#pair=${encodeURIComponent(pairingKey)}`);
        $('status').textContent = 'Pairing link copied. Send it to your own iPad and open it there.';
      } catch (error) { $('status').textContent = error.message; }
    };
    row.append(label, copy);
    root.append(row);
  }
}
async function action(name) {
  if (busy || !authenticated) return;
  busy = true;
  setControls();
  $('status').textContent = `Running ${name}…`;
  try {
    await api('/api/action', { action: name });
    $('status').textContent = `Completed: ${name}`;
  } catch (error) { $('status').textContent = error.message; }
  finally { busy = false; setControls(); }
}
async function connect() {
  const generation = ++requestNumber;
  const session = await api('/api/session');
  if (generation !== requestNumber) return;
  local = session.local;
  if (!session.authenticated) { needPairing(); $('status').textContent = 'Enter your Mac’s pairing key to enable controls.'; return; }
  authenticated = true;
  $('pair-panel').hidden = true;
  $('pair-message').textContent = '';
  $('forget-device').hidden = local;
  $('setup-panel').hidden = !local || !session.lan;
  const catalog = await api('/api/catalog');
  for (const id of ['profiles', 'apps', 'media']) {
    $(id).replaceChildren();
    for (const name of catalog[id]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = name;
      button.dataset.action = name;
      button.onclick = () => action(name);
      $(id).append(button);
    }
  }
  setControls();
  connection(local ? (session.lan ? 'Home Wi-Fi mode · Mac connected' : 'This Mac only · connected') : 'Connected to your Mac', true);
  $('status').textContent = 'Ready';
  if (local && session.lan) await showSetup();
  await stats();
}
async function pair(key) {
  await api('/api/pair', { key });
  token = key;
  storage.set('nexus-pairing-key', key);
  $('pair-key').value = '';
  await connect();
}
$('pair-form').onsubmit = async event => {
  event.preventDefault();
  const button = $('pair-form').querySelector('button');
  button.disabled = true;
  $('pair-message').textContent = 'Connecting…';
  try { await pair($('pair-key').value.trim()); }
  catch (error) { $('pair-message').textContent = error.message; }
  finally { button.disabled = false; }
};
$('copy-key').onclick = async () => {
  try { await copyText(pairingKey); $('status').textContent = 'Pairing key copied. Paste it into NEXUS on your iPad.'; }
  catch (error) { $('status').textContent = error.message; }
};
$('reset-pairing').onclick = async () => {
  if (!confirm('Disconnect every paired device? Each device will need the new pairing key.')) return;
  try {
    await api('/api/reset-pairing', {});
    await showSetup();
    $('status').textContent = 'All paired devices disconnected. Use the new key or link to reconnect.';
  } catch (error) { $('status').textContent = error.message; }
};
$('forget-device').onclick = () => {
  token = '';
  storage.remove('nexus-pairing-key');
  requestNumber++;
  needPairing();
  $('status').textContent = 'This device has forgotten the pairing key.';
};
async function stats() {
  if (!authenticated) return;
  try {
    const values = await api('/api/stats');
    if (!authenticated) return;
    $('cpu').textContent = `${values.cpu}%`;
    $('ram').textContent = `${values.ram}%`;
    $('disk').textContent = values.disk || '--';
    connection(local ? 'Mac connected' : 'Connected to your Mac', true);
  } catch (error) {
    if (authenticated) connection('Mac unreachable · retrying…');
  }
}
setInterval(stats, 3000);
$('notes').value = storage.get('nexus-notes');
$('notes').oninput = () => storage.set('nexus-notes', $('notes').value);
let snippets = [];
try {
  const saved = JSON.parse(storage.get('nexus-snippets', '[]'));
  if (Array.isArray(saved)) snippets = saved.filter(item => item && typeof item.name === 'string' && typeof item.code === 'string');
} catch {}
function renderSnippets() {
  $('snippets').replaceChildren();
  snippets.forEach((snippet, index) => {
    const row = document.createElement('article');
    const label = document.createElement('span');
    label.textContent = snippet.name;
    const copy = document.createElement('button');
    copy.textContent = 'Copy';
    copy.onclick = async () => {
      try { await copyText(snippet.code); $('status').textContent = 'Snippet copied'; }
      catch (error) { $('status').textContent = error.message; }
    };
    const remove = document.createElement('button');
    remove.textContent = 'Delete';
    remove.onclick = () => { snippets.splice(index, 1); persistSnippets(); };
    row.append(label, copy, remove);
    $('snippets').append(row);
  });
}
function persistSnippets() { storage.set('nexus-snippets', JSON.stringify(snippets)); renderSnippets(); }
$('save').onclick = () => {
  if (!$('name').value.trim() || !$('code').value.trim()) return;
  snippets.push({ name: $('name').value, code: $('code').value });
  persistSnippets();
  $('name').value = '';
  $('code').value = '';
};
renderSnippets();
(async () => {
  // Fragments stay out of HTTP requests; remove the secret from the address bar immediately.
  const sharedKey = new URLSearchParams(location.hash.slice(1)).get('pair');
  if (sharedKey) history.replaceState(null, '', location.pathname);
  try {
    if (sharedKey) await pair(sharedKey);
    else await connect();
  } catch (error) {
    connection('Could not connect to your Mac');
    $('pair-message').textContent = error.message;
    $('status').textContent = error.message;
    $('pair-panel').hidden = false;
  }
})();
