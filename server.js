const http = require('node:http');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { createSiteStore, createDiaController } = require('./sites');
const { validId, createShortcutStore, createShortcutController } = require('./shortcuts');
const { createClipboardController } = require('./clipboard');
const { resolveDataDirectory } = require('./scripts/background');
const version = require('./package.json').version;

const { DEFAULT_APPS: apps, createAppStore, discoverApplications } = require('./apps');
const defaultWorkspaces = {
  'Work workspace': ['Jump Desktop', 'Dia'],
  'Developer workspace': ['Terminal', 'VS Code', 'GitKraken', 'Dia'],
};
const media = ['Volume down', 'Play / Pause', 'Volume up'];
const runCommand = (cmd, args) => new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout: 8000 }, (error, output) => error ? reject(error) : resolve(output));
});

function isPrivateAddress(address = '') {
  const value = address.replace(/^::ffff:/, '');
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) return false;
  const parts = value.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return parts[0] === 10 || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
    (parts[0] === 192 && parts[1] === 168) || (parts[0] === 169 && parts[1] === 254);
}

function isLoopback(address) {
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address);
}

function networkAddresses(interfaces) {
  return [...new Set(Object.entries(interfaces)
    .filter(([name]) => !/^(utun|tun|tap|docker|br-|veth|bridge|lo)/i.test(name))
    .flatMap(([, values]) => values || [])
    .filter(item => !item.internal && (item.family === 'IPv4' || item.family === 4) && isPrivateAddress(item.address))
    .map(item => item.address))];
}

function ensurePrivateDirectory(directory) {
  if (fs.existsSync(directory) && fs.lstatSync(directory).isSymbolicLink()) throw Error('NEXUS data directory must not be a symbolic link');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  fs.chmodSync(directory, 0o700);
}

function pairingStore(directory) {
  ensurePrivateDirectory(directory);
  const filename = path.join(directory, 'pairing-key');
  const generate = () => crypto.randomBytes(32).toString('base64url');
  if (!fs.existsSync(filename)) fs.writeFileSync(filename, generate(), { flag: 'wx', mode: 0o600 });
  const info = fs.lstatSync(filename);
  if (!info.isFile() || info.isSymbolicLink()) throw Error('Invalid pairing key file');
  fs.chmodSync(filename, 0o600);
  let key = fs.readFileSync(filename, 'utf8').trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(key)) throw Error('Invalid pairing key; remove .nexus/pairing-key with NEXUS stopped, then restart');
  return {
    get: () => key,
    rotate() {
      const next = generate();
      const temporary = path.join(directory, `pairing-key-${crypto.randomBytes(8).toString('hex')}`);
      fs.writeFileSync(temporary, next, { flag: 'wx', mode: 0o600 });
      fs.renameSync(temporary, filename);
      key = next;
    },
  };
}

function validateWorkspaceApps(appNames, registry = apps) {
  if (!Array.isArray(appNames) || appNames.length === 0 || appNames.length > Object.keys(registry).length) {
    return false;
  }

  const allAppsExist = Array.from(appNames).every(name =>
    typeof name === 'string' && Object.hasOwn(registry, name)
  );

  const noDuplicates =
    new Set(appNames).size === appNames.length;

  return allAppsExist && noDuplicates;
}

