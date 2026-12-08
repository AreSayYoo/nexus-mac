const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { validateText, createClipboardController } = require('../clipboard');

test('clipboard preserves multiline Unicode and rejects invalid or oversized text before writing', async () => {
  let text = '', calls = 0;
  const controller = createClipboardController(async (operation, input) => { calls++; if (operation === 'write') { text = input; return { ok: true }; } return { text }; });
  const value = 'Hello iPad 👋\nQuotes " and \'\n$(echo secret) `command`\\path';
  assert.deepEqual(await controller.write(value), { ok: true });
  assert.deepEqual(await controller.read(), { text: value });
  for (const invalid of [null, 1, {}, 'null\0byte']) assert.throws(() => controller.write(invalid), /plain text/);
  assert.throws(() => controller.write('😀'.repeat(16385)), /too large/);
  assert.equal(calls, 2);
  assert.equal(validateText('x'.repeat(65536)).length, 65536);
});

test('native errors and oversized reads do not expose clipboard content', async () => {
  const error = createClipboardController(async () => { throw Error('PRIVATE CLIPBOARD'); });
  await assert.rejects(error.read(), result => result.status === 503 && !result.message.includes('PRIVATE'));
  const tooBig = createClipboardController(async () => ({ text: 'x'.repeat(65537) }));
  await assert.rejects(tooBig.read(), result => result.status === 413);
});

test('overlapping clipboard transfers are rejected instead of racing', async () => {
  let complete;
  const controller = createClipboardController(() => new Promise(resolve => { complete = resolve; }));
  const first = controller.read();
  await assert.rejects(controller.write('next'), result => result.status === 409);
  complete({ text: 'first' });
  assert.deepEqual(await first, { text: 'first' });
});

test('native helper uses the plain-text pasteboard type and receives writes through stdin', () => {
  const script = fs.readFileSync(require.resolve('../scripts/clipboard.js'), 'utf8');
  let text = 'Native text 👋', cleared = false, input = '';
  const string = value => ({ length: Buffer.byteLength(value), dataUsingEncoding: () => ({ length: Buffer.byteLength(value) }), isNil: () => false, value });
  const pasteboard = { isNil: () => false, stringForType: () => text === null ? null : string(text), get clearContents() { cleared = true; text = ''; }, setStringForType(value, type) { assert.equal(type, 'public.utf8-plain-text'); text = value.value; return true; } };
  const $ = value => string(value);
  Object.assign($, { NSPasteboard: { generalPasteboard: pasteboard }, NSPasteboardTypeString: 'public.utf8-plain-text', NSUTF8StringEncoding: 4,
    NSFileHandle: { fileHandleWithStandardInput: { get readDataToEndOfFile() { return input; } } },
    NSString: { alloc: { initWithDataEncoding: value => string(value) } },
  });
  const context = { $, ObjC: { import() {}, unwrap: value => value.value } };
  vm.createContext(context); vm.runInContext(script, context);
  assert.deepEqual(JSON.parse(context.run(['read'])), { text });
  input = JSON.stringify({ text: '{\\rtf1 still plain text}' });
  assert.deepEqual(JSON.parse(context.run(['write'])), { ok: true });
  assert.equal(text, '{\\rtf1 still plain text}'); assert.equal(cleared, true);
  text = null;
  assert.deepEqual(JSON.parse(context.run(['read'])), { text: '' });
});
