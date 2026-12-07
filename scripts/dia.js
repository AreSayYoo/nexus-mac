// Native AppleScript avoids Dia's unreliable JavaScript tab-focus command.
function focusPinWithAppleScript(tabId, profileName) {
  ObjC.import('Foundation');
  const processArgs = ObjC.deepUnwrap($.NSProcessInfo.processInfo.arguments);
  const scriptPath = processArgs.find(function(value) { return /\/dia\.js$/.test(String(value)); });
  if (!scriptPath) throw Error('Cannot locate Dia focus helper');
  const task = $.NSTask.alloc.init;
  task.launchPath = '/usr/bin/osascript';
  task.arguments = $([String(scriptPath).replace(/dia\.js$/, 'focus.applescript'), tabId, profileName || '']);
  const output = $.NSPipe.pipe;
  task.standardOutput = output;
  task.standardError = $.NSPipe.pipe;
  task.launch;
  const data = output.fileHandleForReading.readDataToEndOfFile;
  task.waitUntilExit;
  if (task.terminationStatus !== 0) throw Error('Dia native focus failed');
  return ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding)).trim();
}

// Runs under macOS JavaScript for Automation, not Node. All caller data arrives as arguments.
function run(argv) {
  const dia = Application('/Applications/Dia.app');
  const operation = argv[0];
  const requested = JSON.parse(argv[1] || '{}');
  if (operation !== 'pins' && operation !== 'open') throw Error('Unknown Dia operation');
  if (!dia.running()) {
    if (operation === 'pins') return JSON.stringify({ running: false, pins: [], profiles: [] });
    if (requested.profile) return JSON.stringify({ error: 'Open Dia and your saved profile on the Mac first, then try again.' });
    return JSON.stringify({ action: 'open-url' });
  }
  if (operation === 'open' && requested.tabId) {
    const result = focusPinWithAppleScript(requested.tabId, requested.profile);
    if (result === 'focused') return JSON.stringify({ action: 'focused' });
    if (result !== 'not_found') return JSON.stringify({ error: 'Dia has not confirmed the tab switch. Wait a moment and try again.' });
  }
  const windows = dia.windows();
  const sources = [];
  const profileNames = [];
  let activeName = '';
  if (windows.length) {
    try { activeName = windows[0].activeProfile.name(); } catch (_) {}
  }
  for (let wi = 0; wi < windows.length; wi++) {
    const profiles = windows[wi].profiles();
    for (let pi = 0; pi < profiles.length; pi++) {
      const profile = profiles[pi];
      const name = String(profile.name());
      if (profileNames.indexOf(name) < 0) profileNames.push(name);
      const tabs = profile.tabs();
      for (let ti = 0; ti < tabs.length; ti++) {
        // Dia exposes mixed-case properties through lower-case keys in properties().
        const properties = tabs[ti].properties();
        sources.push({ window: windows[wi], profile: profile, profileName: name, tab: tabs[ti],
          id: String(properties.id), url: String(properties.url || ''), title: String(properties.title || ''), pinned: !!properties.ispinned });
      }
      // Keep the profile even when it has no tabs, so we can create a tab there.
      sources.push({ window: windows[wi], profile: profile, profileName: name, tab: null });
    }
  }
  if (operation === 'pins') {
    const pins = [], seen = {};
    for (let i = 0; i < sources.length && pins.length < 200; i++) {
      const item = sources[i];
      if (!item.tab || !item.pinned || seen[item.id]) continue;
      seen[item.id] = true;
      pins.push({ title: item.title, url: item.url, profile: item.profileName, tabId: item.id });
    }
    return JSON.stringify({ running: true, pins: pins, profiles: profileNames });
  }
  if (operation !== 'open') throw Error('Unknown Dia operation');
  if (!requested.profile && windows.length && !activeName) return JSON.stringify({ error: 'Choose a Dia profile for this shortcut, then try again.' });
  const targetName = requested.profile || activeName;
  const candidates = sources.filter(function(item) { return !targetName || item.profileName === targetName; });
  const comparableURL = function(value) {
    // YouTube redirects its bare hostname to www. Keep paths, queries and
    // fragments intact, and do not conflate www aliases for unrelated sites.
    return String(value)
      .replace(/^https?:\/\/(?:www\.)?youtube\.com(?=[/?#]|$)/i, 'https://www.youtube.com')
      .replace(/^(https?:\/\/[^/?#]+)\/$/, '$1');
  };
  let selected = null;
  if (requested.tabId) selected = candidates.find(function(item) { return item.tab && item.pinned && item.id === requested.tabId; });
  if (!selected) {
    const matches = candidates.filter(function(item) { return item.tab && comparableURL(item.url) === comparableURL(requested.url); });
    selected = matches.find(function(item) { return item.pinned; }) || matches[0];
  }
  if (selected) {
    const result = focusPinWithAppleScript(selected.id, selected.profileName);
    return JSON.stringify(result === 'focused' ? { action: 'focused' } : { error: 'Dia has not confirmed the tab switch. Try loading your pins again.' });
  }
  const destination = candidates.find(function(item) { return item.profileName === targetName; });
  if (requested.profile && !destination) return JSON.stringify({ error: 'The saved Dia profile is not available. Open it on your Mac or update this shortcut.' });
  if (destination) {
    dia.activate();
    destination.profile.focus();
    destination.profile.tabs.push(dia.Tab({ url: requested.url }));
    const tabs = destination.profile.tabs();
    const createdId = String(tabs[tabs.length - 1].properties().id);
    const result = focusPinWithAppleScript(createdId, destination.profileName);
    return JSON.stringify(result === 'focused' ? { action: 'opened' } : { error: 'The tab opened, but Dia has not confirmed its selection.' });
  }
  return JSON.stringify({ action: 'open-url' });
}
