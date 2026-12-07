// Build-time preparation only; contains generic action speech, never user data.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),Module=require('node:module');
const root=path.join(__dirname,'..');require('../electron/live-env.cjs').loadLiveEnv(root);
global.window={orvixDesktop:{createLiveToken:require('../electron/live-auth.cjs').createLiveToken}};
function load(file){const m=new Module(__filename,module);m.paths=module.paths;m._compile(require('esbuild').buildSync({entryPoints:[path.join(root,'src',file)],bundle:true,platform:'node',format:'cjs',write:false,logLevel:'silent'}).outputFiles[0].text,__filename);return m.exports;}
const {FastProgressVoice,validProgress}=load('fastProgressVoice.ts');
const {acknowledgmentMatchesContext,toolAcknowledgment}=load('fastToolAcknowledgment.ts');
const {FastNarrator}=load('fastNarrator.ts');
const {divisionWeatherLocations,weatherLocation}=load('fastWeather.ts');
const manifestFile=path.join(root,'src/fastAckClips.manifest.json');
const assetDirectory=path.join(root,'public/audio/ack');
fs.mkdirSync(assetDirectory,{recursive:true});
const manifest=fs.existsSync(manifestFile)?JSON.parse(fs.readFileSync(manifestFile,'utf8')):{version:1,acks:{}};
manifest.version=1;manifest.acks??={};
const bank=manifest.acks;
function saveClip(key,text,audio){
  const previous=bank[key];
  const files=audio.map(chunk=>{
    const hash=crypto.createHash('sha1').update(chunk).digest('hex').slice(0,12);
    const file=`ack-${hash}.b64`;
    const target=path.join(assetDirectory,file);
    if(!fs.existsSync(target))fs.writeFileSync(target,chunk);
    return file;
  });
  bank[key]={text,files};
  fs.writeFileSync(manifestFile,`${JSON.stringify(manifest,null,2)}\n`);
  for(const old of previous?.files??[])if(!files.includes(old))fs.rmSync(path.join(assetDirectory,old),{force:true});
}
const operations=[
  {name:'web_search'},{name:'read_web_page'},{name:'browser_observe'},
  ...['search','pause','play','select','open','minimize','maximize','restore','focus','close','click','scroll','tab_open','tab_close'].map(action=>({name:['minimize','maximize','restore','focus'].includes(action)?'manage_window':'browser_act',action})),
  {name:'open_local_file'},{name:'open_in_explorer'},{name:'position_window'},
  {name:'desktop_act',action:'launch'},{name:'desktop_act',action:'type'},
  {name:'manage_clipboard',action:'read'},{name:'manage_clipboard',action:'write'},
  {name:'system_control',action:'volume_get'},{name:'system_control',action:'volume_set'},{name:'system_control',action:'brightness_set'},{name:'system_control',action:'open_settings'},{name:'system_control',action:'system_vitals'},{name:'system_control',action:'media_play_pause'},
  {name:'delegate_background_task'},
  {name:'list_directory'},{name:'read_file'},{name:'write_file'},{name:'get_weather'},{name:'unknown'}
];
const weatherOperations=divisionWeatherLocations.map(place=>({name:'get_weather',subject:place.query}));
const recoveryOperations=['minimize','maximize','restore','close','focus','unknown'].map(action=>({stage:'tool',goal:'Retry the failed window action',recovery:'window_retry',operation:{name:'manage_window',action}}));
const selected=process.argv.includes('--weather')?weatherOperations:[...operations,...weatherOperations];
const corruptKeys=new Set(['Okay, preparing the text.','আচ্ছা, আবার চেষ্টা করি।','Okay, trying that action again.','আচ্ছা, পরের কাজটা করি।','হুম, ফাইলটা পড়ে দেখি।']);
const rebuildMismatched=process.argv.includes('--repair');
const jobs=['bn','en'].flatMap(language=>[...selected.map(operation=>({stage:'tool',goal:'Describe only the next action',operation})),...(process.argv.includes('--weather')?[]:recoveryOperations)].map(context=>({language,context,key:toolAcknowledgment(context,language)}))).filter((item,idx,arr)=>arr.findIndex(other=>other.key===item.key)===idx).filter(j=>!bank[j.key]||!acknowledgmentMatchesContext(bank[j.key].text,j.context)||(rebuildMismatched&&corruptKeys.has(j.key)&&bank[j.key].text!==j.key)||j.context.operation.subject&&weatherLocation(bank[j.key].text)?.key!==weatherLocation(j.context.operation.subject)?.key);
let index=0,failures=0;
async function worker(){
  const n=new FastNarrator(),v=new FastProgressVoice();
  try {
    while(index<jobs.length){
      const j=jobs[index++];let done=false;
      for(let attempt=0;attempt<4&&!done;attempt++)try{
        n.close();v.close();
        const r=attempt<2
          ? {text:j.key,audio:await n.render(j.key,j.language,new AbortController().signal,{retry:false,timeoutMs:15000})}
          : await v.generate({...j.context,acceptCompleteLength:true},j.language,new AbortController().signal,15000);
        if(!validProgress(r.text)||!r.audio.length)throw Error('Invalid clip');
        if(!acknowledgmentMatchesContext(r.text,j.context))throw Error(`Contradictory clip generated: ${r.text}`);
        if(j.context.operation?.name==='browser_act'&&j.context.operation.action==='tab_open'&&!/\bpage\b|\btab\b|\bopen\b|পেজ|ট্যাব|খুল/i.test(r.text))throw Error(`Imprecise tab_open clip: ${r.text}`);
        if(j.context.operation?.name==='browser_act'&&j.context.operation.action==='tab_close'&&!/\btab\b|ট্যাব/i.test(r.text))throw Error(`Imprecise tab_close clip: ${r.text}`);
        if(j.context.recovery&&!/again|retry|আবার|চেষ্টা/i.test(r.text))throw Error(`Imprecise recovery clip: ${r.text}`);
        const place=weatherLocation(j.context.operation.subject||'');
        if(place&&weatherLocation(r.text)?.key!==place.key)throw Error('Weather clip omitted its city');
        if(place&&r.text.trim().split(/\s+/).length>6)throw Error('Weather clip exceeds six words');
        const pcm=Buffer.concat(r.audio.map(c=>Buffer.from(c,'base64')));let first=0,last=pcm.length;
        while(first+1<last&&Math.abs(pcm.readInt16LE(first))<=33)first+=2;
        while(last>first+2&&Math.abs(pcm.readInt16LE(last-2))<=33)last-=2;
        if(last-first<2400)throw Error('Silent clip');
        saveClip(j.key,r.text,[pcm.subarray(Math.max(0,first-480),Math.min(pcm.length,last+480)).toString('base64')]);
        console.log(j.language,j.context.operation.name,j.context.operation.action||'',r.text);done=true;
      }catch(e){n.close();v.close();console.log('retry',j.language,j.context.operation.name,e.message);}
      if(!done)failures++;
    }
  }finally{n.close();v.close();}
}
Promise.all([worker(),worker()]).then(()=>{console.log('Prepared',Object.keys(bank).length,'clips; failures',failures);if(failures)process.exitCode=1;});
