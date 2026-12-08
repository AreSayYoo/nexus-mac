// Runs under macOS JavaScript for Automation. Text arrives on stdin, never in a command.
ObjC.import('AppKit');
ObjC.import('Foundation');
function run(argv) {
  const clipboard = $.NSPasteboard.generalPasteboard;
  if (clipboard.isNil()) throw Error('The Mac clipboard is unavailable');
  if (argv[0] === 'read') {
    const text = clipboard.stringForType($.NSPasteboardTypeString);
    if (!text || text.isNil()) return JSON.stringify({ text: '' });
    if (text.dataUsingEncoding($.NSUTF8StringEncoding).length > 65536) return JSON.stringify({ error: 'Clipboard text is too large', tooLarge: true });
    return JSON.stringify({ text: ObjC.unwrap(text) });
  }
  if (argv[0] !== 'write') throw Error('Unknown clipboard operation');
  const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  const input = JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding)));
  if (typeof input.text !== 'string' || input.text.indexOf('\0') >= 0 || $(input.text).dataUsingEncoding($.NSUTF8StringEncoding).length > 65536) throw Error('Invalid clipboard input');
  clipboard.clearContents;
  if (!clipboard.setStringForType($(input.text), $.NSPasteboardTypeString)) throw Error('Clipboard write failed');
  return JSON.stringify({ ok: true });
}