function workspaceStore(directory, getRegistry = () => apps) {
  const filename = path.join(directory, 'workspaces.json');
  let workspaces = Object.fromEntries(Object.entries(defaultWorkspaces).map(([name, selected]) => [name, [...selected]]));
  let revision = 0;
  if (fs.existsSync(directory) && fs.lstatSync(directory).isSymbolicLink()) throw Error('NEXUS data directory must not be a symbolic link');
  if (fs.existsSync(filename)) {
    try {
      const info = fs.lstatSync(filename);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 65536) throw Error();
      const saved = JSON.parse(fs.readFileSync(filename, 'utf8'));
      const names = Object.keys(defaultWorkspaces);
      if (saved.schemaVersion !== 1 || !Number.isSafeInteger(saved.revision) || saved.revision < 0 ||
          !saved.workspaces || typeof saved.workspaces !== 'object' || Array.isArray(saved.workspaces) ||
          Object.keys(saved.workspaces).length !== names.length ||
          !names.every(name => Object.hasOwn(saved.workspaces, name) && validateWorkspaceApps(saved.workspaces[name], getRegistry()))) throw Error();
      workspaces = saved.workspaces;
      revision = saved.revision;
    } catch {
      throw Error('Cannot load .nexus/workspaces.json. Restore a valid copy, or move it aside to use the default workspaces.');
    }
  }
  const snapshot = () => ({ revision, workspaces: Object.fromEntries(Object.entries(workspaces).map(([name, selected]) => [name, [...selected]])) });
  return {
    snapshot,
    save(name, selected, expectedRevision) {
      if (expectedRevision !== revision) {
        throw Object.assign(Error('Workspace settings changed on another device. Reload the editor and try again.'), { status: 409 });
      }
      const next = snapshot().workspaces;
      next[name] = [...selected];
      const temporary = path.join(directory, `workspaces-${crypto.randomBytes(8).toString('hex')}.tmp`);
      try {
        ensurePrivateDirectory(directory);
        if (fs.existsSync(filename) && fs.lstatSync(filename).isSymbolicLink()) throw Error();
        fs.writeFileSync(temporary, JSON.stringify({ schemaVersion: 1, revision: revision + 1, workspaces: next }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
        fs.renameSync(temporary, filename);
      } catch {
        try { fs.unlinkSync(temporary); } catch {}
        throw Error('Could not save workspace settings. Check that NEXUS can write to its .nexus folder.');
      }
      // Publish the new in-memory settings only after the file was saved successfully.
      workspaces = next;
      revision++;
      return snapshot();
    },
  };
}

function createNexus(options = {}) {
  const lan = options.lan === true;
  const port = options.port ?? 3000;
  const system = options.system || os;
  const run = options.run || runCommand;
  const hostname = system.hostname().toLowerCase();
  const localName = /^[a-z0-9][a-z0-9.-]*$/.test(hostname) ? (hostname.endsWith('.local') ? hostname : `${hostname}.local`) : null;
  const localHosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
  const allowedHosts = new Set(localHosts);
  const urls = [];
  function refreshNetwork() {
    if (!lan) return;
    const addresses = networkAddresses(system.networkInterfaces());
    allowedHosts.clear();
    for (const host of localHosts) allowedHosts.add(host);
    for (const address of addresses) allowedHosts.add(`${address}:${port}`);
    if (localName) allowedHosts.add(`${localName}:${port}`);
    urls.splice(0, urls.length, ...[...addresses, ...(localName ? [localName] : [])].map(host => `http://${host}:${port}`));
  }
  refreshNetwork();
  const dataDirectory = options.dataDirectory || path.join(__dirname, '.nexus');
  const appSettings = createAppStore(dataDirectory, { inventory: options.appInventory || discoverApplications });
  const workspaceSettings = workspaceStore(dataDirectory, () => appSettings.registry());
  const siteSettings = createSiteStore(dataDirectory);
  const dia = options.dia || createDiaController(run);
  const shortcutSettings = createShortcutStore(dataDirectory);
  const shortcuts = options.shortcuts || createShortcutController();
  const clipboard = options.clipboard || createClipboardController();
  const store = lan ? pairingStore(dataDirectory) : null;
  const hash = value => crypto.createHash('sha256').update(value).digest();
  const matchesKey = value => typeof value === 'string' && value.length <= 128 &&
    crypto.timingSafeEqual(hash(value), hash(store.get()));
  const failures = new Map();
  let globalFailures = { count: 0, until: 0 };
  const now = options.now || Date.now;
  let previous = system.cpus().map(cpu => cpu.times);
  let cpu = 0;
  const timer = setInterval(() => {
    const next = system.cpus().map(item => item.times);
    let total = 0, idle = 0;
    next.forEach((item, index) => {
      if (!previous[index]) return;
      for (const key in item) total += item[key] - previous[index][key];
      idle += item.idle - previous[index].idle;
    });
    cpu = total ? Math.round(100 * (1 - idle / total)) : 0;
    previous = next;
  }, 1000);
  timer.unref();

  const staticFiles = {
    '/': ['index.html', 'text/html; charset=utf-8'],
    '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
    '/connection.js': ['connection.js', 'text/javascript; charset=utf-8'],
    '/tools.js': ['tools.js', 'text/javascript; charset=utf-8'],
    '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
    '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
    '/icon.svg': ['icon.svg', 'image/svg+xml'],
  };

  async function readBody(req, limit = 2048) {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > limit) throw Object.assign(Error('Request is too large'), { status: 413 });
      chunks.push(buffer);
    }
    try {
      const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error();
      return value;
    } catch { throw Object.assign(Error('Invalid JSON request'), { status: 400 }); }
  }

  async function handler(req, res) {
    const send = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    };
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      refreshNetwork();
      const address = req.socket.remoteAddress;
      const host = (req.headers.host || '').toLowerCase();
      const local = isLoopback(address) && localHosts.has(host);
      if (!allowedHosts.has(host) || (!isLoopback(address) && (!lan || !isPrivateAddress(address)))) {
        return send(403, { error: 'Access is limited to this Mac and its home network' });
      }
      if (req.headers['sec-fetch-site'] === 'cross-site') return send(403, { error: 'Cross-site requests are not allowed' });
      if (req.method === 'POST') {
        if (req.headers.origin !== `http://${host}` || req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
          return send(403, { error: 'Invalid request origin or content type' });
        }
      }
      const token = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : '';
      const authenticated = local || (lan && matchesKey(token));
      if (req.method === 'GET' && Object.hasOwn(staticFiles, req.url)) {
        const [filename, type] = staticFiles[req.url];
        res.writeHead(200, { 'Content-Type': type });
        return res.end(fs.readFileSync(path.join(__dirname, 'public', filename)));
      }
      if (req.method === 'GET' && req.url === '/api/session') {
        return send(200, { authenticated, local, lan, background: options.background === true });
      }
      if (req.method === 'GET' && req.url === '/api/pairing') {
        if (!local || !lan) return send(403, { error: 'Open NEXUS at localhost on your Mac to see pairing details' });
        return send(200, { key: store.get(), urls });
      }
      if (req.method === 'POST' && req.url === '/api/pair') {
        if (!lan) return send(403, { error: 'Start NEXUS in home Wi-Fi mode first' });
        const time = now();
        for (const [ip, value] of failures) if (value.until <= time) failures.delete(ip);
        if (globalFailures.until <= time) globalFailures = { count: 0, until: time + 900000 };
        const failure = failures.get(address) || { count: 0, until: time + 900000 };
        if (failure.count >= 8 || globalFailures.count >= 100 || failures.size >= 1024) {
          res.setHeader('Retry-After', '900');
          return send(429, { error: 'Too many pairing attempts. Try again in 15 minutes.' });
        }
        const { key } = await readBody(req);
        if (!matchesKey(key)) {
          failure.count++;
          globalFailures.count++;
          failures.set(address, failure);
          return send(401, { error: 'That pairing key did not match. Copy it from NEXUS on your Mac.' });
        }
        failures.delete(address);
        return send(200, { ok: true });
      }
      if (!authenticated) return send(401, { error: 'Pair this device with your Mac first' });
      if (req.method === 'GET' && req.url === '/api/health') {
        if (!local) return send(403, { error: 'Service status is available on this Mac only' });
        return send(200, { name: 'nexus-mac', version, pid: process.pid, background: options.background === true, mode: lan ? 'lan' : 'local' });
      }
      if (req.method === 'POST' && req.url === '/api/reset-pairing') {
        if (!local || !lan) return send(403, { error: 'Pairing can only be reset on your Mac at localhost' });
        await readBody(req);
        store.rotate();
        failures.clear();
        globalFailures = { count: 0, until: 0 };
        return send(200, { ok: true });
      }
      if (req.method === 'GET' && req.url === '/api/catalog') {
        return send(200, { apps: Object.keys(appSettings.registry()), launcherApps: appSettings.visibleNames(), profiles: Object.keys(defaultWorkspaces), media });
      }
      if (req.method === 'GET' && req.url === '/api/apps') return send(200, appSettings.snapshot());
      if (req.method === 'GET' && req.url === '/api/shortcuts') return send(200, shortcutSettings.snapshot());
      if (req.method === 'POST' && req.url === '/api/shortcuts/open') {
        await readBody(req);
        try { await run('/usr/bin/open', ['-a', 'Shortcuts']); }
        catch { return send(503, { error: 'Could not open Shortcuts. Open it from Applications on your Mac.' }); }
        return send(200, { ok: true });
      }
      if (req.method === 'GET' && req.url === '/api/shortcuts/available') return send(200, { shortcuts: await shortcuts.available() });
      if (req.method === 'GET' && req.url === '/api/shortcuts/run') return send(200, { run: shortcuts.snapshot() });
      if (req.method === 'POST' && req.url === '/api/shortcuts') {
        const { id, revision } = await readBody(req);
        if (!validId(id)) return send(400, { error: 'Choose a shortcut from your Mac’s list' });
        shortcutSettings.checkRevision(revision);
        const entry = (await shortcuts.available()).find(item => item.id === id.toLowerCase());
        if (!entry) return send(400, { error: 'This shortcut is no longer in your Mac’s list. Reload the list and try again.' });
        return send(200, shortcutSettings.add(entry, revision));
      }
      if (req.method === 'POST' && req.url === '/api/shortcuts/remove') {
        const { id, revision } = await readBody(req);
        return send(200, shortcutSettings.remove(id, revision));
      }
      if (req.method === 'POST' && req.url === '/api/shortcuts/run') {
        const { id } = await readBody(req);
        return send(202, { run: shortcuts.start(shortcutSettings.get(id)) });
      }
      // Both clipboard directions require an intentional, same-origin button press.
      if (req.method === 'POST' && req.url === '/api/clipboard/read') {
        await readBody(req);
        return send(200, await clipboard.read());
      }
      if (req.method === 'POST' && req.url === '/api/clipboard/write') {
        const { text } = await readBody(req, 512 * 1024);
        return send(200, await clipboard.write(text));
      }
      if (req.method === 'GET' && req.url === '/api/apps/available') return send(200, { applications: appSettings.available() });
      if (req.method === 'POST' && req.url === '/api/apps') {
        const { path: selectedPath, revision } = await readBody(req, 8192);
        return send(200, appSettings.add(selectedPath, revision));
      }
      if (req.method === 'POST' && req.url === '/api/apps/remove') {
        const { name, revision } = await readBody(req);
        return send(200, appSettings.remove(name, revision));
      }
      if (req.method === 'GET' && req.url === '/api/sites') return send(200, siteSettings.snapshot());
      if (req.method === 'POST' && req.url === '/api/sites') {
        const { id, name, url, profile, tabId, revision } = await readBody(req, 4096);
        return send(200, siteSettings.save(id, { name, url, profile, tabId }, revision));
      }
      if (req.method === 'POST' && req.url === '/api/sites/delete') {
        const { id, revision } = await readBody(req);
        return send(200, siteSettings.remove(id, revision));
      }
      if (req.method === 'GET' && req.url === '/api/dia/pins') return send(200, await dia.pins());
      if (req.method === 'POST' && req.url === '/api/sites/open') {
        const { id } = await readBody(req);
        return send(200, await dia.open(siteSettings.get(id)));
      }
      if (req.method === 'GET' && req.url === '/api/workspaces') {
        return send(200, workspaceSettings.snapshot());
      }
      if (req.method === 'POST' && req.url === '/api/workspaces') {
        const { name, apps: appNames, revision } = await readBody(req);
        if (typeof name !== 'string' || !Object.hasOwn(defaultWorkspaces, name)) {
          return send(400, { error: 'Choose an existing workspace' });
        }
        if (!validateWorkspaceApps(appNames, appSettings.registry())) {
          return send(400, { error: 'Choose at least one known app, with no duplicates' });
        }
        if (!Number.isSafeInteger(revision) || revision < 0) {
          return send(400, { error: 'Load the workspace before saving it' });
        }
        return send(200, workspaceSettings.save(name, appNames, revision));
      }
      if (req.method === 'GET' && req.url === '/api/stats') {
        let disk = null;
        try { disk = (await run('df', ['-k', '/'])).trim().split('\n').pop().trim().split(/\s+/)[4]; } catch {}
        let uptime = null;
        try { uptime = system.uptime(); } catch {}
        return send(200, { cpu, ram: Math.round(100 * (1 - system.freemem() / system.totalmem())), disk, uptime, host: system.hostname() });
      }
      if (req.method === 'POST' && req.url === '/api/action') {
        const { action } = await readBody(req);
        if (typeof action !== 'string') return send(400, { error: 'Choose an action' });
        const registry = appSettings.registry();
        if (Object.hasOwn(registry, action)) await run('open', ['-a', registry[action]]);
        else if (Object.hasOwn(defaultWorkspaces, action)) {
          const selectedApps = workspaceSettings.snapshot().workspaces[action];
          for (const app of selectedApps) await run('open', ['-a', registry[app]]);
        } else if (action === 'Play / Pause') await run('osascript', ['-e', 'tell application "Music" to playpause']);
        else if (action === 'Volume up' || action === 'Volume down') {
          await run('osascript', ['-e', `set volume output volume (output volume of (get volume settings) ${action === 'Volume up' ? '+' : '-'} 10)`]);
        } else return send(400, { error: 'Unknown action' });
        return send(200, { ok: true });
      }
      return send(404, { error: 'Not found' });
    } catch (error) {
      return send(error.status || 500, { error: error.message });
    }
  }
  const server = http.createServer(handler);
  server.headersTimeout = 10000;
  server.requestTimeout = 15000;
  server.on('close', () => clearInterval(timer));
  return { server, handler, urls, dispose: () => clearInterval(timer) };
}

