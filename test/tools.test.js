const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture(api) {
  const elements = new Map();
  function element() {
    return { value: '', textContent: '', hidden: false, disabled: false, children: [],
      querySelectorAll() { return []; }, replaceChildren() { this.children = []; },
      append(...children) { this.children.push(...children); }, setAttribute() {}, focus() {}, select() {}, setSelectionRange() {},
    };
  }
  const $ = id => { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); };
  const context = { document: { hidden: false, getElementById: $, createElement: element }, setTimeout, clearTimeout };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve('../public/tools.js'), 'utf8'), context);
  let online = true, copied = '';
  const ui = context.createMacTools({ api, ready: () => online, copyText: async text => { copied = text; } });
  return { ui, $, offline: () => { online = false; ui.disconnected(); }, copied: () => copied };
}

test('opening or reconnecting the tools never reads or sends clipboard contents', async () => {
  const calls = [];
  const f = fixture(async url => { calls.push(url); return url === '/api/shortcuts' ? { revision: 0, shortcuts: [] } : { run: null }; });
  assert.equal(calls.length, 0);
  await f.ui.connected();
  assert.deepEqual(calls, ['/api/shortcuts', '/api/shortcuts/run']);
  assert.equal(f.$('clipboard-text').value, '');
});

test('clipboard text is transferred only by explicit actions and clear leaves the Mac alone', async () => {
  const calls = [];
  const f = fixture(async (url, body) => { calls.push([url, body]); return url.endsWith('/read') ? { text: 'Mac sample 👋' } : { ok: true }; });
  await f.$('clipboard-get').onclick();
  assert.equal(f.$('clipboard-text').value, 'Mac sample 👋');
  await f.$('clipboard-copy').onclick();
  assert.equal(f.copied(), 'Mac sample 👋');
  f.$('clipboard-clear').onclick();
  assert.equal(f.$('clipboard-text').value, '');
  assert.equal(calls.length, 1);
  f.$('clipboard-text').value = 'iPad sample\nnext line';
  await f.$('clipboard-send').onclick();
  assert.equal(calls[1][0], '/api/clipboard/write');
  assert.equal(calls[1][1].text, 'iPad sample\nnext line');
});

test('forgetting a device clears received text and rejects a late clipboard response', async () => {
  let complete;
  const f = fixture(() => new Promise(resolve => { complete = resolve; }));
  const pending = f.$('clipboard-get').onclick();
  f.offline(); f.ui.reset();
  complete({ text: 'Late private text' }); await pending;
  assert.equal(f.$('clipboard-text').value, '');
  assert.equal(f.$('clipboard-status').textContent, '');
  assert.equal(f.$('clipboard-send').disabled, true);
  assert.equal(f.$('clipboard-copy').disabled, true);
});
