const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createAppStore,allowedAppPath}=require('../apps');
function fixture(t) {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'nexus-apps-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const inventory=()=>[{name:'Preview',path:'/Applications/Preview.app'},{name:'Visual Studio Code',path:'/Applications/Visual Studio Code.app'}];
  return {directory,inventory,store:createAppStore(directory,{inventory})};
}
test('ChatGPT and Grok Bot launch targets use the exact installed bundle paths',t=>{
  const {store}=fixture(t);assert.equal(store.registry().ChatGPT,'/Applications/ChatGPT.app');assert.equal(store.registry()['Grok Bot'],'/Applications/Grok Bot.app');
});
test('custom apps, hidden shortcuts and re-added apps persist without duplicating buttons',t=>{
  const {store,directory,inventory}=fixture(t);
  store.add('/Applications/Preview.app',0);store.remove('Preview',1);
  const restored=createAppStore(directory,{inventory});assert(!restored.visibleNames().includes('Preview'));assert.equal(restored.registry().Preview,'/Applications/Preview.app');
  restored.add('/Applications/Preview.app',2);assert.equal(restored.visibleNames().filter(name=>name==='Preview').length,1);
  assert.equal(fs.statSync(path.join(directory,'apps.json')).mode&0o777,0o600);
  restored.add('/Applications/Visual Studio Code.app',3);assert.equal(restored.visibleNames().filter(name=>name==='VS Code').length,1);
});
test('arbitrary files, unknown bundles and path traversal are rejected',t=>{
  const {store}=fixture(t);
  for(const candidate of ['/bin/sh','/tmp/App.app','/Applications/../tmp/App.app','/Applications/Not installed.app'])assert.throws(()=>store.add(candidate,0));
  assert.equal(allowedAppPath('/Applications/Preview.app'),true);
});
test('corrupt app settings fail clearly and an unsuccessful save preserves the previous launcher',t=>{
  const {store,directory}=fixture(t);
  fs.mkdirSync(path.join(directory,'apps.json'));assert.throws(()=>store.add('/Applications/Preview.app',0),/Could not save/);
  assert(!store.visibleNames().includes('Preview'));
  fs.rmdirSync(path.join(directory,'apps.json'));fs.writeFileSync(path.join(directory,'apps.json'),'{');
  assert.throws(()=>createAppStore(directory),/Cannot load apps.json/);
});
