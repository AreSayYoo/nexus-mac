const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

const LABEL = 'com.nexus.mac';
const RUNTIME_FILES = [
  'server.js', 'sites.js', 'apps.js', 'shortcuts.js', 'clipboard.js', 'package.json', 'scripts/background.js', 'scripts/dia.js', 'scripts/focus.applescript', 'scripts/clipboard.js',
  'public/index.html', 'public/app.js', 'public/connection.js', 'public/tools.js', 'public/styles.css', 'public/icon.svg', 'public/manifest.webmanifest',
];
const PRIVATE_FILES = ['pairing-key', 'workspaces.json', 'sites.json', 'apps.json', 'shortcuts.json'];
function pathsFor(home = os.homedir()) {
  const support = path.join(home, 'Library', 'Application Support', 'NEXUS');
  return { support, app: path.join(support, 'app'), data: path.join(support, 'data'), manifest: path.join(support, 'installation.json'),
    agents: path.join(home, 'Library', 'LaunchAgents'), plist: path.join(home, 'Library', 'LaunchAgents', `${LABEL}.plist`),
    logs: path.join(home, 'Library', 'Logs', 'NEXUS') };
}
function resolveDataDirectory(sourceRoot, { home = os.homedir(), environment = process.env } = {}) {
  if (environment.NEXUS_DATA_DIR) return path.resolve(environment.NEXUS_DATA_DIR);
  const shared = pathsFor(home).data;
  return fs.existsSync(shared) ? shared : path.join(sourceRoot, '.nexus');
}
function privateDirectory(directory) {
  if (fs.existsSync(directory) && (!fs.lstatSync(directory).isDirectory() || fs.lstatSync(directory).isSymbolicLink())) throw Error(`Expected a regular folder: ${directory}`);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  fs.chmodSync(directory, 0o700);
}
function migrateData(source, destination, refresh = []) {
  if (fs.existsSync(source) && (!fs.lstatSync(source).isDirectory() || fs.lstatSync(source).isSymbolicLink())) throw Error('The source settings folder is not a regular folder');
  privateDirectory(destination);
  const copied = [];
  for (const name of PRIVATE_FILES) {
    const from = path.join(source, name), to = path.join(destination, name);
    if (!fs.existsSync(from)) continue;
    if (!fs.lstatSync(from).isFile() || fs.lstatSync(from).isSymbolicLink()) throw Error(`Cannot migrate an unsafe settings file: ${name}`);
    if (fs.existsSync(to) && !refresh.includes(name)) continue;
    if (fs.existsSync(to) && (!fs.lstatSync(to).isFile() || fs.lstatSync(to).isSymbolicLink())) throw Error(`Cannot replace an unsafe settings file: ${name}`);
    const temporary = `${to}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    fs.copyFileSync(from, temporary, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(temporary, 0o600);
    fs.renameSync(temporary, to);
    copied.push(name);
  }
  return copied;
}
function copyRuntime(source, destination) {
  privateDirectory(destination);
  for (const relative of RUNTIME_FILES) {
    const from = path.join(source, relative), to = path.join(destination, relative);
    if (!fs.existsSync(from) || !fs.lstatSync(from).isFile() || fs.lstatSync(from).isSymbolicLink()) throw Error(`Missing or unsafe project file: ${relative}`);
    fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
    fs.copyFileSync(from, to);
    fs.chmodSync(to, 0o600);
  }
}
const escapeXML = value => String(value).replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[character]));
function buildPlist(paths, nodePath) {
  const string = value => `<string>${escapeXML(value)}</string>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key>${string(LABEL)}
<key>ProgramArguments</key><array>${[nodePath,path.join(paths.app,'server.js'),'--lan'].map(string).join('')}</array>
<key>WorkingDirectory</key>${string(paths.app)}
<key>EnvironmentVariables</key><dict>
<key>PATH</key>${string('/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin')}
<key>NEXUS_DATA_DIR</key>${string(paths.data)}<key>NEXUS_BACKGROUND</key><string>1</string>
</dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>ThrottleInterval</key><integer>10</integer><key>ExitTimeOut</key><integer>5</integer>
<key>LimitLoadToSessionType</key><string>Aqua</string>
<key>ProcessType</key><string>Interactive</string><key>Umask</key><integer>63</integer>
<key>StandardOutPath</key>${string(path.join(paths.logs,'server.log'))}
<key>StandardErrorPath</key>${string(path.join(paths.logs,'error.log'))}
</dict></plist>
`;
}
function stableNode(executable = process.execPath) {
  for (const candidate of ['/opt/homebrew/bin/node','/usr/local/bin/node']) {
    try { if (fs.realpathSync(candidate) === fs.realpathSync(executable)) return candidate; } catch {}
  }
  return executable;
}
const execute = (command,args) => new Promise(resolve => execFile(command,args,{timeout:15000},(error,stdout,stderr)=>resolve({code:error?(Number(error.code)||1):0,stdout:stdout||'',stderr:stderr||''})));
const sleep = milliseconds => new Promise(resolve => setTimeout(resolve,milliseconds));
async function readHealth() {
  try {
    const response = await fetch('http://localhost:3000/api/health',{signal:AbortSignal.timeout(1500)});
    const data = await response.json();
    return response.ok && data.name === 'nexus-mac' ? data : null;
  } catch { return null; }
}
function createManager(options = {}) {
  const home = options.home || os.homedir();
  const source = path.resolve(options.source || path.join(__dirname,'..'));
  const paths = pathsFor(home);
  const uid = options.uid ?? process.getuid();
  const domain = `gui/${uid}`, target = `${domain}/${LABEL}`;
  const run = options.run || execute;
  const health = options.health || readHealth;
  const terminate = options.terminate || (pid => process.kill(pid,'SIGTERM'));
  const nodePath = options.nodePath || stableNode();
  async function launchctl(args, description) {
    const result = await run('/bin/launchctl',args);
    if (result.code) throw Error(`${description}: ${result.stderr.trim() || result.stdout.trim() || 'macOS rejected the request'}`);
    return result;
  }
  async function job() {
    const result = await run('/bin/launchctl',['print',target]);
    return { loaded:result.code===0, pid:result.code===0?Number(result.stdout.match(/\bpid = (\d+)/)?.[1])||null:null };
  }
  async function listener() {
    const result = await run('/usr/sbin/lsof',['-nP','-iTCP:3000','-sTCP:LISTEN','-t']);
    const pids=[...new Set(result.stdout.trim().split(/\s+/).filter(Boolean).map(Number))];
    if (!pids.length) return null;
    if (pids.length!==1 || !Number.isInteger(pids[0])) throw Error('Multiple processes are using port 3000; stop them before installing NEXUS.');
    const pid=pids[0];
    const cwd=await run('/usr/sbin/lsof',['-a','-p',String(pid),'-d','cwd','-Fn']);
    const text=await run('/usr/sbin/lsof',['-a','-p',String(pid),'-d','txt','-Fn']);
    let currentNode;
    try {currentNode=fs.realpathSync(nodePath);} catch {currentNode=nodePath;}
    const folders=cwd.stdout.split('\n').filter(line=>line.startsWith('n')).map(line=>line.slice(1));
    const binaries=text.stdout.split('\n').filter(line=>line.startsWith('n')).map(line=>line.slice(1));
    return {pid,ownSource:folders.includes(source)&&binaries.includes(currentNode)};
  }
  async function waitHealthy() {
    for (let attempt=0;attempt<40;attempt++) {
      const current=await health();
      const state=await job();
      if(current?.background && state.pid===current.pid) return current;
      await sleep(250);
    }
    throw Error('NEXUS did not become ready. Check background:logs and macOS Login Items. Your settings were preserved.');
  }
  async function unload() {
    const state=await job();
    if(state.loaded) {
      await launchctl(['bootout',target],'Could not stop the NEXUS background service');
      if(state.pid)for(let attempt=0;attempt<40;attempt++){const current=await listener();if(!current||current.pid!==state.pid)break;await sleep(100);}
    }
  }
  async function load() {
    await launchctl(['enable',target],'Could not enable NEXUS at login');
    if(!(await job()).loaded) await launchctl(['bootstrap',domain,paths.plist],'Could not register NEXUS with macOS');
  }
  async function status() {
    const state=await job();
    const current=await health();
    return {installed:fs.existsSync(paths.plist),loaded:state.loaded,running:!!(current?.background&&state.pid===current.pid),version:current?.version||null,pid:state.pid};
  }
  async function install() {
    if(fs.existsSync(paths.plist)&&fs.lstatSync(paths.plist).isSymbolicLink())throw Error('The NEXUS startup file must not be a symbolic link.');
    const prior=await job();
    const port=await listener();
    if(port && port.pid!==prior.pid && !port.ownSource) throw Error('Port 3000 belongs to another process. NEXUS will not stop it.');
    privateDirectory(paths.support);privateDirectory(paths.logs);
    fs.mkdirSync(paths.agents,{recursive:true});
    const candidate=path.join(paths.support,`app-next-${crypto.randomBytes(8).toString('hex')}`);
    const previous=path.join(paths.support,'app-previous');
    try {
      copyRuntime(source,candidate);
      for(const relative of ['server.js','sites.js','apps.js','shortcuts.js','clipboard.js','scripts/background.js','scripts/dia.js','scripts/clipboard.js','public/app.js','public/connection.js','public/tools.js']) {
        const check=await run(nodePath,['--check',path.join(candidate,relative)]);
        if(check.code)throw Error(`Cannot install: ${relative} has a JavaScript syntax error. The current server was left running.`);
      }
    } catch(error){fs.rmSync(candidate,{recursive:true,force:true});throw error;}
    const migrated=migrateData(path.join(source,'.nexus'),paths.data);
    for(const name of ['server.log','error.log']) {
      const filename=path.join(paths.logs,name);
      if(fs.existsSync(filename)&&fs.lstatSync(filename).isSymbolicLink())throw Error('NEXUS log files must not be symbolic links');
      if(fs.existsSync(filename)&&fs.statSync(filename).size>1048576)fs.renameSync(filename,filename+'.previous');
      fs.closeSync(fs.openSync(filename,'a',0o600));fs.chmodSync(filename,0o600);
    }
    await unload();
    if(fs.existsSync(previous))fs.rmSync(previous,{recursive:true,force:true});
    if(fs.existsSync(paths.app))fs.renameSync(paths.app,previous);
    fs.renameSync(candidate,paths.app);
    fs.writeFileSync(paths.plist,buildPlist(paths,nodePath),{mode:0o600});fs.chmodSync(paths.plist,0o600);
    const lint=await run('/usr/bin/plutil',['-lint',paths.plist]);
    if(lint.code)throw Error('The NEXUS startup configuration did not pass macOS validation.');
    // Register before touching a manually started server. If registration is
    // blocked, that working server remains available.
    await load();
    if(port && port.pid!==prior.pid && !options.deferManualStop) {
      await unload();
      const current=await listener();
      if(current && (current.pid!==port.pid || !current.ownSource))throw Error('The process on port 3000 changed; it was left running.');
      if(current) {
        try {terminate(current.pid);} catch {throw Error('The existing NEXUS server could not be stopped. Stop it with Ctrl+C, then run background:start.');}
        let free=false;
        for(let attempt=0;attempt<20;attempt++){if(!(await listener())){free=true;break;}await sleep(200);}
        if(!free)throw Error('The existing server has not stopped. Stop it with Ctrl+C, then run background:start.');
      }
      migrateData(path.join(source,'.nexus'),paths.data,migrated);
      await load();
    }
    fs.writeFileSync(paths.manifest,JSON.stringify({schemaVersion:1,source,version:JSON.parse(fs.readFileSync(path.join(source,'package.json'),'utf8')).version,nodePath,installedAt:new Date().toISOString()},null,2)+'\n',{mode:0o600});
    if(port && port.pid!==prior.pid && options.deferManualStop) return { ...await status(), pendingManualStop:true };
    const ready=await waitHealthy();
    return { ...await status(), version:ready.version };
  }
  async function start() {
    if(!fs.existsSync(paths.plist))throw Error('Enable automatic startup first with npm run background:install.');
    const current=await status();if(current.running)return current;
    const port=await listener();if(port)throw Error('Port 3000 is already in use. Stop your manually started NEXUS server first.');
    await load();await launchctl(['kickstart',target],'Could not start NEXUS');await waitHealthy();return status();
  }
  async function stop() {await unload();return status();}
  async function restart() {await unload();return start();}
  async function disable() {await unload();await launchctl(['disable',target],'Could not disable automatic startup');if(fs.existsSync(paths.plist))fs.unlinkSync(paths.plist);return status();}
  function logs() {
    return ['server.log','error.log'].map(name=>{
      const filename=path.join(paths.logs,name);
      if(!fs.existsSync(filename))return `${name}: no log yet`;
      const descriptor=fs.openSync(filename,'r');
      try {const size=fs.fstatSync(descriptor).size,buffer=Buffer.alloc(Math.min(size,16384));fs.readSync(descriptor,buffer,0,buffer.length,Math.max(0,size-buffer.length));return `${name}:\n${buffer.toString('utf8').split('\n').slice(-30).join('\n')}`;} finally{fs.closeSync(descriptor);}
    }).join('\n\n');
  }
  return {install,start,stop,restart,disable,status,logs,paths};
}
if(require.main===module) {
  (async()=>{
    if(process.platform!=='darwin')throw Error('NEXUS automatic startup is supported on macOS.');
    const manager=createManager({deferManualStop:process.argv.includes('--defer-handover')});const action=process.argv[2]||'status';
    if(!['install','start','stop','restart','disable','status','logs'].includes(action))throw Error('Use install, start, stop, restart, disable, status, or logs.');
    const result=await manager[action]();
    if(action==='logs')return console.log(result);
    if(result.pendingManualStop) {
      console.log('Automatic startup is installed. Press Ctrl+C in the Terminal tab currently running NEXUS.');
      console.log('The background service will take over automatically within about 10 seconds.');
      return;
    }
    console.log(result.running?`NEXUS is running in the background (v${result.version}).`:'NEXUS background service is stopped.');
    console.log(result.installed?'Automatic startup is installed for your Mac login.':'Automatic startup is disabled.');
    if(result.running)console.log('Open http://localhost:3000 in Dia. Your paired iPad can use its existing link.');
    if(action==='install')console.log('Project changes require npm run background:install to update the installed copy.');
  })().catch(error=>{console.error(error.message);process.exitCode=1;});
}
module.exports={LABEL,RUNTIME_FILES,PRIVATE_FILES,pathsFor,resolveDataDirectory,migrateData,copyRuntime,buildPlist,stableNode,createManager};
