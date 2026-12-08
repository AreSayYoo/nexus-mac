const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createNexus, isPrivateAddress, validateWorkspaceApps } = require('../server');
const { createShortcutController } = require('../shortcuts');
const { createClipboardController } = require('../clipboard');

const system = {
  networkInterfaces: () => ({ en0: [{ family: 'IPv4', internal: false, address: '192.168.1.20' }] }),
  hostname: () => 'nexus-mac', cpus: () => [{ times: { idle: 50, user: 20, sys: 30 } }],
  freemem: () => 25, totalmem: () => 100, uptime: () => 123,
};

test('connection checks and their browser script are available before pairing without running Mac commands', async t => {
  const app = fixture(t);
  const script = await app.request('/connection.js');
  assert.equal(script.status, 200);
  const session = await app.request('/api/session');
  assert.equal(session.status, 200);
  assert.equal(session.json().authenticated, false);
  assert.equal((await app.request('/api/session', { token: app.key() })).json().authenticated, true);
  assert.equal(app.calls.length, 0);
});
function fixture(t, lan = true, extra = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-test-'));
  const calls = [];
  const instance = createNexus({
    lan, dataDirectory: directory, system,
    run: async (command, args) => {
      calls.push([command, args]);
      return command === 'df' ? 'Filesystem blocks Used Available Capacity Mounted\n/dev/test 100 20 80 20% /' : '';
    }, ...extra,
  });
  t.after(() => { instance.dispose(); fs.rmSync(directory, { recursive: true, force: true }); });
  return {
    ...instance, calls, directory,
    key: () => fs.readFileSync(path.join(directory, 'pairing-key'), 'utf8'),
    async request(url, options = {}) {
      const headers = { host: '192.168.1.20:3000', ...options.headers };
      if (options.token) headers.authorization = `Bearer ${options.token}`;
      const method = options.method || (options.body !== undefined ? 'POST' : 'GET');
      if (method === 'POST') {
        headers.origin ??= `http://${headers.host}`;
        headers['content-type'] ??= 'application/json';
      }
      const request = {
        method, url, headers, socket: { remoteAddress: options.address || '192.168.1.30' },
        async *[Symbol.asyncIterator]() { yield options.raw ?? JSON.stringify(options.body); },
      };
      const response = { headers: {}, setHeader(key, value) { this.headers[key.toLowerCase()] = value; },
        writeHead(status, values = {}) { this.status = status; for (const [key,value] of Object.entries(values)) this.setHeader(key,value); },
        end(value) { this.body = String(value); },
      };
      await instance.handler(request, response);
      response.json = () => JSON.parse(response.body);
      return response;
    },
  };
}
const local = { address: '127.0.0.1', headers: { host: 'localhost:3000' } };

test('anonymous iPad can load UI, but cannot read stats, catalog, or trigger commands', async t => {
  const app = fixture(t);
  for (const url of ['/', '/app.js', '/styles.css', '/manifest.webmanifest', '/icon.svg']) {
    const r = await app.request(url);
    assert.equal(r.status, 200, url);
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.equal(r.headers['x-frame-options'], 'DENY');
  }
  assert.deepEqual((await app.request('/api/session')).json(), { authenticated: false, local: false, lan: true, background: false });
  for (const url of ['/api/stats', '/api/catalog']) assert.equal((await app.request(url)).status, 401);
  assert.equal((await app.request('/api/action', { body: { action: 'Dia' } })).status, 401);
  assert.equal(app.calls.length, 0);
});

test('only actual loopback requests using localhost can see pairing details', async t => {
  const app = fixture(t);
  const setup = await app.request('/api/pairing', local);
  assert.equal(setup.status, 200);
  assert.equal(setup.json().key, app.key());
  assert.deepEqual(setup.json().urls, ['http://192.168.1.20:3000', 'http://nexus-mac.local:3000']);
  assert.equal((await app.request('/api/pairing', { token: app.key() })).status, 403);
  assert.equal((await app.request('/api/pairing', { headers: { host: 'localhost:3000', 'x-forwarded-for': '127.0.0.1' } })).status, 403);
  assert.equal((await app.request('/api/pairing', { address: '127.0.0.1' })).status, 403);
});

