const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const siteNames = {
  slack: 'Slack', confluence: 'Confluence', gmail: 'Gmail', jira: 'Jira',
  'zoho-desk': 'Zoho Desk', goto: 'GoTo', calendar: 'Calendar',
};
const MAX_SITES = 50;
const badInput = message => Object.assign(Error(message), { status: 400 });
function normalizeSite(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw badInput('Choose a website shortcut');
  for (const [name, max] of [['url', 2048], ['profile', 100], ['tabId', 256]]) {
    if (typeof value[name] !== 'string' || value[name].length > max || /[\u0000-\u001f\u007f]/.test(value[name])) throw badInput(`Invalid ${name}`);
  }
  const profile = value.profile.trim();
  const tabId = value.tabId.trim();
  if (!value.url.trim()) return { url: '', profile: '', tabId: '' };
  let url;
  try { url = new URL(value.url.trim()); } catch { throw badInput('Enter a full website address starting with https:// or http://'); }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password || url.href.length > 2048) {
    throw badInput('Use an http:// or https:// website address without embedded login credentials');
  }
  return { url: url.href, profile, tabId };
}

function normalizeSiteName(name) {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 40 || /[\u0000-\u001f\u007f]/.test(name)) throw badInput('Give this website a name between 1 and 40 characters');
  return name.trim();
}