if (require.main === module) {
  const lan = process.argv.includes('--lan');
  try {
    const { server, urls } = createNexus({ lan, dataDirectory: resolveDataDirectory(__dirname), background: process.env.NEXUS_BACKGROUND === '1' });
    const stop = () => {
      server.close(() => process.exit(0));
      server.closeIdleConnections?.();
      setTimeout(() => process.exit(0), 4000).unref();
    };
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
    server.on('error', error => {
      console.error(error.code === 'EADDRINUSE' ? 'NEXUS is already using port 3000. Stop the other copy first (Ctrl+C).' : error.message);
      process.exitCode = 1;
    });
    server.listen(3000, lan ? '0.0.0.0' : '127.0.0.1', () => {
      console.log(`NEXUS ${lan ? '· Home Wi-Fi mode' : '· This Mac only'}\nMac: http://localhost:3000`);
      if (lan) {
        console.log('On your Mac, open the address above and expand “Connect your iPad” for a pairing link.');
        for (const url of urls) console.log(`iPad: ${url}`);
        if (!urls.length) console.log('No home network address found. Connect to your home Wi-Fi and restart NEXUS.');
        console.log('Use only on trusted home Wi-Fi. This mode uses HTTP, not an encrypted connection. Do not forward port 3000.');
      }
    });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { createNexus, isPrivateAddress, validateWorkspaceApps };