test('valid pairing authorizes iPad controls and stats; wrong keys do not', async t => {
  const app = fixture(t);
  assert.equal((await app.request('/api/pair', { body: { key: 'wrong' } })).status, 401);
  assert.equal((await app.request('/api/pair', { body: { key: app.key() } })).status, 200);
  assert.equal((await app.request('/api/stats', { token: app.key() })).json().disk, '20%');
  assert.equal((await app.request('/api/session', { token: app.key() })).json().authenticated, true);
  assert.equal((await app.request('/api/action', { token: app.key(), body: { action: 'Dia' } })).status, 200);
  assert.deepEqual(app.calls.at(-1), ['open', ['-a', 'Dia']]);
  assert.equal((await app.request('/api/action', { token: 'wrong', body: { action: 'Dia' } })).status, 401);
});

test('all launcher, workspace, and media actions stay predefined', async t => {
  const app = fixture(t);
  const catalog = (await app.request('/api/catalog', local)).json();
  assert.deepEqual(catalog.apps, ['Jump Desktop', 'Dia', 'Terminal', 'Finder', 'VS Code', 'GitKraken', 'Music', 'ChatGPT', 'Grok Bot']);
  for (const name of catalog.apps) {
    app.calls.length = 0;
    assert.equal((await app.request('/api/action', { ...local, body: { action: name } })).status, 200);
    assert.deepEqual(app.calls, [['open', ['-a', name === 'VS Code' ? 'Visual Studio Code' : name === 'ChatGPT' ? '/Applications/ChatGPT.app' : name === 'Grok Bot' ? '/Applications/Grok Bot.app' : name]]]);
  }
  for (const [action, names] of Object.entries({
    'Work workspace': ['Jump Desktop', 'Dia'],
    'Developer workspace': ['Terminal', 'Visual Studio Code', 'GitKraken', 'Dia'],
  })) {
    app.calls.length = 0;
    assert.equal((await app.request('/api/action', { ...local, body: { action } })).status, 200);
    assert.deepEqual(app.calls, names.map(name => ['open', ['-a', name]]));
  }
  for (const action of catalog.media) {
    assert.equal((await app.request('/api/action', { ...local, body: { action } })).status, 200);
    assert.equal(app.calls.at(-1)[0], 'osascript');
  }
  for (const action of ['Safari', 'Slack', '__proto__', 'open -a Terminal', null]) {
    app.calls.length = 0;
    assert.equal((await app.request('/api/action', { ...local, body: { action } })).status, 400);
    assert.equal(app.calls.length, 0);
  }
});

