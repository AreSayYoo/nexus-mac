const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const crypto=require('node:crypto');
const DEFAULT_APPS={
  'Jump Desktop':'Jump Desktop',Dia:'Dia',Terminal:'Terminal',Finder:'Finder',
  'VS Code':'Visual Studio Code',GitKraken:'GitKraken',Music:'Music',ChatGPT:'/Applications/ChatGPT.app','Grok Bot':'/Applications/Grok Bot.app',
};
const badInput=message=>Object.assign(Error(message),{status:400});
function allowedAppPath(value,home=os.homedir()) {
  if(typeof value!=='string'||value.length>4096||/[\u0000-\u001f\u007f]/.test(value)||path.resolve(value)!==value||!value.endsWith('.app'))return false;
  return ['/Applications',path.join(home,'Applications'),'/System/Applications','/System/Library/CoreServices'].some(root=>value.startsWith(root+path.sep));
}
function discoverApplications(home=os.homedir()) {
  const applications=[],seen=new Set();
  function scan(root,depth) {
    let entries;try{entries=fs.readdirSync(root,{withFileTypes:true});}catch{return;}
    for(const entry of entries) {
      if(entry.name.startsWith('.'))continue;
      const filename=path.join(root,entry.name);
      if(entry.name.endsWith('.app')) {
        try{if(!fs.statSync(filename).isDirectory())continue;}catch{continue;}
        if(!seen.has(filename)){seen.add(filename);applications.push({name:entry.name.slice(0,-4),path:filename});}
      } else if(depth>0&&entry.isDirectory())scan(filename,depth-1);
    }
  }
  for(const root of ['/Applications',path.join(home,'Applications'),'/System/Applications'])scan(root,1);
  const finder='/System/Library/CoreServices/Finder.app';
  if(fs.existsSync(finder))applications.push({name:'Finder',path:finder});
  return applications.sort((a,b)=>a.name.localeCompare(b.name));
}
function createAppStore(directory,{inventory=discoverApplications,home=os.homedir()}={}) {
  const filename=path.join(directory,'apps.json');
  let entries=Object.entries(DEFAULT_APPS).map(([name,target])=>({name,target,visible:true})),revision=0;
  if(fs.existsSync(directory)&&fs.lstatSync(directory).isSymbolicLink())throw Error('NEXUS data directory must not be a symbolic link');
  if(fs.existsSync(filename)) {
    try {
      const info=fs.lstatSync(filename);if(!info.isFile()||info.isSymbolicLink()||info.size>262144)throw Error();
      const saved=JSON.parse(fs.readFileSync(filename,'utf8'));
      if(saved.schemaVersion!==1||!Number.isSafeInteger(saved.revision)||saved.revision<0||!Array.isArray(saved.apps)||saved.apps.length>100)throw Error();
      const names=new Set();
      entries=saved.apps.map(app=>{
        if(!app||typeof app.name!=='string'||!app.name.trim()||app.name.length>100||/[\u0000-\u001f\u007f]/.test(app.name)||names.has(app.name)||typeof app.visible!=='boolean')throw Error();
        if(!(Object.hasOwn(DEFAULT_APPS,app.name)&&DEFAULT_APPS[app.name]===app.target)&&!allowedAppPath(app.target,home))throw Error();
        names.add(app.name);return {name:app.name,target:app.target,visible:app.visible};
      });
      revision=saved.revision;
    }catch{throw Error('Cannot load apps.json. Restore a valid copy or move it aside to reset launcher shortcuts.');}
  }
  const snapshot=()=>({revision,apps:entries.map(app=>({...app}))});
  function persist(next,expected) {
    if(!Number.isSafeInteger(expected)||expected<0)throw badInput('Load your app shortcuts before saving');
    if(expected!==revision)throw Object.assign(Error('App shortcuts changed on another device. Reload the app list and try again.'),{status:409});
    const temporary=path.join(directory,`apps-${crypto.randomBytes(8).toString('hex')}.tmp`);
    try {
      if(fs.existsSync(directory)&&fs.lstatSync(directory).isSymbolicLink())throw Error();
      fs.mkdirSync(directory,{recursive:true,mode:0o700});fs.chmodSync(directory,0o700);
      if(fs.existsSync(filename)&&fs.lstatSync(filename).isSymbolicLink())throw Error();
      fs.writeFileSync(temporary,JSON.stringify({schemaVersion:1,revision:revision+1,apps:next},null,2)+'\n',{flag:'wx',mode:0o600});
      fs.renameSync(temporary,filename);
    }catch{try{fs.unlinkSync(temporary);}catch{}throw Error('Could not save app shortcuts. Check that NEXUS can write to its settings folder.');}
    entries=next;revision++;return snapshot();
  }
  return {
    snapshot,
    registry:()=>({...DEFAULT_APPS,...Object.fromEntries(entries.map(app=>[app.name,app.target]))}),
    visibleNames:()=>entries.filter(app=>app.visible).map(app=>app.name),
    available:()=>inventory(),
    add(selectedPath,expected) {
      if(!allowedAppPath(selectedPath,home))throw badInput('Choose an installed Mac app from the list');
      const selected=inventory().find(app=>app.path===selectedPath);
      if(!selected)throw badInput('That app is not in the installed application list. Reload the list and try again.');
      const name=Object.keys(DEFAULT_APPS).find(name=>DEFAULT_APPS[name]===selected.name)||selected.name;
      if(!name||name.length>100||/[\u0000-\u001f\u007f]/.test(name))throw badInput('This app has an unsupported name');
      const existing=entries.some(app=>app.name===name);
      if(!existing&&entries.length>=100)throw badInput('You can save up to 100 app shortcuts');
      const value={name,target:selectedPath,visible:true};
      return persist(existing?entries.map(app=>app.name===name?value:app):[...entries,value],expected);
    },
    remove(name,expected) {
      if(typeof name!=='string'||!entries.some(app=>app.name===name&&app.visible))throw badInput('Choose a current launcher shortcut');
      return persist(entries.map(app=>app.name===name?{...app,visible:false}:app),expected);
    },
  };
}
module.exports={DEFAULT_APPS,allowedAppPath,discoverApplications,createAppStore};
