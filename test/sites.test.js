const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createSiteStore, createDiaController, normalizeSite } = require('../sites');
function storeFixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-sites-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return { directory, store: createSiteStore(directory) };
}
test('custom sites and removals survive restart, including removal of every default', t => {
  const {directory, store} = storeFixture(t);
  let saved = store.save('', { name: 'Portal', url: 'https://example.com/', profile: 'Work', tabId: 'pin-id' }, 0);
  assert.deepEqual(createSiteStore(directory).snapshot(), { revision: saved.revision, sites: saved.sites });
  for (const site of [...saved.sites]) saved = store.remove(site.id, saved.revision);
  assert.equal(createSiteStore(directory).snapshot().sites.length, 0);
});
test('unsafe settings files and failed writes are reported without changing active sites', t => {
  const {directory, store} = storeFixture(t);
  fs.mkdirSync(path.join(directory, 'sites.json'));
  assert.throws(() => store.save('slack', { name:'Slack',url:'https://example.com/',profile:'',tabId:'' }, 0), /Could not save/);
  assert.equal(store.snapshot().revision, 0);
  fs.rmdirSync(path.join(directory, 'sites.json'));
  fs.writeFileSync(path.join(directory, 'sites.json'), '{');
  assert.throws(() => createSiteStore(directory), /Cannot load/);
});
test('empty URLs clear pin references and website addresses are normalized', () => {
  assert.deepEqual(normalizeSite({url:'',profile:'Work',tabId:'old-pin'}), {url:'',profile:'',tabId:''});
  assert.equal(normalizeSite({url:' https://EXAMPLE.com ',profile:'',tabId:''}).url, 'https://example.com/');
});
test('native controller passes data as arguments and falls back only when requested by the script', async () => {
  const calls=[];
  const controller=createDiaController(async (cmd,args) => { calls.push([cmd,args]); return JSON.stringify({action:'open-url'}); });
  const site={name:'Portal',url:'https://example.com/?q=%22',profile:'',tabId:''};
  assert.equal((await controller.open(site)).behavior, 'opened');
  assert.deepEqual(calls[0][1].slice(0,2), ['-l','JavaScript']);
  assert.deepEqual(JSON.parse(calls[0][1].at(-1)),site);
  assert.deepEqual(calls[1], ['open',['-a','Dia',site.url]]);
});
test('automation errors do not expose URLs or silently open another profile', async () => {
  const controller=createDiaController(async () => { throw Error('not authorized -1743 private URL'); });
  await assert.rejects(controller.open({name:'Portal',url:'https://example.com/private'}), error => error.status===503 && !error.message.includes('private URL'));
  const missing=createDiaController(async () => JSON.stringify({error:'The saved Dia profile is not available.'}));
  await assert.rejects(missing.open({}), error => error.status===409);
});

