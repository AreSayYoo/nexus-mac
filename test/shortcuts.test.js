const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseShortcuts, createShortcutStore, createShortcutController } = require('../shortcuts');
const first = 'aaaaaaaa-1111-2222-3333-444444444444';
const second = 'bbbbbbbb-1111-2222-3333-444444444444';
function directory(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-shortcuts-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true })); return root;
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('Mac list parsing preserves names, distinguishes duplicate names by ID, and rejects malformed identifiers', () => {
  const name = 'Focus (Work) & "break"';
  assert.deepEqual(parseShortcuts(`${name} (${first})\n${name} (${second.toUpperCase()})\n`), [{ id: first, name }, { id: second, name }]);
  assert.deepEqual(parseShortcuts(''), []);
  assert.throws(() => parseShortcuts('Focus; rm -rf /'), /unsupported list/);
  assert.throws(() => parseShortcuts(`Bad (${first.replace('a','-')})`), /unsupported list/);
});

test('saved Shortcuts buttons persist privately, avoid duplicates, reject stale saves, and remove only buttons', t => {
  const root = directory(t), store = createShortcutStore(root);
  assert.equal(store.add({ id: first, name: 'Focus' }, 0).shortcuts.length, 1);
  assert.equal(store.add({ id: first, name: 'Renamed' }, 1).shortcuts.length, 1);
  assert.throws(() => store.add({ id: second, name: 'Break' }, 1), /changed on another device/);
  assert.throws(() => store.add({ id: '--help', name: 'Unsafe' }, 2), /Choose a shortcut/);
  assert.equal(createShortcutStore(root).get(first).name, 'Renamed');
  assert.equal(fs.statSync(path.join(root, 'shortcuts.json')).mode & 0o777, 0o600);
  assert.equal(store.remove(first, 2).shortcuts.length, 0);
  assert.throws(() => store.get(first), /saved Shortcuts button/);
});

test('corrupt or unsafe configuration and failed writes never replace the saved button list', t => {
  const root = directory(t), store = createShortcutStore(root);
  store.add({ id: first, name: 'Focus' }, 0);
  const filename = path.join(root, 'shortcuts.json');
  fs.unlinkSync(filename); fs.mkdirSync(filename);
  assert.throws(() => store.add({ id: second, name: 'Break' }, 1), /Could not save/);
  assert.deepEqual(store.snapshot().shortcuts, [{ id: first, name: 'Focus' }]);
  fs.rmdirSync(filename); fs.writeFileSync(filename, '{');
  assert.throws(() => createShortcutStore(root), /Cannot load/);
});

test('shortcut runs return immediately, reject concurrent starts, and execute the saved UUID without a shell', async () => {
  const calls = []; let complete;
  const controller = createShortcutController({ execute: (args, options) => { calls.push([args, options]); return new Promise(resolve => { complete = resolve; }); } });
  const run = controller.start({ id: first, name: 'Focus' });
  assert.equal(run.state, 'running');
  assert.throws(() => controller.start({ id: second, name: 'Break' }), /already running/);
  await settle();
  assert.deepEqual(calls[0][0], ['run', first]);
  complete('private output that must not be returned'); await settle();
  assert.equal(controller.snapshot().state, 'completed');
  assert(!JSON.stringify(controller.snapshot()).includes('private output'));
  assert.equal(typeof controller.snapshot().finishedAt, 'number');
});

test('run failures and timeouts explain the state without exposing native command output', async () => {
  for (const timeout of [false, true]) {
    const controller = createShortcutController({ execute: async () => { throw Object.assign(Error('SECRET command arguments'), { killed: timeout }); } });
    controller.start({ id: first, name: 'Focus' }); await settle();
    assert.equal(controller.snapshot().state, timeout ? 'unknown' : 'failed');
    assert(!JSON.stringify(controller.snapshot()).includes('SECRET'));
  }
  const controller = createShortcutController({ execute: async () => { throw Error('SECRET'); } });
  await assert.rejects(controller.available(), error => error.status === 503 && !error.message.includes('SECRET'));
});