function createSiteStore(directory) {
  const filename = path.join(directory, 'sites.json');
  let revision = 0;
  let sites = Object.entries(siteNames).map(([id, name]) => ({ id, name, url: '', profile: '', tabId: '' }));
  if (fs.existsSync(directory) && fs.lstatSync(directory).isSymbolicLink()) throw Error('NEXUS data directory must not be a symbolic link');
  if (fs.existsSync(filename)) {
    try {
      const info = fs.lstatSync(filename);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 262144) throw Error();
      const saved = JSON.parse(fs.readFileSync(filename, 'utf8'));
      if (saved.schemaVersion !== 1 || !Number.isSafeInteger(saved.revision) || saved.revision < 0 ||
          !Array.isArray(saved.sites) || saved.sites.length > MAX_SITES) throw Error();
      const ids = new Set(), names = new Set();
      sites = saved.sites.map(item => {
        if (!item || typeof item.id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(item.id) || ids.has(item.id)) throw Error();
        const name = normalizeSiteName(item.name);
        if (names.has(name.toLowerCase())) throw Error();
        ids.add(item.id); names.add(name.toLowerCase());
        return { id: item.id, name, ...normalizeSite(item) };
      });
      revision = saved.revision;
    } catch { throw Error('Cannot load .nexus/sites.json. Restore a valid copy, or move it aside to set up your website shortcuts again.'); }
  }
  const snapshot = () => ({ revision, sites: sites.map(site => ({ ...site })) });
  function persist(next) {
    const temporary = path.join(directory, `sites-${crypto.randomBytes(8).toString('hex')}.tmp`);
    try {
      if (fs.existsSync(directory) && fs.lstatSync(directory).isSymbolicLink()) throw Error();
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      fs.chmodSync(directory, 0o700);
      if (fs.existsSync(filename) && fs.lstatSync(filename).isSymbolicLink()) throw Error();
      fs.writeFileSync(temporary, JSON.stringify({ schemaVersion: 1, revision: revision + 1, sites: next }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      fs.renameSync(temporary, filename);
    } catch {
      try { fs.unlinkSync(temporary); } catch {}
      throw Error('Could not save website settings. Check that NEXUS can write to its .nexus folder.');
    }
    sites = next;
    revision++;
    return snapshot();
  }
  function checkRevision(value) {
    if (!Number.isSafeInteger(value) || value < 0) throw badInput('Load website settings before saving');
    if (value !== revision) throw Object.assign(Error('Website settings changed on another device. Reload saved links before saving.'), { status: 409 });
  }
  return {
    snapshot,
    get(id) {
      const site = sites.find(site => site.id === id);
      if (!site) throw badInput('Choose a saved website shortcut');
      if (!site.url) throw Object.assign(Error(`Set up ${site.name} first: choose a Dia pin or save its URL.`), { status: 409 });
      return { ...site };
    },
    save(id, value, expectedRevision) {
      if (typeof id !== 'string' || (id !== '' && !sites.some(site => site.id === id))) throw badInput('Choose a saved website shortcut');
      const name = normalizeSiteName(value.name);
      const fields = normalizeSite(value);
      if (sites.some(site => site.id !== id && site.name.toLowerCase() === name.toLowerCase())) throw badInput('Another shortcut already has that name');
      if (id === '' && sites.length >= MAX_SITES) throw badInput(`You can save up to ${MAX_SITES} website shortcuts`);
      checkRevision(expectedRevision);
      const saved = { id: id || crypto.randomUUID(), name, ...fields };
      const next = id === '' ? [...sites, saved] : sites.map(site => site.id === id ? saved : site);
      return { ...persist(next), savedId: saved.id };
    },
    remove(id, expectedRevision) {
      if (typeof id !== 'string' || !sites.some(site => site.id === id)) throw badInput('Choose a saved website shortcut');
      checkRevision(expectedRevision);
      return persist(sites.filter(site => site.id !== id));
    },
  };

}

function createDiaController(run) {
  const script = path.join(__dirname, 'scripts', 'dia.js');
  async function call(operation, site) {
    try {
      const output = await run('osascript', ['-l', 'JavaScript', script, operation, JSON.stringify(site || {})]);
      return JSON.parse(output);
    } catch (error) {
      // Do not echo command arguments, since saved URLs may contain private query strings.
      const denied = /1743|not authorized|not permitted/i.test(error.message);
      throw Object.assign(Error(denied ? 'Allow Terminal or Node to control Dia in macOS Privacy & Security → Automation, then try again.' : 'Could not control Dia. Open Dia on your Mac, check macOS Automation permissions, and try again.'), { status: 503 });
    }
  }
  return {
    async pins() {
      const result = await call('pins');
      if (!result || !Array.isArray(result.pins) || !Array.isArray(result.profiles)) throw Error('Dia returned an unexpected response');
      const pins = [];
      for (const pin of result.pins.slice(0, 200)) {
        try {
          const fields = normalizeSite(pin);
          if (fields.url && fields.tabId) pins.push({ ...fields, title: typeof pin.title === 'string' ? pin.title.slice(0, 200) : fields.url });
        } catch {}
      }
      return { running: result.running === true, pins, profiles: result.profiles.filter(name => typeof name === 'string' && name.length <= 100 && !/[\u0000-\u001f\u007f]/.test(name)).slice(0, 100) };
    },
    async open(site) {
      // Most clicks have a saved pin ID: one native call, with no full tab scan.
      if (site.tabId) {
        let result;
        try { result = (await run('osascript', [path.join(__dirname, 'scripts', 'focus.applescript'), site.tabId, site.profile || ''])).trim(); }
        catch { throw Object.assign(Error('Could not switch Dia tabs. Check macOS Automation permission for the process running NEXUS.'), { status: 503 }); }
        if (result === 'focused') return { ok: true, behavior: 'focused', name: site.name };
        if (result === 'not_confirmed') throw Object.assign(Error('Dia has not confirmed the tab switch. Wait a moment and try again.'), { status: 409 });
        if (result === 'not_running' && site.profile) throw Object.assign(Error('Open Dia and your saved profile on the Mac first, then try again.'), { status: 409 });
        if (!['not_found', 'not_running'].includes(result)) throw Object.assign(Error('Dia returned an unexpected focus response'), { status: 503 });
      }
      const result = await call('open', { ...site, tabId: '' });
      if (result.error) throw Object.assign(Error(result.error), { status: 409 });
      if (result.action === 'open-url') {
        try { await run('open', ['-a', 'Dia', site.url]); }
        catch { throw Object.assign(Error('Could not open the saved URL in Dia. Check that Dia is installed.'), { status: 503 }); }
        return { ok: true, behavior: 'opened', name: site.name };
      }
      if (!['focused', 'opened'].includes(result.action)) throw Error('Dia returned an unexpected response');
      return { ok: true, behavior: result.action, name: site.name };
    },
  };
}
module.exports = { createSiteStore, createDiaController, normalizeSite, normalizeSiteName };