function automationFixture({running=true, active='Personal', pinURL='https://example.com/current', existingURL='https://example.com/existing', confirmFocus=true}={}) {
  const focused=[], created=[];
  let selectedId='personal', propertiesRead=0;
  const tab=(id,url,pinned) => ({_id:id,properties:()=>{propertiesRead++;return {id,url,title:id,ispinned:pinned};},focus:()=>{focused.push(id);if(confirmFocus)selectedId=id;}});
  const profiles=[];
  function accessor(read, onPush) {
    return new Proxy(read,{get(target,key){
      if(key==='id')return ()=>read().map(tab=>tab._id);
      if(key==='push')return item=>{read().push(item);onPush(item);};
      if(typeof key==='string' && /^\d+$/.test(key))return read()[Number(key)];
      return Reflect.get(target,key);
    }});
  }
  function profile(name,tabs) {
    const get=accessor(()=>tabs,item=>created.push({name,url:item.properties().url}));
    const p={name:()=>name,tabs:get,focus:()=>{active=name;}};profiles.push(p);return p;
  }
  profile('Personal',[tab('personal','https://example.com/',true)]);
  profile('Work',[tab('work-pin',pinURL,true),tab('work-tab',existingURL,false)]);
  const window={profiles:()=>profiles,tabs:accessor(()=>profiles.find(p=>p.name()===active).tabs(),()=>{}),activeTab:{id:()=>selectedId}};
  Object.defineProperty(window,'activeProfile',{get:()=>profiles.find(p=>p.name()===active)});
  const dia={running:()=>running,windows:()=>[window],activate(){},Tab:props=>tab('new-tab',props.url,false)};
  const scope={Application:()=>dia,delay(){}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../scripts/dia.js'),'utf8'),scope);
  scope.focusPinWithAppleScript=(id,profileName)=>{
    const p=profiles.find(profile=>(!profileName||profile.name()===profileName)&&profile.tabs().some(tab=>tab._id===id));
    if(!p)return 'not_found';
    p.focus();p.tabs().find(tab=>tab._id===id).focus();
    return selectedId===id?'focused':'not_confirmed';
  };
  return {focused,created,propertiesRead:()=>propertiesRead,call:(operation,value={})=>JSON.parse(scope.run([operation,JSON.stringify(value)]))};
}
test('Dia pin discovery lists only pins across profiles without focusing tabs', () => {
  const app=automationFixture();
  const result=app.call('pins');
  assert.deepEqual(result.profiles,['Personal','Work']);
  assert.deepEqual(result.pins.map(pin=>pin.tabId),['personal','work-pin']);
  assert.equal(app.focused.length,0);
});
test('saved pin identity wins even when it has navigated away from its saved URL', () => {
  const app=automationFixture();
  assert.equal(app.call('open',{profile:'Work',tabId:'work-pin',url:'https://example.com/original'}).action,'focused');
  assert.deepEqual(app.focused,['work-pin']);
  assert.equal(app.created.length,0);
});
test('URL matches reuse a tab within the chosen profile; missing URLs create a tab there', () => {
  const app=automationFixture();
  assert.equal(app.call('open',{profile:'Work',url:'https://example.com/existing',tabId:''}).action,'focused');
  assert.deepEqual(app.focused,['work-tab']);
  assert.equal(app.call('open',{profile:'Work',url:'https://example.com/new',tabId:''}).action,'opened');
  assert.deepEqual(app.created,[{name:'Work',url:'https://example.com/new'}]);
});
test('missing explicit profiles are reported without opening in another profile', () => {
  const app=automationFixture();
  assert.match(app.call('open',{profile:'Missing',url:'https://example.com/'}).error,/not available/);
  assert.equal(app.created.length,0);
  const closed=automationFixture({running:false});
  assert.equal(closed.call('pins').running,false);
  assert.equal(closed.call('open',{url:'https://example.com/'}).action,'open-url');
  assert.match(closed.call('open',{profile:'Work',url:'https://example.com/'}).error,/Open Dia/);
});

test('saved pin switching skips the full tab-properties scan', () => {
  const app=automationFixture();
  assert.equal(app.call('open',{profile:'Work',tabId:'work-pin',url:'https://example.com/original'}).action,'focused');
  assert.equal(app.propertiesRead(),0);
});
test('a focus command is not reported successful when Dia selects a different tab', () => {
  const app=automationFixture({confirmFocus:false});
  assert.match(app.call('open',{profile:'Work',tabId:'work-pin',url:'https://example.com/original'}).error,/not confirmed/);
});


test('saved pin controller uses one native focus call without enumerating tabs', async () => {
  const calls=[];
  const controller=createDiaController(async (cmd,args)=>{calls.push([cmd,args]);return 'focused\n';});
  const site={name:'Gmail',url:'https://example.com/',profile:'Work',tabId:'known-pin'};
  assert.equal((await controller.open(site)).behavior,'focused');
  assert.equal(calls.length,1);
  assert.equal(calls[0][0],'osascript');
  assert(calls[0][1][0].endsWith('/scripts/focus.applescript'));
  assert.deepEqual(calls[0][1].slice(1),['known-pin','Work']);
});
test('a missing pin falls back to URL lookup; unconfirmed focus does not claim success', async () => {
  const calls=[];
  const fallback=createDiaController(async(cmd,args)=>{calls.push(args);return calls.length===1?'not_found':JSON.stringify({action:'focused'});});
  const site={name:'Gmail',url:'https://example.com/',profile:'Work',tabId:'old-pin'};
  assert.equal((await fallback.open(site)).behavior,'focused');
  assert.equal(calls.length,2);
  assert.equal(JSON.parse(calls[1].at(-1)).tabId,'');
  let count=0;
  const unconfirmed=createDiaController(async()=>{count++;return 'not_confirmed';});
  await assert.rejects(unconfirmed.open(site),error=>error.status===409);
  assert.equal(count,1);
});


test('YouTube bare and www home URLs reuse the same existing ordinary tab on repeated presses', () => {
  const app=automationFixture({existingURL:'https://www.youtube.com/'});
  for(const url of ['https://youtube.com/','https://youtube.com/','http://youtube.com/','https://www.youtube.com/']) {
    assert.equal(app.call('open',{profile:'Work',url,tabId:''}).action,'focused');
  }
  assert.deepEqual(app.focused,['work-tab','work-tab','work-tab','work-tab']);
  assert.equal(app.created.length,0);
});
test('YouTube matching preserves video URLs and does not alias unrelated hosts', () => {
  const app=automationFixture({existingURL:'https://www.youtube.com/watch?v=first'});
  assert.equal(app.call('open',{profile:'Work',url:'https://youtube.com/watch?v=first',tabId:''}).action,'focused');
  assert.equal(app.call('open',{profile:'Work',url:'https://youtube.com/watch?v=second',tabId:''}).action,'opened');
  const other=automationFixture({existingURL:'https://www.youtube.com/'});
  assert.equal(other.call('open',{profile:'Work',url:'https://youtube.com.example.org/',tabId:''}).action,'opened');
  assert.equal(other.created[0].url,'https://youtube.com.example.org/');
});
