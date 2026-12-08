const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {execFileSync}=require('node:child_process');
const {version}=require('../package.json');
const {RUNTIME_FILES,pathsFor,resolveDataDirectory,migrateData,copyRuntime,buildPlist,createManager}=require('../scripts/background');
function temporary(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'nexus-background-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root;
}
function sourceFixture(t) {
  const root=temporary(t),source=path.join(root,'Desktop','nexus');
  copyRuntime(path.join(__dirname,'..'),source);
  fs.mkdirSync(path.join(source,'.nexus'),{mode:0o700});
  fs.writeFileSync(path.join(source,'.nexus','pairing-key'),'fixture-key',{mode:0o600});
  fs.writeFileSync(path.join(source,'.nexus','sites.json'),'original-settings',{mode:0o600});
  return {root,source};
}
function managedFixture(t,{manual=false,foreign=false,registrationFails=false,deferManualStop=false}={}) {
  const {root,source}=sourceFixture(t);const home=path.join(root,'home');
  const paths=pathsFor(home),calls=[],signals=[];let loaded=false,manualRunning=manual||foreign;
  const execute=async(command,args)=>{
    calls.push([command,args]);
    if(command==='/usr/sbin/lsof') {
      const pid=manualRunning?123:loaded?777:null;
      if(args.includes('-t'))return {code:pid?0:1,stdout:pid?String(pid):'',stderr:''};
      if(args.includes('cwd'))return {code:0,stdout:`p123\nfcwd\nn${foreign?'/different/project':source}\n`,stderr:''};
      return {code:0,stdout:`p123\nftxt\nn${fs.realpathSync(process.execPath)}\n`,stderr:''};
    }
    if(command==='/bin/launchctl') {
      if(args[0]==='print')return {code:loaded?0:1,stdout:loaded?'state = running\npid = 777\n':'',stderr:''};
      if(args[0]==='bootstrap') {
        if(registrationFails)return {code:1,stdout:'',stderr:'registration blocked'};
        loaded=true;
      }
      if(args[0]==='bootout')loaded=false;
    }
    return {code:0,stdout:'',stderr:''};
  };
  const health=async()=>loaded&&!manualRunning?{name:'nexus-mac',version,background:true,pid:777}:null;
  const manager=createManager({home,source,nodePath:process.execPath,uid:501,run:execute,health,deferManualStop,terminate:pid=>{
    signals.push(pid);manualRunning=false;
    fs.writeFileSync(path.join(source,'.nexus','sites.json'),'latest-settings-before-handover');
  }});
  return {manager,paths,calls,signals,source};
}

