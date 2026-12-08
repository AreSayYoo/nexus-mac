const path = require('node:path');
const { execFile } = require('node:child_process');
const MAX_TEXT_BYTES = 65536;
function validateText(text) {
  if (typeof text !== 'string' || text.includes('\0')) throw Object.assign(Error('Use plain text without null characters'), { status: 400 });
  if (Buffer.byteLength(text, 'utf8') > MAX_TEXT_BYTES) throw Object.assign(Error('Clipboard text is too large. Send up to 64 KB at a time.'), { status: 413 });
  return text;
}
function nativeClipboard(operation, text) {
  return new Promise((resolve, reject) => {
    const child = execFile('/usr/bin/osascript', ['-l', 'JavaScript', path.join(__dirname, 'scripts', 'clipboard.js'), operation],
      { timeout: 5000, maxBuffer: 512 * 1024 }, (error, output) => {
        if (error) return reject(error);
        try { resolve(JSON.parse(output)); } catch { reject(Error('Invalid clipboard response')); }
      });
    child.stdin.on('error', () => {}); // A failed helper can close stdin before receiving input.
    child.stdin.end(operation === 'write' ? JSON.stringify({ text }) : '');
  });
}
function createClipboardController(execute = nativeClipboard) {
  let busy = false;
  async function call(operation, text) {
    if (busy) throw Object.assign(Error('A clipboard transfer is already in progress. Try again in a moment.'), { status: 409 });
    busy = true;
    try {
      const result = await execute(operation, text);
      if (result?.error) throw Object.assign(Error(result.error), { status: result.tooLarge ? 413 : 503 });
      if (operation === 'read') return { text: validateText(result?.text) };
      if (result?.ok !== true) throw Error('Clipboard write not confirmed');
      return { ok: true };
    } catch (error) {
      if (error.status === 413) throw Object.assign(Error('Clipboard text is too large. Send up to 64 KB at a time.'), { status: 413 });
      throw Object.assign(Error('Could not access the Mac’s text clipboard. Check that your Mac is awake and signed in, then try again.'), { status: 503 });
    } finally { busy = false; }
  }
  return { read: () => call('read'), write: text => call('write', validateText(text)) };
}
module.exports = { MAX_TEXT_BYTES, validateText, createClipboardController };