test('cross-site requests, DNS rebinding hosts, and public source addresses are refused', async t => {
  const app = fixture(t);
  assert.equal((await app.request('/api/action', { token: app.key(), body: { action: 'Dia' }, headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await app.request('/api/action', { ...local, body: { action: 'Dia' }, headers: { host: 'localhost:3000', origin: '' } })).status, 403);
  assert.equal((await app.request('/', { headers: { host: 'evil.example:3000' } })).status, 403);
  assert.equal((await app.request('/', { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal((await app.request('/', { address: '203.0.113.9' })).status, 403);
});

test('JSON validation and size limits reject bad input without launching anything', async t => {
  const app = fixture(t);
  for (const raw of ['{', 'null', '[]', '"Dia"']) {
    assert.equal((await app.request('/api/action', { ...local, method: 'POST', raw })).status, 400);
  }
  assert.equal((await app.request('/api/action', { ...local, method: 'POST', raw: 'x'.repeat(2049) })).status, 413);
  assert.equal(app.calls.length, 0);
});

test('failed pairing attempts are throttled and expire', async t => {
  let time = 1000;
  const app = fixture(t, true, { now: () => time });
  for (let i = 0; i < 8; i++) assert.equal((await app.request('/api/pair', { body: { key: 'wrong' } })).status, 401);
  assert.equal((await app.request('/api/pair', { body: { key: app.key() } })).status, 429);
  time += 900001;
  assert.equal((await app.request('/api/pair', { body: { key: app.key() } })).status, 200);
});

test('only local Mac can rotate key; previous paired devices immediately lose access', async t => {
  const app = fixture(t);
  const previous = app.key();
  assert.equal((await app.request('/api/reset-pairing', { token: previous, body: {} })).status, 403);
  assert.equal((await app.request('/api/reset-pairing', { ...local, body: {} })).status, 200);
  assert.notEqual(app.key(), previous);
  assert.equal((await app.request('/api/stats', { token: previous })).status, 401);
  assert.equal((await app.request('/api/stats', { token: app.key() })).status, 200);
});

test('key persists across restart and is stored with private file permissions', async t => {
  const app = fixture(t);
  const key = app.key();
  const restarted = createNexus({ lan: true, system, dataDirectory: app.directory });
  t.after(restarted.dispose);
  let status;
  await restarted.handler({method:'GET',url:'/api/catalog',headers:{host:'192.168.1.20:3000',authorization:`Bearer ${key}`},socket:{remoteAddress:'192.168.1.30'}},{setHeader(){},writeHead(value){status=value;},end(){}});
  assert.equal(status, 200);
  assert.equal(app.key(), key);
  assert.equal(fs.statSync(path.join(app.directory, 'pairing-key')).mode & 0o777, 0o600);
  assert.equal(fs.statSync(app.directory).mode & 0o777, 0o700);
});

test('default Mac-only mode needs no key and refuses network access', async t => {
  const app = fixture(t, false);
  assert.equal(fs.existsSync(path.join(app.directory, 'pairing-key')), false);
  assert.equal((await app.request('/api/catalog', local)).status, 200);
  assert.equal((await app.request('/api/session', local)).json().authenticated, true);
  assert.equal((await app.request('/api/action', { ...local, body: { action: 'Dia' } })).status, 200);
  assert.equal((await app.request('/')).status, 403);
  assert.equal((await app.request('/api/pair', { ...local, body: { key: 'wrong' } })).status, 403);
});

test('only private IPv4 address ranges are treated as home network addresses', () => {
  for (const ip of ['10.0.0.1', '172.16.0.1', '172.31.255.254', '192.168.1.2', '169.254.1.2', '::ffff:192.168.1.2']) assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ['172.15.0.1', '172.32.0.1', '8.8.8.8', '0.0.0.0', '192.168.1.999', '::1']) assert.equal(isPrivateAddress(ip), false, ip);
});

 test('unavailable uptime does not hide the rest of the system statistics', async t => {
  const app = fixture(t, true, { system: { ...system, uptime() { throw Error('Not available'); } } });
  const response = await app.request('/api/stats', local);
  assert.equal(response.status, 200);
  assert.equal(response.json().uptime, null);
  assert.equal(response.json().ram, 75);
 });


test('workspace app validator accepts known unique app names and rejects invalid values', () => {
  assert.equal(validateWorkspaceApps(['Dia', 'GitKraken']), true);
  for (const value of [null, {}, 'Dia', [], ['Unknown App'], ['Dia', 'Dia'], ['__proto__'], ['Visual Studio Code'], ['Dia', 1], new Array(2)]) {
    assert.equal(validateWorkspaceApps(value), false);
  }
});

test('paired iPad can save a workspace and launch its selected apps in order', async t => {
  const app = fixture(t);
  const initial = (await app.request('/api/workspaces', { token: app.key() })).json();
  assert.equal(initial.revision, 0);
  assert.deepEqual(initial.workspaces['Work workspace'], ['Jump Desktop', 'Dia']);
  const response = await app.request('/api/workspaces', {
    token: app.key(), body: { name: 'Work workspace', apps: ['GitKraken', 'Dia'], revision: initial.revision },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json().revision, 1);
  assert.deepEqual(response.json().workspaces['Work workspace'], ['GitKraken', 'Dia']);
  assert.deepEqual(response.json().workspaces['Developer workspace'], initial.workspaces['Developer workspace']);
  app.calls.length = 0;
  assert.equal((await app.request('/api/action', { token: app.key(), body: { action: 'Work workspace' } })).status, 200);
  assert.deepEqual(app.calls, [['open', ['-a', 'GitKraken']], ['open', ['-a', 'Dia']]]);
  const saved = JSON.parse(fs.readFileSync(path.join(app.directory, 'workspaces.json'), 'utf8'));
  assert.equal(saved.schemaVersion, 1);
  assert.equal(fs.statSync(path.join(app.directory, 'workspaces.json')).mode & 0o777, 0o600);
});

test('unpaired devices and cross-site requests cannot read or edit workspace settings', async t => {
  const app = fixture(t);
  assert.equal((await app.request('/api/workspaces')).status, 401);
  const body = { name: 'Work workspace', apps: ['Music'], revision: 0 };
  assert.equal((await app.request('/api/workspaces', { body })).status, 401);
  assert.equal((await app.request('/api/workspaces', { token: app.key(), body, headers: { origin: 'http://evil.example' } })).status, 403);
  assert.equal(fs.existsSync(path.join(app.directory, 'workspaces.json')), false);
});

test('invalid workspace names, app choices, and revisions never modify settings', async t => {
  const app = fixture(t);
  const defaults = (await app.request('/api/workspaces', local)).json();
  const valid = { name: 'Work workspace', apps: ['Dia'], revision: 0 };
  for (const patch of [
    { name: '__proto__' }, { name: 'Dia' }, { name: null }, { apps: [] }, { apps: ['Dia', 'Dia'] },
    { apps: ['Unknown App'] }, { apps: ['__proto__'] }, { apps: [null] }, { revision: -1 }, { revision: '0' }, { revision: null },
  ]) {
    assert.equal((await app.request('/api/workspaces', { ...local, body: { ...valid, ...patch } })).status, 400);
  }
  assert.deepEqual((await app.request('/api/workspaces', local)).json(), defaults);
  assert.equal(fs.existsSync(path.join(app.directory, 'workspaces.json')), false);
});

test('stale edits from another device are rejected without overwriting the newer settings', async t => {
  const app = fixture(t);
  const first = await app.request('/api/workspaces', { ...local, body: { name: 'Work workspace', apps: ['Finder'], revision: 0 } });
  assert.equal(first.status, 200);
  const stale = await app.request('/api/workspaces', { token: app.key(), body: { name: 'Work workspace', apps: ['Music'], revision: 0 } });
  assert.equal(stale.status, 409);
  assert.deepEqual((await app.request('/api/workspaces', local)).json().workspaces['Work workspace'], ['Finder']);
});

test('saved workspaces survive a server restart, including in Mac-only mode', async t => {
  const app = fixture(t, false);
  assert.equal((await app.request('/api/workspaces', { ...local, body: { name: 'Developer workspace', apps: ['GitKraken', 'Terminal'], revision: 0 } })).status, 200);
  const calls = [];
  const restarted = createNexus({ dataDirectory: app.directory, system, run: async (command, args) => { calls.push([command, args]); } });
  t.after(restarted.dispose);
  let status;
  await restarted.handler({ method: 'POST', url: '/api/action', headers: { host: 'localhost:3000', origin: 'http://localhost:3000', 'content-type': 'application/json' }, socket: { remoteAddress: '127.0.0.1' }, async *[Symbol.asyncIterator]() { yield JSON.stringify({ action: 'Developer workspace' }); } }, { setHeader() {}, writeHead(value) { status = value; }, end() {} });
  assert.equal(status, 200);
  assert.deepEqual(calls, [['open', ['-a', 'GitKraken']], ['open', ['-a', 'Terminal']]]);
});

test('failed disk write leaves the previous workspace active and reports an error', async t => {
  const app = fixture(t);
  // A directory at the file path makes the atomic rename fail, without relying on root/file permissions.
  fs.mkdirSync(path.join(app.directory, 'workspaces.json'));
  const response = await app.request('/api/workspaces', { ...local, body: { name: 'Work workspace', apps: ['Music'], revision: 0 } });
  assert.equal(response.status, 500);
  const current = (await app.request('/api/workspaces', local)).json();
  assert.equal(current.revision, 0);
  assert.deepEqual(current.workspaces['Work workspace'], ['Jump Desktop', 'Dia']);
  assert.equal(fs.readdirSync(app.directory).some(name => name.endsWith('.tmp')), false);
});

test('corrupt or unsafe saved configuration fails clearly instead of launching unexpected apps', t => {
  const app = fixture(t);
  const filename = path.join(app.directory, 'workspaces.json');
  for (const saved of ['{', JSON.stringify({ schemaVersion: 1, revision: 1, workspaces: { 'Work workspace': ['Unknown App'], 'Developer workspace': ['Dia'] } })]) {
    fs.writeFileSync(filename, saved);
    assert.throws(() => createNexus({ dataDirectory: app.directory, system }), /Cannot load .nexus\/workspaces.json/);
  }
});


test('website settings, Dia pins, and site launches require pairing', async t => {
  let calls = 0;
  const app = fixture(t, true, { dia: { pins: async () => { calls++; return { running: true, pins: [], profiles: [] }; }, open: async () => { calls++; } } });
  for (const url of ['/api/sites', '/api/dia/pins']) assert.equal((await app.request(url)).status, 401);
  for (const url of ['/api/sites', '/api/sites/open', '/api/sites/delete']) assert.equal((await app.request(url, { body: { id: 'slack' } })).status, 401);
  assert.equal(calls, 0);
});

test('site shortcuts start with the seven requested labels and accept custom sites', async t => {
  const app = fixture(t);
  const initial = (await app.request('/api/sites', local)).json();
  assert.deepEqual(initial.sites.map(site => site.name), ['Slack', 'Confluence', 'Gmail', 'Jira', 'Zoho Desk', 'GoTo', 'Calendar']);
  const added = await app.request('/api/sites', { ...local, body: { id: '', name: 'My portal', url: 'https://example.com/portal', profile: 'Work', tabId: '', revision: 0 } });
  assert.equal(added.status, 200);
  const saved = added.json();
  assert.equal(saved.sites.length, 8);
  assert.equal(saved.sites.find(site => site.id === saved.savedId).name, 'My portal');
  assert.equal(fs.statSync(path.join(app.directory, 'sites.json')).mode & 0o777, 0o600);
  const edited = await app.request('/api/sites', { ...local, body: { id: saved.savedId, name: 'Support portal', url: 'https://example.com/support', profile: '', tabId: '', revision: 1 } });
  assert.equal(edited.status, 200);
  assert.equal(edited.json().sites.at(-1).name, 'Support portal');
  const removed = await app.request('/api/sites/delete', { ...local, body: { id: saved.savedId, revision: 2 } });
  assert.equal(removed.status, 200);
  assert.equal(removed.json().sites.length, 7);
});

test('site opening uses only saved settings and reports when setup is missing', async t => {
  const opened = [];
  const app = fixture(t, true, { dia: { open: async site => { opened.push(site); return { ok: true, behavior: 'focused', name: site.name }; }, pins: async () => ({ running: true, profiles: ['Work'], pins: [] }) } });
  assert.equal((await app.request('/api/sites/open', { ...local, body: { id: 'slack' } })).status, 409);
  const save = await app.request('/api/sites', { ...local, body: { id: 'slack', name: 'Slack', url: 'https://example.com/slack', profile: 'Work', tabId: 'pin-123', revision: 0 } });
  assert.equal(save.status, 200);
  const result = await app.request('/api/sites/open', { token: app.key(), body: { id: 'slack', url: 'https://other.example/' } });
  assert.equal(result.status, 200);
  assert.equal(result.json().behavior, 'focused');
  assert.equal(opened[0].url, 'https://example.com/slack');
  assert.equal(opened[0].tabId, 'pin-123');
  assert.equal((await app.request('/api/dia/pins', { token: app.key() })).status, 200);
});

test('unsafe URLs, duplicate names, and unknown site IDs cannot be saved', async t => {
  const app = fixture(t);
  const valid = { id: 'slack', name: 'Slack', url: 'https://example.com/', profile: '', tabId: '', revision: 0 };
  for (const patch of [
    { url: 'javascript:alert(1)' }, { url: 'file:///etc/passwd' }, { url: 'data:text/html,hi' }, { url: 'https://user:password@example.com/' },
    { url: 'not a URL' }, { name: '' }, { name: 'GMAIL' }, { name: 'x'.repeat(41) }, { profile: 'Work\nHidden' },
    { id: '__proto__' }, { tabId: null }, { revision: -1 },
  ]) assert.equal((await app.request('/api/sites', { ...local, body: { ...valid, ...patch } })).status, 400, JSON.stringify(patch));
  assert.equal(fs.existsSync(path.join(app.directory, 'sites.json')), false);
  assert.equal((await app.request('/api/sites/open', { ...local, body: { id: '__proto__' } })).status, 400);
});

test('stale site updates and deletes cannot overwrite another device changes', async t => {
  const app = fixture(t);
  const body = { id: 'slack', name: 'Slack', url: 'https://example.com/', profile: '', tabId: '', revision: 0 };
  assert.equal((await app.request('/api/sites', { ...local, body })).status, 200);
  assert.equal((await app.request('/api/sites', { ...local, body })).status, 409);
  assert.equal((await app.request('/api/sites/delete', { ...local, body: { id: 'slack', revision: 0 } })).status, 409);
});


test('background status identifies the managed process only to local Mac clients', async t => {
  const app=fixture(t,true,{background:true});
  assert.equal((await app.request('/api/session',local)).json().background,true);
  const health=await app.request('/api/health',local);
  assert.equal(health.status,200);
  assert.equal(health.json().name,'nexus-mac');
  assert.equal(health.json().pid,process.pid);
  assert.equal(health.json().background,true);
  assert.equal((await app.request('/api/health',{token:app.key()})).status,403);
});
test('Wi-Fi addresses become usable after login even if the network was initially unavailable', async t => {
  let interfaces={};
  const app=fixture(t,true,{system:{...system,networkInterfaces:()=>interfaces}});
  assert.equal((await app.request('/')).status,403);
  interfaces=system.networkInterfaces();
  assert.equal((await app.request('/')).status,200);
  const pairing=(await app.request('/api/pairing',local)).json();
  assert(pairing.urls.includes('http://192.168.1.20:3000'));
});


test('paired users can add installed apps and hide shortcuts without deleting workspace references', async t => {
  const app=fixture(t,true,{appInventory:()=>[{name:'Preview',path:'/Applications/Preview.app'}]});
  assert.equal((await app.request('/api/apps')).status,401);
  assert.equal((await app.request('/api/apps/available')).status,401);
  const added=await app.request('/api/apps',{...local,body:{path:'/Applications/Preview.app',revision:0}});
  assert.equal(added.status,200);
  assert((await app.request('/api/catalog',local)).json().launcherApps.includes('Preview'));
  app.calls.length=0;
  assert.equal((await app.request('/api/action',{...local,body:{action:'Preview'}})).status,200);
  assert.deepEqual(app.calls,[['open',['-a','/Applications/Preview.app']]]);
  assert.equal((await app.request('/api/workspaces',{...local,body:{name:'Work workspace',apps:['Preview'],revision:0}})).status,200);
  assert.equal((await app.request('/api/apps/remove',{...local,body:{name:'Preview',revision:1}})).status,200);
  const catalog=(await app.request('/api/catalog',local)).json();
  assert(!catalog.launcherApps.includes('Preview'));assert(catalog.apps.includes('Preview'));
  app.calls.length=0;
  assert.equal((await app.request('/api/action',{...local,body:{action:'Work workspace'}})).status,200);
  assert.deepEqual(app.calls,[['open',['-a','/Applications/Preview.app']]]);
});
test('app updates cannot add arbitrary paths or overwrite another device changes', async t => {
  const app=fixture(t,true,{appInventory:()=>[{name:'Preview',path:'/Applications/Preview.app'}]});
  for(const candidate of ['/bin/sh','/tmp/Untrusted.app','/Applications/Unknown.app'])assert.equal((await app.request('/api/apps',{...local,body:{path:candidate,revision:0}})).status,400);
  assert.equal((await app.request('/api/apps',{body:{path:'/Applications/Preview.app',revision:0}})).status,401);
  assert.equal((await app.request('/api/apps',{...local,body:{path:'/Applications/Preview.app',revision:0}})).status,200);
  assert.equal((await app.request('/api/apps/remove',{...local,body:{name:'Preview',revision:0}})).status,409);
  assert.equal(app.calls.length,0);
});

test('Shortcuts and clipboard endpoints require pairing and reject cross-site requests before touching the Mac', async t => {
  let calls = 0;
  const app = fixture(t, true, {
    shortcuts: { available: async () => { calls++; return []; }, snapshot: () => { calls++; return null; }, start: () => { calls++; } },
    clipboard: { read: async () => { calls++; return { text: 'PRIVATE' }; }, write: async () => { calls++; return { ok: true }; } },
  });
  for (const url of ['/api/shortcuts', '/api/shortcuts/available', '/api/shortcuts/run']) assert.equal((await app.request(url)).status, 401);
  for (const url of ['/api/shortcuts', '/api/shortcuts/remove', '/api/shortcuts/run', '/api/shortcuts/open', '/api/clipboard/read', '/api/clipboard/write']) {
    assert.equal((await app.request(url, { body: {} })).status, 401);
    assert.equal((await app.request(url, { token: app.key(), headers: { origin: 'http://evil.example' }, body: {} })).status, 403);
  }
  assert.equal(calls, 0);
  assert.equal((await app.request('/api/clipboard/read', local)).status, 404);
  assert.equal((await app.request('/api/session', local)).status, 200);
  assert.equal(calls, 0);
});

test('paired Shortcuts buttons are selected from inventory and long runs leave connection checks responsive', async t => {
  const id = 'aaaaaaaa-1111-2222-3333-444444444444';
  const calls = []; let complete;
  const shortcuts = createShortcutController({ execute: async args => {
    calls.push(args);
    if (args[0] === 'list') return `Focus (${id})\n`;
    return new Promise(resolve => { complete = resolve; });
  } });
  const app = fixture(t, true, { shortcuts });
  assert.equal((await app.request('/api/shortcuts', { ...local, body: { id: '--help', revision: 0 } })).status, 400);
  assert.equal((await app.request('/api/shortcuts/run', { ...local, body: { id } })).status, 400);
  const added = await app.request('/api/shortcuts', { token: app.key(), body: { id, name: 'Untrusted name', revision: 0 } });
  assert.equal(added.status, 200);
  assert.equal(added.json().shortcuts[0].name, 'Focus');
  assert.equal((await app.request('/api/shortcuts', { ...local, body: { id, revision: 0 } })).status, 409);
  const started = await app.request('/api/shortcuts/run', { token: app.key(), body: { id } });
  assert.equal(started.status, 202);
  assert.equal(started.json().run.state, 'running');
  assert.equal((await app.request('/api/session', local)).status, 200);
  assert.equal((await app.request('/api/shortcuts/run', { ...local, body: { id } })).status, 409);
  assert.deepEqual(calls.at(-1), ['run', id]);
  complete('PRIVATE OUTPUT'); await new Promise(resolve => setImmediate(resolve));
  const finished = await app.request('/api/shortcuts/run', { token: app.key() });
  assert.equal(finished.json().run.state, 'completed');
  assert(!finished.body.includes('PRIVATE OUTPUT'));
  assert.equal((await app.request('/api/shortcuts/remove', { ...local, body: { id, revision: 1 } })).status, 200);
  assert.equal((await app.request('/api/shortcuts/run', { ...local, body: { id } })).status, 400);
});

test('clipboard is transferred only on explicit POST, is never persisted, and enforces the byte limit', async t => {
  let clipboard = 'Mac text 👋', reads = 0, writes = 0;
  const controller = createClipboardController(async (operation, text) => {
    if (operation === 'read') { reads++; return { text: clipboard }; }
    writes++; clipboard = text; return { ok: true };
  });
  const app = fixture(t, true, { clipboard: controller });
  await app.request('/api/session', local); await app.request('/api/catalog', local);
  assert.equal(reads, 0); assert.equal(writes, 0);
  const received = await app.request('/api/clipboard/read', { token: app.key(), body: {} });
  assert.equal(received.json().text, clipboard);
  assert.equal(received.headers['cache-control'], 'no-store');
  const text = 'iPad text\nUnicode 🔁\n`quoted`; $(not a command)';
  assert.equal((await app.request('/api/clipboard/write', { token: app.key(), body: { text } })).status, 200);
  assert.equal(clipboard, text);
  assert.equal((await app.request('/api/clipboard/write', { ...local, body: { text: '😀'.repeat(16385) } })).status, 413);
  assert.equal(writes, 1); assert.equal(reads, 1);
  assert.equal(fs.readdirSync(app.directory).some(name => /clipboard/i.test(name)), false);
});