test('LaunchAgent configuration preserves paths with spaces and XML characters and passes macOS validation',t=>{
  if(process.platform!=='darwin')return t.skip('macOS property-list parser required');
  const root=temporary(t),paths=pathsFor(path.join(root,'Name & Other < >'));
  const filename=path.join(root,'agent.plist');
  fs.writeFileSync(filename,buildPlist(paths,'/path with spaces/node'));
  execFileSync('/usr/bin/plutil',['-lint',filename]);
  const parsed=JSON.parse(execFileSync('/usr/bin/plutil',['-convert','json','-o','-',filename],{encoding:'utf8'}));
  assert.deepEqual(parsed.ProgramArguments,['/path with spaces/node',path.join(paths.app,'server.js'),'--lan']);
  assert.equal(parsed.EnvironmentVariables.NEXUS_DATA_DIR,paths.data);
  assert.equal(parsed.EnvironmentVariables.NEXUS_BACKGROUND,'1');
  assert.equal(parsed.RunAtLoad,true);assert.equal(parsed.KeepAlive,true);
  assert.equal(parsed.Umask,0o077);
});
test('runtime snapshots include required app files without copying private settings or Git history',t=>{
  const {source,root}=sourceFixture(t);
  fs.mkdirSync(path.join(source,'.git'));fs.writeFileSync(path.join(source,'.git','config'),'private');
  const target=path.join(root,'installed');copyRuntime(source,target);
  for(const relative of RUNTIME_FILES)assert(fs.existsSync(path.join(target,relative)),relative);
  assert.equal(fs.existsSync(path.join(target,'.nexus')),false);
  assert.equal(fs.existsSync(path.join(target,'.git')),false);
});
test('settings migration preserves existing shared keys and leaves the original files intact',t=>{
  const {source,root}=sourceFixture(t);const destination=path.join(root,'data');
  fs.mkdirSync(destination);fs.writeFileSync(path.join(destination,'pairing-key'),'newer-key');
  const copied=migrateData(path.join(source,'.nexus'),destination);
  assert.deepEqual(copied,['sites.json']);
  assert.equal(fs.readFileSync(path.join(destination,'pairing-key'),'utf8'),'newer-key');
  assert.equal(fs.readFileSync(path.join(destination,'sites.json'),'utf8'),'original-settings');
  assert.equal(fs.readFileSync(path.join(source,'.nexus','pairing-key'),'utf8'),'fixture-key');
  assert.equal(fs.statSync(destination).mode&0o777,0o700);
  assert.equal(fs.statSync(path.join(destination,'sites.json')).mode&0o777,0o600);
});
test('settings migration refuses symbolic-link folders and files',t=>{
  const {source,root}=sourceFixture(t);const link=path.join(root,'linked-data');fs.symlinkSync(path.join(source,'.nexus'),link);
  assert.throws(()=>migrateData(link,path.join(root,'target')),/not a regular folder/);
  fs.symlinkSync(path.join(source,'.nexus'),path.join(root,'destination-link'));
  assert.throws(()=>migrateData(path.join(source,'.nexus'),path.join(root,'destination-link')),/regular folder/);
});
test('manual and background launches use the same settings after migration',t=>{
  const root=temporary(t),home=path.join(root,'home'),source=path.join(root,'source');
  assert.equal(resolveDataDirectory(source,{home,environment:{}}),path.join(source,'.nexus'));
  fs.mkdirSync(pathsFor(home).data,{recursive:true});
  assert.equal(resolveDataDirectory(source,{home,environment:{}}),pathsFor(home).data);
  assert.equal(resolveDataDirectory(source,{home,environment:{NEXUS_DATA_DIR:path.join(root,'override')}}),path.join(root,'override'));
});
test('install, stop, start and disable manage one login service without removing settings',async t=>{
  const {manager,paths,calls,signals}=managedFixture(t);
  assert.equal((await manager.install()).running,true);
  assert(fs.existsSync(paths.plist));assert.equal(fs.statSync(paths.plist).mode&0o777,0o600);
  assert.equal(JSON.parse(fs.readFileSync(paths.manifest,'utf8')).version,version);
  assert.equal((await manager.stop()).running,false);assert(fs.existsSync(paths.plist));
  assert.equal((await manager.start()).running,true);
  assert.equal((await manager.restart()).running,true);
  const disabled=await manager.disable();assert.equal(disabled.installed,false);assert.equal(disabled.running,false);
  assert.equal(fs.readFileSync(path.join(paths.data,'pairing-key'),'utf8'),'fixture-key');
  assert.equal(signals.length,0);
  assert(calls.some(([command,args])=>command==='/bin/launchctl'&&args[0]==='bootstrap'&&args[1]==='gui/501'));
});
test('an unrelated process on port 3000 is never stopped or replaced',async t=>{
  const {manager,paths,signals}=managedFixture(t,{foreign:true});
  await assert.rejects(manager.install(),/another process/);
  assert.equal(signals.length,0);assert.equal(fs.existsSync(paths.plist),false);
});
test('failed macOS registration leaves a manually started NEXUS server running',async t=>{
  const {manager,signals}=managedFixture(t,{manual:true,registrationFails:true});
  await assert.rejects(manager.install(),/registration blocked/);
  assert.equal(signals.length,0);
});
test('handover stops only the verified source process and captures its latest settings',async t=>{
  const {manager,signals,paths}=managedFixture(t,{manual:true});
  assert.equal((await manager.install()).running,true);
  assert.deepEqual(signals,[123]);
  assert.equal(fs.readFileSync(path.join(paths.data,'sites.json'),'utf8'),'latest-settings-before-handover');
});


test('a user-assisted handover leaves startup registered while preserving the existing server',async t=>{
  const {manager,paths,signals}=managedFixture(t,{manual:true,deferManualStop:true});
  const result=await manager.install();
  assert.equal(result.pendingManualStop,true);assert.equal(result.loaded,true);assert.equal(result.running,false);
  assert.equal(signals.length,0);assert(fs.existsSync(paths.plist));
});
