const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile, spawn } = require('node:child_process');

const validId = value => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const badInput = message => Object.assign(Error(message), { status: 400 });

function parseShortcuts(output) {
  const entries = [], seen = new Set();
  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = line.match(/^(.*?)\s+\(([0-9a-f-]{36})\)\s*$/i);
    if (!match || !validId(match[2]) || !match[1].trim() || match[1].trim().length > 200 || /[\u0000-\u001f\u007f]/.test(match[1])) {
      throw Error('Shortcuts returned an unsupported list. Open Shortcuts on your Mac and try again.');
    }
    const id = match[2].toLowerCase();
    if (!seen.has(id)) entries.push({ id, name: match[1].trim() });
    seen.add(id);
  }
  return entries;
}

function executeShortcuts(args, options = {}) {
  if (args[0] === 'run') return new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/shortcuts', args, { stdio: 'ignore', timeout: options.timeout });
    child.on('error', reject);
    child.on('close', (code, signal) => code === 0 ? resolve('') : reject(Object.assign(Error('Shortcuts did not complete'), { signal })));
  });
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/shortcuts', args, { timeout: 10000, maxBuffer: 1024 * 1024, ...options }, (error, output) => error ? reject(error) : resolve(output));
  });
}

function createShortcutStore(directory) {
  const filename = path.join(directory, 'shortcuts.json');
  let shortcuts = [], revision = 0;
  if (fs.existsSync(directory) && fs.lstatSync(directory).isSymbolicLink()) throw Error('NEXUS data directory must not be a symbolic link');
  if (fs.existsSync(filename)) {
    try {
      const info = fs.lstatSync(filename);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 262144) throw Error();
      const data = JSON.parse(fs.readFileSync(filename, 'utf8'));
      if (data.schemaVersion !== 1 || !Number.isSafeInteger(data.revision) || data.revision < 0 || !Array.isArray(data.shortcuts) || data.shortcuts.length > 100) throw Error();
      const seen = new Set();
      shortcuts = data.shortcuts.map(item => {
        if (!validId(item.id) || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 200 || /[\u0000-\u001f\u007f]/.test(item.name) || seen.has(item.id.toLowerCase())) throw Error();
        seen.add(item.id.toLowerCase());
        return { id: item.id.toLowerCase(), name: item.name };
      });
      revision = data.revision;
    } catch { throw Error('Cannot load shortcuts.json. Restore a valid copy or move it aside to reset your Shortcuts buttons.'); }
  }
  const snapshot = () => ({ revision, shortcuts: shortcuts.map(item => ({ ...item })) });
  function checkRevision(expected) {
    if (!Number.isSafeInteger(expected) || expected < 0) throw badInput('Load your Shortcuts buttons before saving');
    if (expected !== revision) throw Object.assign(Error('Shortcuts buttons changed on another device. Reload the list and try again.'), { status: 409 });
  }
  function persist(next) {
    const temporary = path.join(directory, `shortcuts-${crypto.randomBytes(8).toString('hex')}.tmp`);
    try {
      if (fs.existsSync(directory) && fs.lstatSync(directory).isSymbolicLink()) throw Error();
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      fs.chmodSync(directory, 0o700);
      if (fs.existsSync(filename) && fs.lstatSync(filename).isSymbolicLink()) throw Error();
      fs.writeFileSync(temporary, JSON.stringify({ schemaVersion: 1, revision: revision + 1, shortcuts: next }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      fs.renameSync(temporary, filename);
    } catch {
      try { fs.unlinkSync(temporary); } catch {}
      throw Error('Could not save Shortcuts buttons. Check that NEXUS can write to its settings folder.');
    }
    shortcuts = next; revision++;
    return snapshot();
  }
  return {
    snapshot, checkRevision,
    get(id) {
      const found = shortcuts.find(item => item.id === id);
      if (!found) throw badInput('Choose a saved Shortcuts button');
      return { ...found };
    },
    add(entry, expected) {
      checkRevision(expected);
      if (!entry || !validId(entry.id) || typeof entry.name !== 'string' || !entry.name.trim() || entry.name.length > 200 || /[\u0000-\u001f\u007f]/.test(entry.name)) throw badInput('Choose a shortcut from your Mac’s list');
      const item = { id: entry.id.toLowerCase(), name: entry.name };
      if (!shortcuts.some(value => value.id === item.id) && shortcuts.length >= 100) throw badInput('You can save up to 100 Shortcuts buttons');
      return persist([...shortcuts.filter(value => value.id !== item.id), item]);
    },
    remove(id, expected) {
      checkRevision(expected);
      this.get(id);
      return persist(shortcuts.filter(item => item.id !== id));
    },
  };
}

function createShortcutController({ execute = executeShortcuts, now = Date.now } = {}) {
  let current = null;
  const snapshot = () => current ? { ...current } : null;
  return {
    async available() {
      try { return parseShortcuts(await execute(['list', '--show-identifiers'])); }
      catch { throw Object.assign(Error('Could not read your shortcuts. Open Shortcuts on your Mac, let it finish loading, then reload the list.'), { status: 503 }); }
    },
    snapshot,
    start(shortcut) {
      if (current?.state === 'running') throw Object.assign(Error('A shortcut is already running. Wait for it to finish before starting another.'), { status: 409 });
      const run = current = { id: crypto.randomUUID(), shortcutId: shortcut.id, name: shortcut.name, state: 'running', startedAt: now(), finishedAt: null };
      // The HTTP request returns immediately; long routines do not block the iPad heartbeat.
      // Output is discarded: a shortcut can produce private text or files.
      Promise.resolve().then(() => execute(['run', shortcut.id], { timeout: 30 * 60 * 1000, maxBuffer: 1024 * 1024 })).then(() => {
        run.state = 'completed';
      }, error => {
        run.state = error.killed || error.signal || error.code === 'ABORT_ERR' ? 'unknown' : 'failed';
        run.message = run.state === 'unknown' ? 'NEXUS stopped waiting for this shortcut. Check Shortcuts on your Mac before running it again.' : 'Shortcuts could not complete this run. Open it on your Mac to check any permission requests, required input, or deleted shortcuts.';
      }).finally(() => { run.finishedAt = now(); });
      return snapshot();
    },
  };
}
module.exports = { validId, parseShortcuts, createShortcutStore, createShortcutController };
