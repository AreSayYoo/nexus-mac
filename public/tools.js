'use strict';

function createMacTools({ api, ready, copyText }) {
  const $ = id => document.getElementById(id);
  let settings = null, inventory = [], editorBusy = false, launching = false, currentRun = null;
  let clipboardBusy = false, epoch = 0, pollTimer = null, pollBusy = false;
  function setControls() {
    const disabled = !ready();
    for (const id of ['manage-shortcuts', 'open-shortcuts']) $(id).disabled = disabled || editorBusy;
    for (const button of $('shortcut-buttons').querySelectorAll('button')) button.disabled = disabled || launching || currentRun?.state === 'running';
    for (const control of $('shortcut-editor').querySelectorAll('button, select')) control.disabled = disabled || editorBusy;
    $('add-shortcut').disabled = disabled || editorBusy || !settings || !$('mac-shortcut').value;
    for (const id of ['clipboard-text', 'clipboard-get', 'clipboard-send']) $(id).disabled = disabled || clipboardBusy;
    $('clipboard-send').disabled ||= !$('clipboard-text').value.length;
    for (const id of ['clipboard-copy', 'clipboard-clear']) $(id).disabled = clipboardBusy || !$('clipboard-text').value.length;
  }
  function renderRun(run) {
    currentRun = run;
    const labels = run && { running: `Running ${run.name} on your Mac…`, completed: `Completed: ${run.name}`,
      failed: `${run.name}: ${run.message}`, unknown: `${run.name}: ${run.message}` };
    $('shortcut-run-status').textContent = run ? labels[run.state] || 'Check Shortcuts on your Mac for this run’s status.' : 'Tap a saved button to run its shortcut on your Mac.';
    setControls();
  }
  function queuePoll() {
    clearTimeout(pollTimer);
    if (ready() && !document.hidden && currentRun?.state === 'running') pollTimer = setTimeout(pollRun, 1000);
  }
  async function pollRun() {
    if (!ready() || document.hidden || pollBusy) return;
    pollBusy = true;
    const generation = epoch;
    try {
      const result = await api('/api/shortcuts/run');
      if (epoch === generation) renderRun(result.run);
    } catch { /* Reconnection checks the run's status without replaying it. */ }
    finally { if (epoch === generation) { pollBusy = false; queuePoll(); } }
  }
  function populateInventory() {
    $('mac-shortcut').replaceChildren();
    const placeholder = document.createElement('option');
    placeholder.value = ''; placeholder.textContent = inventory.length ? 'Choose a Mac shortcut' : 'No shortcuts found'; $('mac-shortcut').append(placeholder);
    for (const shortcut of inventory.filter(item => !settings.shortcuts.some(saved => saved.id === item.id))) {
      const option = document.createElement('option'); option.value = shortcut.id; option.textContent = shortcut.name; $('mac-shortcut').append(option);
    }
  }
  async function saveButton(url, id) {
    if (!ready() || editorBusy || !settings) return;
    const generation = epoch;
    editorBusy = true; setControls();
    try {
      const saved = await api(url, { id, revision: settings.revision });
      if (epoch !== generation) return;
      settings = saved; renderButtons(); populateInventory();
      $('shortcut-editor-status').textContent = url.endsWith('/remove') ? 'Button removed. The shortcut stays on your Mac.' : 'Saved. Its button will run this shortcut on your Mac.';
    } catch (error) { if (epoch === generation) $('shortcut-editor-status').textContent = error.message; }
    finally { if (epoch === generation) { editorBusy = false; setControls(); } }
  }
  function renderButtons() {
    $('shortcut-buttons').replaceChildren(); $('saved-shortcuts').replaceChildren();
    for (const shortcut of settings?.shortcuts || []) {
      const button = document.createElement('button'); button.type = 'button'; button.textContent = shortcut.name;
      button.onclick = async () => {
        if (!ready() || launching || currentRun?.state === 'running') return;
        const generation = epoch;
        launching = true; setControls();
        $('shortcut-run-status').textContent = `Starting ${shortcut.name} on your Mac…`;
        try {
          const result = await api('/api/shortcuts/run', { id: shortcut.id });
          if (epoch === generation) { renderRun(result.run); queuePoll(); }
        } catch (error) {
          if (epoch === generation) { $('shortcut-run-status').textContent = `${error.message} Check the run status before trying again.`; void pollRun(); }
        } finally { if (epoch === generation) { launching = false; setControls(); } }
      };
      $('shortcut-buttons').append(button);
      const row = document.createElement('article'), label = document.createElement('span'), remove = document.createElement('button');
      label.textContent = shortcut.name; remove.type = 'button'; remove.textContent = 'Remove'; remove.setAttribute('aria-label', `Remove ${shortcut.name} button`);
      remove.onclick = () => saveButton('/api/shortcuts/remove', shortcut.id);
      row.append(label, remove); $('saved-shortcuts').append(row);
    }
    $('shortcut-empty').hidden = !!settings?.shortcuts.length;
    setControls();
  }
  async function loadEditor() {
    if (!ready() || editorBusy) return;
    const generation = epoch;
    editorBusy = true; $('shortcut-editor').hidden = false;
    $('shortcut-editor-status').textContent = 'Loading shortcuts from your Mac…'; setControls();
    try {
      const [saved, available] = await Promise.all([api('/api/shortcuts'), api('/api/shortcuts/available')]);
      if (epoch !== generation) return;
      settings = saved; inventory = available.shortcuts; renderButtons(); populateInventory();
      $('shortcut-editor-status').textContent = inventory.length ? 'Choose a routine you want to run from this panel. Buttons are saved on your Mac.' : 'Create a routine in Shortcuts on your Mac, then reload this list.';
    } catch (error) { if (epoch === generation) $('shortcut-editor-status').textContent = error.message; }
    finally { if (epoch === generation) { editorBusy = false; setControls(); } }
  }
  async function connected() {
    const generation = epoch;
    try {
      const saved = await api('/api/shortcuts');
      if (epoch !== generation) return;
      settings = saved; renderButtons();
    } catch (error) { if (epoch === generation) $('shortcut-run-status').textContent = error.message; }
    await pollRun();
  }
  $('manage-shortcuts').onclick = loadEditor;
  $('reload-shortcuts').onclick = loadEditor;
  $('close-shortcut-editor').onclick = () => { $('shortcut-editor').hidden = true; $('manage-shortcuts').focus(); };
  $('mac-shortcut').onchange = setControls;
  $('shortcut-form').onsubmit = event => { event.preventDefault(); if ($('mac-shortcut').value) void saveButton('/api/shortcuts', $('mac-shortcut').value); };
  $('open-shortcuts').onclick = async () => {
    if (!ready()) return;
    try { await api('/api/shortcuts/open', {}); $('shortcut-run-status').textContent = 'Shortcuts opened on your Mac.'; }
    catch (error) { $('shortcut-run-status').textContent = error.message; }
  };
  $('clipboard-text').oninput = setControls;
  async function transfer(direction) {
    if (!ready() || clipboardBusy) return;
    const generation = epoch;
    clipboardBusy = true; setControls();
    $('clipboard-status').textContent = direction === 'read' ? 'Getting text from your Mac…' : 'Sending text to your Mac…';
    try {
      const result = await api(`/api/clipboard/${direction}`, direction === 'read' ? {} : { text: $('clipboard-text').value });
      if (epoch !== generation) return;
      if (direction === 'read') $('clipboard-text').value = result.text;
      $('clipboard-status').textContent = direction === 'write' ? 'Text copied to your Mac clipboard. Paste it in any Mac app.' : result.text.length ? 'Text received. Tap “Copy on this device” to use it here.' : 'Your Mac’s clipboard has no plain text. Copy some text on the Mac, then try again.';
    } catch (error) { if (epoch === generation) $('clipboard-status').textContent = error.message; }
    finally { if (epoch === generation) { clipboardBusy = false; setControls(); } }
  }
  $('clipboard-get').onclick = () => transfer('read');
  $('clipboard-send').onclick = () => transfer('write');
  $('clipboard-copy').onclick = async () => {
    try { await copyText($('clipboard-text').value); $('clipboard-status').textContent = 'Text copied on this device.'; }
    catch {
      const field = $('clipboard-text'); field.focus(); field.select(); field.setSelectionRange(0, field.value.length);
      $('clipboard-status').textContent = 'Text selected. Choose Copy from your device’s text menu.';
    }
  };
  $('clipboard-clear').onclick = () => {
    $('clipboard-text').value = ''; $('clipboard-status').textContent = 'Text cleared from this panel. Your Mac clipboard is unchanged.'; setControls();
  };
  function disconnected() { clearTimeout(pollTimer); setControls(); }
  function reset() {
    epoch++; clearTimeout(pollTimer); settings = null; inventory = []; currentRun = null;
    launching = editorBusy = clipboardBusy = pollBusy = false;
    $('shortcut-buttons').replaceChildren(); $('saved-shortcuts').replaceChildren();
    $('shortcut-editor').hidden = true; $('shortcut-empty').hidden = false;
    $('clipboard-text').value = ''; $('clipboard-status').textContent = '';
    $('shortcut-run-status').textContent = ''; setControls();
  }
  setControls();
  return { setControls, connected, disconnected, reset };
}
