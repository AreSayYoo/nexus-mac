const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createNexus, isPrivateAddress } = require('../server');

const system = {
  networkInterfaces: () => ({ en0: [{ family: 'IPv4', internal: false, address: '192.168.1.20' }] }),
  hostname: () => 'nexus-mac', cpus: () => [{ times: { idle: 50, user: 20, sys: 30 } }],
  freemem: () => 25, totalmem: () => 100, uptime: () => 123,
};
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
  assert.deepEqual((await app.request('/api/session')).json(), { authenticated: false, local: false, lan: true });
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
  assert.deepEqual(catalog.apps, ['Jump Desktop', 'Dia', 'Terminal', 'Finder', 'VS Code', 'GitKraken', 'Music']);
  for (const name of catalog.apps) {
    app.calls.length = 0;
    assert.equal((await app.request('/api/action', { ...local, body: { action: name } })).status, 200);
    assert.deepEqual(app.calls, [['open', ['-a', name === 'VS Code' ? 'Visual Studio Code' : name]]]);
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
