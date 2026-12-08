'use strict';
const $ = id => document.getElementById(id);
const storage = {
  get(key, fallback = '') { try { return localStorage.getItem(key) || fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { $('status').textContent = 'Browser storage is unavailable; this change will not survive a reload.'; } },
  remove(key) { try { localStorage.removeItem(key); } catch {} },
};
let token = storage.get('nexus-pairing-key');
let authenticated = false, local = false, busy = false;
let macConnected = false, sessionReady = false, statsLoading = false;
let connectionState = { status: 'connecting', lastSeen: null };
let pairingKey = '';
let requestNumber = 0;
let workspaceSettings = null, availableApps = [], draftApps = [];
let activeWorkspace = '', workspaceDirty = false, editorBusy = false;
let siteSettings = null, activeSite = '', siteTabId = '', siteDirty = false, siteLoading = false;
let diaPins = [];
let appConfiguration = null, appLoading = false;
const macTools = createMacTools({ api, ready: () => authenticated && macConnected, copyText });
function renderConnection() {
  const { status, lastSeen } = connectionState;
  const labels = { connecting: 'Connecting to your Mac…', connected: 'Mac connected',
    reconnecting: 'Reconnecting…', unavailable: 'Mac unavailable', pairing: 'Pair this device to connect' };
  const details = {
    connecting: 'Checking your Mac’s connection.',
    connected: 'Ready. Your Mac is responding over this connection.',
    reconnecting: 'Trying again automatically. Mac controls will return when it responds.',
    unavailable: 'Wake your Mac and check that both devices are on the same home Wi-Fi. Retrying automatically.',
    pairing: 'Enter your Mac’s pairing key to enable controls.',
  };
  const label = navigator.onLine === false ? 'This device is offline' : labels[status];
  if ($('connection').textContent !== label) $('connection').textContent = label;
  $('connection').dataset.state = navigator.onLine === false ? 'unavailable' : status;
  $('connection').classList.toggle('online', macConnected);
  const detail = navigator.onLine === false ? 'Reconnect this device to your home Wi-Fi. NEXUS will try again automatically.' : details[status];
  if ($('connection-detail').textContent !== detail) $('connection-detail').textContent = detail;
  $('retry-connection').hidden = !['reconnecting', 'unavailable'].includes(status) && navigator.onLine !== false;
  $('last-seen').hidden = lastSeen === null || status === 'connected' || status === 'pairing';
  if (lastSeen !== null) {
    const seconds = Math.max(0, Math.floor((Date.now() - lastSeen) / 1000));
    const minutes = Math.floor(seconds / 60);
    $('last-seen').textContent = seconds < 5 ? 'Last response: just now' : seconds < 60 ? `Last response: ${seconds} seconds ago` : `Last response: ${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  }
}
function setControls() {
  for (const button of document.querySelectorAll('[data-action]')) button.disabled = !authenticated || !macConnected || busy;
  $('reset-pairing').disabled = !macConnected;
  setEditorControls();
  setSiteControls();
  setAppControls();
  macTools.setControls();
}
function needPairing() {
  authenticated = false;
  sessionReady = false;
  macConnected = false;
  macTools.reset();
  connectionState = { ...connectionState, status: 'pairing' };
  renderConnection();
  $('pair-panel').hidden = false;
  $('setup-panel').hidden = true;
  $('forget-device').hidden = true;
  $('edit-workspaces').hidden = true;
  $('workspace-editor').hidden = true;
  workspaceSettings = null;
  workspaceDirty = false;
  siteSettings = null; siteDirty = false; diaPins = [];
  $('site-editor').hidden = true;
  $('edit-sites').hidden = true; $('add-site').hidden = true;
  $('sites').replaceChildren();
  $('manage-apps').hidden = true; $('app-editor').hidden = true; appConfiguration = null;
  for (const id of ['cpu', 'ram', 'disk']) $(id).textContent = '--';
  $('status').textContent = 'Enter your Mac’s pairing key to enable controls.';
  setControls();
}
async function api(url, body, signal) {
  const generation = requestNumber;
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(url, { method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store', signal });
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401 && url !== '/api/pair' && generation === requestNumber && !signal?.aborted) needPairing();
    throw Object.assign(Error(data.error || 'Could not connect to your Mac'), { status: response.status });
  }
  return data;
}
function clock() {
  const date = new Date();
  $('clock').textContent = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  $('date').textContent = date.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
  renderConnection();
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
async function showSetup(signal) {
  const setup = await api('/api/pairing', undefined, signal);
  if (signal?.aborted) return;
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
  if (busy || !authenticated || !macConnected) return;
  busy = true;
  setControls();
  $('status').textContent = `Running ${name}…`;
  try {
    await api('/api/action', { action: name });
    $('status').textContent = `Completed: ${name}`;
  } catch (error) { $('status').textContent = error.message; }
  finally { busy = false; setControls(); }
}
async function connect(signal) {
  const generation = requestNumber;
  const session = await api('/api/session', undefined, signal);
  if (generation !== requestNumber || signal.aborted) throw Error('Connection check cancelled');
  local = session.local;
  $('server-mode').hidden = !session.background;
  $('server-mode').textContent = session.background ? 'Starts automatically at Mac login' : '';
  if (!session.authenticated) {
    if (authenticated || $('pair-panel').hidden) needPairing();
    return false;
  }
  if (sessionReady) return true;
  authenticated = true;
  $('pair-panel').hidden = true;
  $('pair-message').textContent = '';
  $('forget-device').hidden = local;
  $('setup-panel').hidden = !local || !session.lan;
  const catalog = await api('/api/catalog', undefined, signal);
  if (generation !== requestNumber || signal.aborted) throw Error('Connection check cancelled');
  availableApps = catalog.apps;
  $('edit-workspaces').hidden = false;
  for (const id of ['profiles', 'apps', 'media']) {
    $(id).replaceChildren();
    for (const name of (id === 'apps' ? catalog.launcherApps || catalog.apps : catalog[id])) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = name;
      button.dataset.action = name;
      button.onclick = () => action(name);
      $(id).append(button);
    }
  }
  await refreshSites(signal);
  if (generation !== requestNumber || signal.aborted) throw Error('Connection check cancelled');
  $('edit-sites').hidden = false; $('add-site').hidden = false; $('manage-apps').hidden = false;
  setControls();
  $('status').textContent = 'Ready';
  if (local && session.lan) await showSetup(signal);
  if (generation !== requestNumber || signal.aborted) throw Error('Connection check cancelled');
  sessionReady = true;
  return true;
}
function setEditorControls() {
  const disabled = !authenticated || !macConnected || busy || editorBusy;
  $('edit-workspaces').disabled = disabled;
  for (const control of $('workspace-form').querySelectorAll('input, select, button')) control.disabled = disabled;
  $('save-workspace').disabled = disabled || !workspaceSettings || !workspaceDirty || draftApps.length === 0;
  $('workspace-name').disabled = disabled || !workspaceSettings;
  for (const button of document.querySelectorAll('[data-order-index]')) {
    const index = Number(button.dataset.orderIndex);
    button.disabled = disabled || (button.dataset.direction === '-1' ? index === 0 : index === draftApps.length - 1);
  }
}
function updateWorkspaceDirty() {
  workspaceDirty = JSON.stringify(draftApps) !== JSON.stringify(workspaceSettings.workspaces[activeWorkspace]);
  $('workspace-message').textContent = draftApps.length === 0 ? 'Choose at least one app.' : workspaceDirty ? 'Unsaved changes' : 'These choices are saved on your Mac.';
  setEditorControls();
}
function renderWorkspaceOrder() {
  $('workspace-order').replaceChildren();
  draftApps.forEach((name, index) => {
    const row = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = name;
    row.append(label);
    for (const direction of [-1, 1]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = direction === -1 ? '↑' : '↓';
      button.setAttribute('aria-label', `Move ${name} ${direction === -1 ? 'earlier' : 'later'}`);
      button.dataset.orderIndex = index;
      button.dataset.direction = direction;
      button.onclick = () => {
        const target = index + direction;
        if (target < 0 || target >= draftApps.length) return;
        [draftApps[index], draftApps[target]] = [draftApps[target], draftApps[index]];
        renderWorkspaceOrder();
        updateWorkspaceDirty();
      };
      row.append(button);
    }
    $('workspace-order').append(row);
  });
  setEditorControls();
}
function selectWorkspace(name) {
  activeWorkspace = name;
  draftApps = [...workspaceSettings.workspaces[name]];
  $('workspace-name').value = name;
  $('workspace-choices').replaceChildren();
  for (const app of availableApps) {
    const label = document.createElement('label');
    label.className = 'workspace-choice';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = draftApps.includes(app);
    checkbox.onchange = () => {
      if (checkbox.checked) draftApps.push(app);
      else draftApps = draftApps.filter(name => name !== app);
      renderWorkspaceOrder();
      updateWorkspaceDirty();
    };
    const text = document.createElement('span');
    text.textContent = app;
    label.append(checkbox, text);
    $('workspace-choices').append(label);
  }
  renderWorkspaceOrder();
  updateWorkspaceDirty();
}
async function loadWorkspaceEditor() {
  if (!authenticated || !macConnected || editorBusy) return;
  editorBusy = true;
  $('workspace-editor').hidden = false;
  $('workspace-message').textContent = 'Loading saved workspaces…';
  setEditorControls();
  try {
    const settings = await api('/api/workspaces');
    if (!authenticated) return;
    workspaceSettings = settings;
    $('workspace-name').replaceChildren();
    for (const name of Object.keys(settings.workspaces)) {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = name;
      $('workspace-name').append(option);
    }
    selectWorkspace(Object.hasOwn(settings.workspaces, activeWorkspace) ? activeWorkspace : Object.keys(settings.workspaces)[0]);
  } catch (error) { $('workspace-message').textContent = error.message; }
  finally { editorBusy = false; setEditorControls(); }
}
$('edit-workspaces').onclick = () => {
  if (!$('workspace-editor').hidden) { $('workspace-name').focus(); return; }
  loadWorkspaceEditor();
};
$('workspace-name').onchange = () => {
  if (workspaceDirty && !confirm('Discard your unsaved workspace changes?')) {
    $('workspace-name').value = activeWorkspace;
    return;
  }
  selectWorkspace($('workspace-name').value);
};
$('reload-workspaces').onclick = () => {
  if (workspaceDirty && !confirm('Reload the saved choices and discard your unsaved changes?')) return;
  loadWorkspaceEditor();
};
$('close-workspace-editor').onclick = () => {
  if (workspaceDirty && !confirm('Discard your unsaved workspace changes?')) return;
  workspaceDirty = false;
  $('workspace-editor').hidden = true;
  $('edit-workspaces').focus();
};
$('workspace-form').onsubmit = async event => {
  event.preventDefault();
  if (!authenticated || !macConnected || busy || editorBusy || !workspaceSettings || !workspaceDirty || draftApps.length === 0) return;
  editorBusy = true;
  setEditorControls();
  $('workspace-message').textContent = 'Saving to your Mac…';
  try {
    const saved = await api('/api/workspaces', { name: activeWorkspace, apps: draftApps, revision: workspaceSettings.revision });
    if (!authenticated) return;
    workspaceSettings = saved;
    selectWorkspace(activeWorkspace);
    $('workspace-message').textContent = 'Saved. Your workspace will open these apps in this order.';
    $('status').textContent = `Saved ${activeWorkspace}`;
  } catch (error) {
    $('workspace-message').textContent = error.status === 409 ? `${error.message} Use “Reload saved choices” to see the latest settings.` : error.message;
  } finally { editorBusy = false; setEditorControls(); }
};
window.addEventListener('beforeunload', event => {
  if (workspaceDirty || siteDirty) { event.preventDefault(); event.returnValue = ''; }
});

function setSiteControls() {
  const disabled = !authenticated || !macConnected || busy || siteLoading;
  for (const button of document.querySelectorAll('[data-site-id]')) button.disabled = disabled;
  $('edit-sites').disabled = disabled;
  $('add-site').disabled = disabled;
  for (const control of $('site-form').querySelectorAll('input, select, button')) control.disabled = disabled;
  $('save-site').disabled = disabled || !siteSettings || !siteDirty || !$('site-name').value.trim();
  $('site-choice').disabled = disabled || !siteSettings;
  $('dia-pin').disabled = disabled || diaPins.length === 0;
}
function renderSiteButtons() {
  $('sites').replaceChildren();
  for (const site of siteSettings.sites) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.siteId = site.id;
    const name = document.createElement('span');
    name.textContent = site.name;
    const subtitle = document.createElement('small');
    subtitle.textContent = site.url ? (site.profile || 'Dia') : 'Set up';
    button.append(name, subtitle);
    button.onclick = () => site.url ? openSite(site.id) : showSiteEditor(site.id);
    $('sites').append(button);
  }
  if (!siteSettings.sites.length) $('sites').textContent = 'Add your first website to get started.';
  setSiteControls();
}
async function refreshSites(signal) {
  const settings = await api('/api/sites', undefined, signal);
  if (!authenticated || signal?.aborted) return;
  siteSettings = settings;
  renderSiteButtons();
}
function siteFields() {
  return { name: $('site-name').value.trim(), url: $('site-url').value.trim(), profile: $('site-profile').value.trim(), tabId: siteTabId };
}
function updateSiteDirty() {
  const saved = siteSettings?.sites.find(site => site.id === activeSite);
  const baseline = saved ? { name: saved.name, url: saved.url, profile: saved.profile, tabId: saved.tabId } : { name: '', url: '', profile: '', tabId: '' };
  siteDirty = JSON.stringify(siteFields()) !== JSON.stringify(baseline);
  $('site-message').textContent = siteDirty ? 'Unsaved changes' : saved?.url ? 'This shortcut is saved on your Mac.' : 'Name your website and choose a pin or enter its URL.';
  setSiteControls();
}
function selectSite(id) {
  activeSite = id;
  const site = siteSettings.sites.find(site => site.id === id);
  $('site-choice').value = id;
  $('site-name').value = site?.name || '';
  $('site-url').value = site?.url || '';
  $('site-profile').value = site?.profile || '';
  siteTabId = site?.tabId || '';
  $('dia-pin').value = '';
  $('delete-site').hidden = !site;
  updateSiteDirty();
}
function populateSiteChoices(preferred) {
  $('site-choice').replaceChildren();
  for (const site of siteSettings.sites) {
    const option = document.createElement('option');
    option.value = site.id; option.textContent = site.name;
    $('site-choice').append(option);
  }
  const add = document.createElement('option'); add.value = ''; add.textContent = '+ Add a website'; $('site-choice').append(add);
  selectSite(preferred && siteSettings.sites.some(site => site.id === preferred) ? preferred : '');
}
async function showSiteEditor(preferred) {
  if (!authenticated || !macConnected || siteLoading) return;
  if (siteDirty && !confirm('Discard your unsaved website changes?')) return;
  siteLoading = true;
  $('site-editor').hidden = false;
  $('site-message').textContent = 'Loading saved websites…';
  setSiteControls();
  try {
    await refreshSites();
    if (!authenticated) return;
    populateSiteChoices(preferred);
  } catch (error) { $('site-message').textContent = error.message; }
  finally { siteLoading = false; setSiteControls(); }
}
async function openSite(id) {
  if (!authenticated || !macConnected || busy || siteLoading) return;
  const site = siteSettings.sites.find(site => site.id === id);
  busy = true; setControls();
  $('status').textContent = `Opening ${site.name} in Dia…`;
  try {
    const result = await api('/api/sites/open', { id });
    $('status').textContent = `${result.behavior === 'focused' ? 'Switched to' : 'Opened'} ${result.name} in Dia on your Mac`;
  } catch (error) { $('status').textContent = error.message; }
  finally { busy = false; setControls(); }
}
$('edit-sites').onclick = () => {
  if (!$('site-editor').hidden) { $('site-choice').focus(); return; }
  showSiteEditor(activeSite || siteSettings?.sites[0]?.id || '');
};
$('add-site').onclick = () => showSiteEditor('');
$('site-choice').onchange = () => {
  if (siteDirty && !confirm('Discard your unsaved website changes?')) { $('site-choice').value = activeSite; return; }
  selectSite($('site-choice').value);
};
$('site-name').oninput = updateSiteDirty;
for (const id of ['site-url', 'site-profile']) $(id).oninput = () => { siteTabId = ''; $('dia-pin').value = ''; updateSiteDirty(); };
$('reload-sites').onclick = () => showSiteEditor(activeSite);
$('close-site-editor').onclick = () => {
  if (siteDirty && !confirm('Discard your unsaved website changes?')) return;
  siteDirty = false; $('site-editor').hidden = true; $('edit-sites').focus();
};
$('load-dia-pins').onclick = async () => {
  if (!authenticated || !macConnected || busy || siteLoading) return;
  siteLoading = true; setSiteControls();
  $('pin-help').textContent = 'Reading pinned tabs from Dia…';
  try {
    const result = await api('/api/dia/pins');
    if (!authenticated) return;
    diaPins = result.pins;
    $('dia-pin').replaceChildren();
    const empty = document.createElement('option'); empty.value = ''; empty.textContent = 'Choose a pinned tab'; $('dia-pin').append(empty);
    diaPins.forEach((pin, index) => {
      const option = document.createElement('option'); option.value = String(index);
      option.textContent = `${pin.title || new URL(pin.url).hostname} — ${pin.profile}`;
      $('dia-pin').append(option);
    });
    $('dia-profiles').replaceChildren();
    for (const name of result.profiles) { const option = document.createElement('option'); option.value = name; $('dia-profiles').append(option); }
    $('pin-help').textContent = !result.running ? 'Dia is not running. Open it on your Mac, then load pins again.' : !diaPins.length ? 'No supported website pins found. Pin a website in Dia or enter its URL above.' : `${diaPins.length} pinned tabs found. Choose one, then save this shortcut.`;
  } catch (error) { $('pin-help').textContent = error.message; }
  finally { siteLoading = false; setSiteControls(); }
};
$('dia-pin').onchange = () => {
  if ($('dia-pin').value === '') return;
  const pin = diaPins[Number($('dia-pin').value)];
  $('site-url').value = pin.url; $('site-profile').value = pin.profile; siteTabId = pin.tabId;
  if (!$('site-name').value.trim()) $('site-name').value = pin.title.slice(0, 40) || new URL(pin.url).hostname;
  updateSiteDirty();
};
$('site-form').onsubmit = async event => {
  event.preventDefault();
  if (!authenticated || !macConnected || busy || siteLoading || !siteSettings || !siteDirty) return;
  siteLoading = true; setSiteControls();
  $('site-message').textContent = 'Saving to your Mac…';
  try {
    const saved = await api('/api/sites', { id: activeSite, ...siteFields(), revision: siteSettings.revision });
    if (!authenticated) return;
    siteSettings = saved; renderSiteButtons(); populateSiteChoices(saved.savedId);
    $('site-message').textContent = 'Saved. Tap the website button to open it in Dia on your Mac.';
    $('status').textContent = `Saved ${$('site-name').value}`;
  } catch (error) { $('site-message').textContent = error.message; }
  finally { siteLoading = false; setSiteControls(); }
};
$('delete-site').onclick = async () => {
  const site = siteSettings?.sites.find(site => site.id === activeSite);
  if (!site || !confirm(`Remove the ${site.name} shortcut from NEXUS? This does not remove its pin from Dia.`)) return;
  siteLoading = true; setSiteControls();
  try {
    const saved = await api('/api/sites/delete', { id: activeSite, revision: siteSettings.revision });
    if (!authenticated) return;
    siteSettings = saved; renderSiteButtons(); populateSiteChoices(saved.sites[0]?.id || '');
    $('site-message').textContent = 'Shortcut removed from NEXUS. Its Dia tab is unchanged.';
  } catch (error) { $('site-message').textContent = error.message; }
  finally { siteLoading = false; setSiteControls(); }
};

function setAppControls() {
  const disabled = !authenticated || !macConnected || busy || appLoading;
  $('manage-apps').disabled = disabled;
  for (const control of $('app-editor').querySelectorAll('button, select')) control.disabled = disabled;
  $('add-app-shortcut').disabled = disabled || !$('installed-app').value;
}
async function refreshAppButtons() {
  const catalog = await api('/api/catalog');
  availableApps = catalog.apps;
  $('apps').replaceChildren();
  for (const name of catalog.launcherApps || catalog.apps) {
    const button = document.createElement('button');button.type = 'button';button.textContent = name;
    button.dataset.action = name;button.onclick = () => action(name);$('apps').append(button);
  }
  if (!($('apps').children.length)) $('apps').textContent = 'Add an installed app to get started.';
  setControls();
}
function renderAppShortcuts() {
  $('app-shortcuts').replaceChildren();
  for (const app of appConfiguration.apps.filter(app => app.visible)) {
    const row = document.createElement('article'), label = document.createElement('span'), remove = document.createElement('button');
    label.textContent = app.name;remove.type = 'button';remove.textContent = 'Remove';remove.setAttribute('aria-label', `Remove ${app.name} shortcut`);
    remove.onclick = async () => {
      if (!authenticated || !macConnected || appLoading || busy) return;
      appLoading = true;setAppControls();
      try {
        const saved = await api('/api/apps/remove', { name: app.name, revision: appConfiguration.revision });
        if (!authenticated) return;
        appConfiguration = saved;renderAppShortcuts();await refreshAppButtons();
        $('app-message').textContent = `Removed the ${app.name} shortcut. The app is still installed.`;
      } catch (error) { $('app-message').textContent = error.message; }
      finally { appLoading = false;setAppControls(); }
    };
    row.append(label, remove);$('app-shortcuts').append(row);
  }
  setAppControls();
}
async function loadAppEditor() {
  if (!authenticated || !macConnected || appLoading || busy) return;
  appLoading = true;$('app-editor').hidden = false;setAppControls();$('app-message').textContent = 'Loading installed apps from your Mac…';
  try {
    const [saved, inventory] = await Promise.all([api('/api/apps'), api('/api/apps/available')]);
    if (!authenticated) return;
    appConfiguration = saved;$('installed-app').replaceChildren();
    const empty = document.createElement('option');empty.value = '';empty.textContent = 'Choose an installed Mac app';$('installed-app').append(empty);
    for (const app of inventory.applications) {
      const option = document.createElement('option');option.value = app.path;option.textContent = app.name;$('installed-app').append(option);
    }
    renderAppShortcuts();$('app-message').textContent = 'Choose an app to add, or remove a launcher shortcut below.';
  } catch (error) { $('app-message').textContent = error.message; }
  finally { appLoading = false;setAppControls(); }
}
$('manage-apps').onclick = loadAppEditor;
$('reload-apps').onclick = loadAppEditor;
$('close-app-editor').onclick = () => { $('app-editor').hidden = true;$('manage-apps').focus(); };
$('installed-app').onchange = setAppControls;
$('add-app-form').onsubmit = async event => {
  event.preventDefault();
  if (!authenticated || !macConnected || appLoading || busy || !appConfiguration || !$('installed-app').value) return;
  appLoading = true;setAppControls();
  try {
    const saved = await api('/api/apps', { path: $('installed-app').value, revision: appConfiguration.revision });
    if (!authenticated) return;
    appConfiguration = saved;renderAppShortcuts();await refreshAppButtons();$('app-message').textContent = 'App shortcut saved on your Mac.';
  } catch (error) { $('app-message').textContent = error.message; }
  finally { appLoading = false;setAppControls(); }
};

async function pair(key) {
  monitor.stop();
  requestNumber++;
  try {
    await api('/api/pair', { key });
    token = key;
    storage.set('nexus-pairing-key', key);
    $('pair-key').value = '';
    sessionReady = false;
    authenticated = false;
  } finally { await monitor.start(); }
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
  monitor.stop();
  token = '';
  storage.remove('nexus-pairing-key');
  requestNumber++;
  needPairing();
  $('status').textContent = 'This device has forgotten the pairing key.';
  monitor.start();
};
async function stats() {
  if (!authenticated || !macConnected || statsLoading || document.hidden) return;
  statsLoading = true;
  const generation = requestNumber;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const values = await api('/api/stats', undefined, controller.signal);
    if (!authenticated || !macConnected || generation !== requestNumber) return;
    $('cpu').textContent = `${values.cpu}%`;
    $('ram').textContent = `${values.ram}%`;
    $('disk').textContent = values.disk || '--';
    document.querySelector('.stats').dataset.stale = 'false';
  } catch {
    for (const id of ['cpu', 'ram', 'disk']) $(id).textContent = '--';
    document.querySelector('.stats').dataset.stale = 'true';
  } finally { clearTimeout(timer); statsLoading = false; }
}
const monitor = createConnectionMonitor({
  probe: connect,
  onChange(state) {
    const wasConnected = macConnected;
    connectionState = state;
    macConnected = state.status === 'connected' && navigator.onLine !== false;
    renderConnection();
    setControls();
    if (!macConnected) {
      for (const id of ['cpu', 'ram', 'disk']) $(id).textContent = '--';
      document.querySelector('.stats').dataset.stale = 'true';
      macTools.disconnected();
    } else if (!wasConnected) { void stats(); void macTools.connected(); }
  },
});
$('retry-connection').onclick = () => monitor.check();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) monitor.stop();
  else monitor.start();
});
for (const event of ['online', 'offline']) window.addEventListener(event, () => {
  monitor.stop();
  if (!document.hidden) monitor.start();
});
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
    else if (!document.hidden) await monitor.start();
  } catch (error) {
    $('pair-message').textContent = error.message;
    $('status').textContent = error.message;
    $('pair-panel').hidden = false;
    if (!document.hidden) monitor.start();
  }
})();
