const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),Module=require('node:module');
function load(file){const code=require('esbuild').buildSync({entryPoints:[path.join(__dirname,'../src',file)],bundle:true,platform:'node',format:'cjs',write:false,external:['@google/genai'],logLevel:'silent'}).outputFiles[0].text;const m=new Module(__filename,module);m.paths=module.paths;m._compile(code,__filename);return m.exports;}
const {SimpleFastVoiceSession}=load('simpleFastVoice.ts'),{routeFastRequest}=load('fastLatency.ts'),{screenSharingCommand}=load('screenSharingCommands.ts'),{modelCatalogs,knownFirstRead}=load('simpleFastResearch.ts');
test('research phrasing keeps an explicit English answer language',()=>{const {conversationLanguage}=load('fastConversation.ts');assert.equal(conversationLanguage('Compare one documented intended use from each in two English sentences.','bn'),'en');assert.equal(conversationLanguage('Explain function calling in one English sentence.','bn'),'en');assert.equal(conversationLanguage('Do not explain in English.','bn'),'bn');assert.equal(conversationLanguage('Tell me about English literature.','bn'),'bn');});
test('explicit supplied-page reads ignore unrelated search restrictions but respect read negation',t=>{const google=modelCatalogs.Google,openai=modelCatalogs.OpenAI;const prompt=`Read ${google} and ${openai} one at a time. Compare one documented capability from each source. Do not search other pages.`;assert.deepEqual(knownFirstRead(prompt,['Google','OpenAI']),{name:'read_web_page',args:{url:google}});assert.equal(knownFirstRead(`Do not read ${google}`,['Google']),undefined);assert.equal(knownFirstRead('Do not search for the latest Google models',['Google']),undefined);const f=fixture(t);f.voice.beginTask(prompt);assert.deepEqual(f.voice.firstOperation,{name:'read_web_page',args:{url:google}});assert.deepEqual(f.voice.directReadSources,[google,openai]);assert.deepEqual(f.voice.missingRequestedSources(),[google,openai]);});
function fixture(t){
  const played=[],logs=[],sent=[];let mic,activity,cutoffs=0;
  global.window={orvixDesktop:{logLive:(kind,message,details)=>logs.push({message,details}),cancelFastTask(){},getFastSettings:async()=>({desktopEnabled:true})},speechSynthesis:{cancel(){}}};
  const voice=new SimpleFastVoiceSession([],{onStatus(){},onTranscript(){}});
  voice.stopped=false;voice.session={sendClientContent:x=>sent.push(x),sendRealtimeInput:x=>sent.push(x),sendToolResponse:x=>sent.push(x),close(){}};
  voice.audioEngine={hasPlayback:false,playAudio:chunk=>{played.push(chunk);return Date.now();},clearPlayback:()=>cutoffs++,close(){},enableMicrophone:async(c,a)=>{mic=c;activity=a;}};
  voice.progressVoice={close(){}};voice.narrator={close(){},render:async()=>{throw Error('Unexpected voice regeneration');}};
  voice.kick=()=>{};t.after(()=>voice.stop());
  return {voice,played,logs,sent,get activity(){return activity;},get cutoffs(){return cutoffs;}};
}
const audio=(text='The window is minimized.',done=false)=>({serverContent:{outputTranscription:{text},modelTurn:{parts:[{inlineData:{mimeType:'audio/pcm;rate=24000',data:'PCM'}}]},turnComplete:done}});
function observed(v,options={}){v.beginTask(options.text||'Minimize Notepad');v.receipts=[{name:'manage_window',args:{action:'minimize'},result:{status:'ok',stepCheck:{verified:true,approval:false},...options.result}}];v.resultSubmittedAt=Date.now();v.taskAckPending=false;}
test('verified single PC result starts audio before provider turnComplete',t=>{const f=fixture(t);observed(f.voice);const start=Date.now();f.voice.receive(audio());assert.deepEqual(f.played,['PCM']);assert.ok(Date.now()-start<100);assert.equal(f.voice.turnComplete,false);assert.equal(f.voice.turnAudio.length,0);assert.ok(f.logs.some(l=>l.message.includes('streaming enabled')));f.voice.receive(audio('Done.',true));assert.equal(f.played.length,2);});
test('page-backed research plays original PCM before turnComplete without a second narrator',t=>{const f=fixture(t);f.voice.beginTask('Search latest Gemini models');f.voice.receipts=[{name:'read_web_page',args:{url:'https://ai.google.dev/gemini-api/docs/models'},result:{status:'ok',source:'direct_page',content:'Gemini 3.8 Flash is a model.',stepCheck:{verified:true}}}];f.voice.resultSubmittedAt=Date.now();f.voice.receive(audio('Gemini 3.8 Flash is listed.'));assert.deepEqual(f.played,['PCM']);assert.equal(f.voice.turnComplete,false);assert.equal(f.voice.turnAudio.length,0);});
test('generationComplete releases buffered comparison audio for evidence review before playback-gated turnComplete',t=>{const f=fixture(t);f.voice.beginTask('Compare the documented capabilities of Google and OpenAI');f.voice.modelResearchTurn=true;f.voice.receipts=[{name:'read_web_page',args:{url:'https://ai.google.dev/gemini-api/docs/models'},result:{status:'ok',source:'direct_page',content:'Google Gemini model capabilities.',stepCheck:{verified:true}}},{name:'read_web_page',args:{url:'https://developers.openai.com/api/docs/models'},result:{status:'ok',source:'direct_page',content:'OpenAI model capabilities.',stepCheck:{verified:true}}}];f.voice.resultSubmittedAt=Date.now();f.voice.serverBusy=true;f.voice.awaitingResultContent=true;f.voice.receive(audio('Google documents one capability and OpenAI documents another.'));assert.equal(f.voice.turnAudio.length,1);assert.equal(f.voice.serverBusy,true);f.voice.receive({serverContent:{generationComplete:true}});assert.equal(f.voice.turnComplete,true);assert.equal(f.voice.serverBusy,false);assert.equal(f.voice.awaitingResultContent,false);assert.equal(f.voice.providerAwaitingTurnComplete,true);assert.equal(f.voice.turnAudio.length,1);assert.equal(f.voice.turnText,'Google documents one capability and OpenAI documents another.');assert.ok(f.logs.some(l=>l.message.endsWith('Provider generation finished')&&l.details.bufferedAudioChunks===1));assert.ok(f.logs.some(l=>l.message.endsWith('Provider response finished')&&l.details.completionSignal==='generation_complete'));f.voice.receive({serverContent:{turnComplete:true,interactionStatus:'IDLE'}});assert.equal(f.voice.providerAwaitingTurnComplete,false);});
test('typed followup waits for the old terminal boundary after interruption and cannot be failed by the old turn',t=>{const f=fixture(t);f.voice.beginTask('Previous generated answer');f.voice.taskActive=false;f.voice.serverBusy=false;f.voice.providerAwaitingTurnComplete=true;const next='Read https://ai.google.dev/gemini-api/docs/models';f.voice.sendText(next);assert.equal(f.voice.pendingTyped,next);assert.equal(f.voice.taskActive,false);assert.equal(f.sent.filter(m=>m.turns?.[0]?.parts?.[0]?.text||m.text).length,1);f.voice.receive({serverContent:{interrupted:true}});assert.equal(f.voice.taskActive,false);assert.equal(f.voice.pendingTyped,next);assert.equal(f.voice.discardUntilBoundary,true);f.voice.receive({serverContent:{turnComplete:true}});assert.equal(f.voice.taskText,next);assert.equal(f.voice.taskActive,true);assert.equal(f.voice.serverBusy,true);assert.equal(f.voice.pendingTyped,undefined);assert.equal(f.voice.providerAwaitingTurnComplete,false);assert.equal(f.voice.responseInterrupted,false);});
test('controller plan continuation replaces an incomplete generated answer without failing the task',async t=>{const f=fixture(t);f.voice.beginTask('Compare two documented model pages');f.voice.taskAckPending=false;f.voice.plan=[{index:1,text:'Read the Google page',route:'lookup',tools:['read_web_page']},{index:2,text:'Read the OpenAI page',route:'lookup',tools:['read_web_page']}];f.voice.turnComplete=true;f.voice.serverBusy=false;f.voice.providerAwaitingTurnComplete=true;f.voice.waitForPlayback=async()=>{};f.voice.session.sendClientContent=message=>{f.sent.push(message);f.voice.receive({serverContent:{interrupted:true}});};await f.voice.pump();assert.equal(f.sent.length,1);assert.equal(f.voice.controllerRestart.interrupted,true);assert.equal(f.voice.responseInterrupted,false);assert.equal(f.voice.turnComplete,false);assert.equal(f.voice.providerAwaitingTurnComplete,false);assert.equal(f.voice.serverBusy,true);assert.ok(f.logs.some(l=>l.message.endsWith('Plan incomplete before report')&&l.details.replacingGeneratedTurn===true));});
test('turnComplete with IN_PROGRESS still waits for additional model work',t=>{const f=fixture(t);f.voice.beginTask('Compare documented capabilities');f.voice.serverBusy=true;f.voice.receive({serverContent:{turnComplete:true,interactionStatus:'IN_PROGRESS'}});assert.equal(f.voice.turnComplete,false);assert.equal(f.voice.serverBusy,true);});
test('search excerpts and unsupported model names cannot enable page-backed streaming',t=>{const f=fixture(t);f.voice.beginTask('Search latest Gemini models');f.voice.modelResearchTurn=true;f.voice.resultSubmittedAt=Date.now();f.voice.receipts=[{name:'web_search',args:{query:'Gemini'},result:{status:'ok',results:[],stepCheck:{verified:true}}}];f.voice.receive(audio('Gemini 99 is here.'));assert.equal(f.played.length,0);f.voice.receipts=[{name:'read_web_page',args:{url:modelCatalogs.Google},result:{status:'ok',source:'direct_page',content:'Gemini 3.8 Flash.',stepCheck:{verified:true}}}];f.voice.receive(audio('Gemini 99 Ultra is available.'));assert.equal(f.played.length,0);});
test('search reply streams original PCM while the written report preserves its source limitation',t=>{const f=fixture(t);f.voice.beginTask('Search solar panels');f.voice.language='en';f.voice.receipts=[{name:'web_search',args:{query:'solar'},result:{status:'ok',results:[{snippet:'Solar panels convert sunlight.'}],stepCheck:{verified:true}}}];f.voice.resultSubmittedAt=Date.now();f.voice.receive(audio('Solar panels convert sunlight.'));assert.deepEqual(f.played,['PCM']);assert.ok(f.voice.streamDisplayText().startsWith(f.voice.searchEvidenceQualifier()));assert.equal(f.voice.turnAudio.length,0);assert.equal(f.voice.turnComplete,false);});
test('page-backed research retains audio that arrived before its transcript',t=>{const f=fixture(t);f.voice.beginTask('Search latest Gemini models');f.voice.modelResearchTurn=true;f.voice.resultSubmittedAt=Date.now();f.voice.receipts=[{name:'read_web_page',args:{url:modelCatalogs.Google},result:{status:'ok',source:'direct_page',content:'Gemini 3.8 Flash.',stepCheck:{verified:true}}}];const packet=audio();delete packet.serverContent.outputTranscription;f.voice.receive(packet);assert.equal(f.played.length,0);f.voice.receive(audio('Gemini 3.8 Flash is listed.'));assert.deepEqual(f.played,['PCM','PCM']);assert.equal(f.voice.turnAudio.length,0);});
test('missing-evidence search report streams without regenerating its final speech',async t=>{const f=fixture(t);f.voice.beginTask('Search Florian BD');f.voice.language='en';f.voice.receipts=[{name:'web_search',args:{query:'Florian BD'},result:{status:'ok',results:[{url:'https://example.com',snippet:'Unrelated'}],stepCheck:{verified:true}}}];f.voice.resultSubmittedAt=Date.now();f.voice.receive(audio('Evidence is missing to report a sourced fact about Florian BD.',true));assert.deepEqual(f.played,['PCM']);await f.voice.report();assert.equal(f.played.length,1);assert.ok(f.logs.some(e=>e.message.endsWith('Report delivered')&&e.details.renderer==='live_stream'));});
test('source-prefaced missing-evidence report uses its original voice',async t=>{const f=fixture(t);f.voice.beginTask('Search Florian BD');f.voice.language='en';f.voice.receipts=[{name:'web_search',args:{query:'Florian BD'},result:{status:'ok',results:[{url:'https://example.com',snippet:'Unrelated'}],stepCheck:{verified:true}}}];f.voice.resultSubmittedAt=Date.now();f.voice.receive(audio('Based on the search results, sufficient evidence about a public entity named Florian BD is missing.',true));assert.deepEqual(f.played,['PCM']);await f.voice.report();assert.equal(f.played.length,1);});
test('missing sourced facts phrased as no significant evidence avoid a second renderer',async t=>{const f=fixture(t);f.voice.beginTask('Search Florian BD');f.voice.language='en';f.voice.receipts=[{name:'web_search',args:{query:'Florian BD'},result:{status:'ok',results:[{url:'https://example.com',snippet:'Unrelated'}],stepCheck:{verified:true}}}];f.voice.resultSubmittedAt=Date.now();f.voice.receive(audio('Based on the online search results, there is no significant evidence or sourced facts available regarding an entity known as Florian BD.',true));assert.deepEqual(f.played,['PCM']);await f.voice.report();assert.equal(f.played.length,1);});
test('failed uncertain or approval-required results never enable early completion speech',t=>{const f=fixture(t);for(const result of [{stepCheck:{verified:false}},{completionUnknown:true},{stepCheck:{verified:true,approval:true}}]){observed(f.voice,{result});f.voice.receive(audio());assert.equal(f.voice.streamConversation,false);}assert.equal(f.played.length,0);});
test('research and dependent tasks preserve their existing evidence and work gates',t=>{const f=fixture(t);for(const text of ['Minimize Notepad then open Chrome','Search latest model information','Compare these browsers']){observed(f.voice,{text});f.voice.receive(audio());assert.equal(f.played.length,0);}observed(f.voice);f.voice.modelResearchTurn=true;f.voice.receive(audio());assert.equal(f.played.length,0);});
test('speech does not overlap an acknowledgment already playing',t=>{const f=fixture(t);observed(f.voice);f.voice.speaking=true;f.voice.receive(audio());assert.equal(f.played.length,0);});
test('later tool proposal does not automatically cut scheduled speech',t=>{const f=fixture(t);observed(f.voice);f.voice.receive(audio());f.voice.receive({toolCall:{functionCalls:[{id:'next',name:'desktop_observe',args:{}}]}});assert.equal(f.cutoffs,0);assert.equal(f.voice.calls.length,1);});
test('microphone activity during a response cannot rewrite that turn timing',async t=>{const f=fixture(t);await f.voice.enableMicrophone();f.activity('start');f.activity('end');f.voice.beginTask('Hello',true);const start=f.voice.speechStartedAt,end=f.voice.speechEndedAt;assert.ok(start);assert.ok(end);f.voice.receive(audio('Hello.'));f.activity('start');f.activity('end');assert.equal(f.voice.speechStartedAt,start);assert.equal(f.voice.speechEndedAt,end);f.voice.receive({serverContent:{turnComplete:true}});const log=f.logs.find(l=>l.message.endsWith('Provider response finished'));assert.ok(log.details.speechEndToFirstAudioMs>=0);});
test('screen-sharing phrase invokes local picker callback without a generated refusal',t=>{const f=fixture(t);let selected;f.voice.callbacks.onScreenSharingCommand=text=>{selected=screenSharingCommand(text);return !!selected;};f.voice.receive({serverContent:{inputTranscription:{text:'Screen sharing turn kar do.',finished:true},...audio('I cannot share your screen.').serverContent}});assert.equal(selected,'start');assert.equal(f.played.length,0);assert.equal(f.voice.taskActive,false);});
test('capability explanation streams while actual screen and browser commands remain work',()=>{assert.equal(routeFastRequest('Can you control my browser?'),'conversation');assert.equal(routeFastRequest('Open my browser'),'action');assert.equal(routeFastRequest('What is on my screen?'),'lookup');assert.equal(screenSharingCommand('Do not turn on screen sharing'),null);});
test('microphone activity during a reply does not inject redundant context turns',async t=>{const f=fixture(t);await f.voice.enableMicrophone();f.activity('start');assert.equal(f.sent.length,0);f.activity('end');f.voice.beginTask('Hello',true);const before=f.sent.length;for(let i=0;i<4;i++){f.activity('start');f.activity('end');}assert.equal(f.sent.length,before);});
test('later microphone transcript owns its tool instead of inheriting Hello',async t=>{const f=fixture(t);f.voice.beginTask('Hello',true);const old=f.voice.turnId;f.voice.receive({serverContent:{inputTranscription:{text:'GPT latest model',finished:true}},toolCall:{functionCalls:[{id:'gpt-search',name:'web_search',args:{query:'GPT latest official'}}]}});await new Promise(r=>setTimeout(r,30));assert.equal(f.voice.taskText,'GPT latest model');assert.notEqual(f.voice.turnId,old);assert.equal(f.voice.route,'lookup');assert.equal(f.voice.calls[0].id,'gpt-search');assert.equal(f.cutoffs,1);});
test('finalized user barge-in interrupts old playback and binds its own tool',async t=>{const f=fixture(t);f.voice.beginTask('Hello',true);f.voice.audioEngine.hasPlayback=true;f.voice.receive({serverContent:{inputTranscription:{text:'Find Google models',finished:true}},toolCall:{functionCalls:[{id:'google-search',name:'web_search',args:{query:'Google models'}}]}});await new Promise(r=>setTimeout(r,20));assert.equal(f.voice.taskText,'Find Google models');assert.equal(f.voice.calls[0].id,'google-search');assert.equal(f.cutoffs,1);});
test('Stop discards a deferred microphone request and its tools',async t=>{const f=fixture(t);f.voice.beginTask('Hello',true);f.voice.speaking=true;f.voice.receive({serverContent:{inputTranscription:{text:'Search something',finished:true}},toolCall:{functionCalls:[{id:'stale',name:'web_search',args:{query:'something'}}]}});f.voice.stop();await new Promise(r=>setTimeout(r,30));assert.equal(f.voice.calls.length,0);assert.equal(f.voice.taskActive,false);});
test('stalled response reconnects once using retained receipts without executor replay',async t=>{const f=fixture(t);observed(f.voice);const receipts=f.voice.receipts;let reconnects=0;f.voice.serverBusy=true;f.voice.recoverConnection=async()=>{reconnects++;f.voice.serverBusy=true;};await f.voice.recoverStalledResponse();assert.equal(reconnects,1);assert.equal(f.voice.receipts,receipts);assert.equal(f.voice.responseRecoveries,1);assert.equal(f.voice.calls.length,0);assert.equal(f.cutoffs,0);let reported=false;f.voice.report=async()=>{reported=true;assert.equal(f.voice.responseInterrupted,true);assert.equal(f.voice.receipts,receipts);};await f.voice.recoverStalledResponse();assert.equal(reconnects,1);assert.equal(reported,true);assert.equal(f.voice.stopped,true);});
test('watchdog never cuts playing audio or reconnects during execution',async t=>{const f=fixture(t);observed(f.voice);f.voice.serverBusy=true;let recoveries=0;f.voice.recoverConnection=async()=>recoveries++;f.voice.speaking=true;await f.voice.recoverStalledResponse();assert.equal(recoveries,0);f.voice.speaking=false;f.voice.activeOperations.set('running',{call:{name:'manage_window'}});await f.voice.recoverStalledResponse();assert.equal(recoveries,0);assert.equal(f.cutoffs,0);});
test('incoming microphone fragments cannot postpone the provider watchdog',t=>{const f=fixture(t);f.voice.beginTask('Hello');f.voice.serverBusy=true;f.voice.armSilenceNotice();const start=f.voice.responseStartedAt,progress=f.voice.lastProviderProgressAt;f.voice.receive({serverContent:{inputTranscription:{text:'GPT',finished:false}}});assert.equal(f.voice.responseStartedAt,start);assert.equal(f.voice.lastProviderProgressAt,progress);});
test('provider interruption retains old work until the replacement transcript is finalized',t=>{const f=fixture(t);f.voice.beginTask('Hello');const lifecycle=f.voice.lifecycle;f.voice.serverBusy=true;f.voice.receive({serverContent:{interrupted:true,inputTranscription:{text:'Search',finished:false}}});assert.equal(f.voice.serverBusy,true);assert.equal(f.voice.taskActive,true);assert.equal(f.voice.lifecycle,lifecycle);assert.equal(f.voice.inputText,'Search');assert.equal(f.cutoffs,1);});
test('deferred microphone input still uses the existing local screen-sharing handler',async t=>{const f=fixture(t);f.voice.beginTask('Hello',true);let handled=0;f.voice.callbacks.onScreenSharingCommand=text=>{handled++;return screenSharingCommand(text)==='start';};f.voice.receive({serverContent:{inputTranscription:{text:'Screen sharing turn kar do.',finished:true}},toolCall:{functionCalls:[{id:'wrong-search',name:'web_search',args:{query:'screen sharing'}}]}});await new Promise(r=>setTimeout(r,30));assert.equal(handled,1);assert.equal(f.voice.calls.length,0);assert.equal(f.cutoffs,1);});
test('empty trailing generationComplete and turnComplete after early submitResults never finish the turn before the real answer',t=>{
  const f=fixture(t);f.voice.beginTask('Search solar cells');
  f.voice.receipts=[{name:'web_search',args:{query:'solar cells'},result:{status:'ok',results:[{snippet:'Solar cells convert sunlight.'}],stepCheck:{verified:true}}}];
  f.voice.resultSubmittedAt=Date.now();f.voice.serverBusy=true;f.voice.awaitingResultContent=true;
  f.voice.receive({serverContent:{generationComplete:true}});
  f.voice.receive({serverContent:{turnComplete:true}});
  assert.equal(f.voice.turnComplete,false);assert.equal(f.voice.serverBusy,true);assert.equal(f.voice.awaitingResultContent,true);
  f.voice.receive(audio('Solar cells convert sunlight into electricity.',true));
  assert.equal(f.voice.turnComplete,true);assert.equal(f.voice.serverBusy,false);assert.deepEqual(f.played,['PCM']);
});
// A direct answer has no receipts to ground, so holding its audio buys no
// verification — it only makes the user listen after the text has finished.
test('a reply that never used a tool speaks as it arrives instead of buffering to the end',t=>{
  const f=fixture(t);
  f.voice.beginTask('দশম শ্রেণির পদার্থবিজ্ঞান বইয়ের সপ্তম অধ্যায়ে কী আছে?');
  assert.equal(f.voice.route,'lookup');
  assert.equal(f.voice.receipts.length,0);
  f.voice.receive(audio('অধ্যায়টি তরঙ্গ ও শব্দ নিয়ে।'));
  assert.equal(f.voice.streamConversation,true,'a tool-free reply streams without waiting for a receipt');
  assert.deepEqual(f.played,['PCM'],'its audio plays as it arrives');
  assert.equal(f.voice.turnAudio.length,0,'nothing is held back for a later report');
  assert.ok(f.logs.some(l=>l.message.endsWith('Direct reply streaming enabled')));
  f.voice.receive(audio('শব্দের প্রতিফলনও এখানে আছে।',true));
  assert.equal(f.played.length,2);
  assert.equal(f.voice.turnComplete,true);
});
test('a request with unread sources still buffers speech until the evidence exists',t=>{
  const f=fixture(t);
  f.voice.beginTask('প্রথমে https://example.com/ পড়ো, তারপর বলো ওখানে কী আছে।');
  assert.ok(f.voice.missingRequestedSources().length>0);
  f.voice.receive(audio('পেজটি পড়া হয়েছে।'));
  assert.equal(f.voice.streamConversation,false,'unread sources must not speak before they are read');
  assert.equal(f.played.length,0);
  assert.equal(f.voice.turnAudio.length,1,'the audio stays buffered until the source is read');
});
// A bridge that never answers used to hold the whole batch open, so the model
// never received any result and the turn died in silence.
test('a tool that never answers is bounded by its budget instead of stalling the turn',async t=>{
  const f=fixture(t);
  f.voice.beginTask('Search the NCTB physics chapter list');
  f.voice.toolBudget=()=>15;
  f.voice.dispatch=()=>new Promise(()=>{});
  const receipt=await f.voice.runTool({id:'slow',name:'web_search',args:{query:'nctb physics chapters'}});
  assert.equal(receipt.result.status,'timeout');
  assert.equal(receipt.result.dispatched,true);
  assert.equal(receipt.result.budgetMs,15);
  assert.ok(f.logs.some(l=>l.message.endsWith('Tool budget exhausted')));
  assert.equal(f.voice.timedOutToolKeys.size,1);
  const repeated=await f.voice.runTool({id:'slow-again',name:'web_search',args:{query:'nctb physics chapters'}});
  assert.equal(repeated.result.status,'blocked','the same hung call is not retried');
});
// The interaction boundary can go missing. A queued tool call is still live work.
test('a queued tool runs even when the previous generation never reported a boundary',async t=>{
  const f=fixture(t);
  f.voice.beginTask('Search solar panels');
  f.voice.dispatch=async()=>({status:'ok',results:[{title:'Solar',url:'https://example.com',snippet:'Solar panels convert sunlight.'}]});
  f.voice.receive({toolCall:{functionCalls:[{id:'c1',name:'web_search',args:{query:'solar panels'}}]}});
  assert.equal(f.voice.calls.length,1);
  f.voice.providerAwaitingTurnComplete=true;
  f.voice.serverBusy=false;
  await f.voice.pump();
  assert.equal(f.voice.calls.length,0,'the queued call is not stranded behind the missing boundary');
  assert.equal(f.voice.receipts.length,1);
});
// Two generations in one turn must not concatenate into one doubling paragraph.
test('a restarted generation begins its own caption segment instead of repeating the answer',t=>{
  const f=fixture(t);
  f.voice.beginTask('দশম শ্রেণির পদার্থবিজ্ঞান বইয়ের সপ্তম অধ্যায়ে কী আছে?');
  f.voice.receive(audio('অধ্যায়টির নাম তরঙ্গ ও শব্দ। এই অধ্যায়ে তরঙ্গের ধারণা ও শব্দের বিস্তার নিয়ে আলোচনা করা হয়েছে।'));
  assert.ok(f.voice.speechCaptionText.length>40);
  f.voice.providerAwaitingTurnComplete=true;
  f.voice.receive(audio('অধ্যায়টির নাম তরঙ্গ ও শব্দ।'));
  assert.ok(f.logs.some(l=>l.message.endsWith('Provider generation restarted')));
  assert.equal(f.voice.speechCaptionText,'অধ্যায়টির নাম তরঙ্গ ও শব্দ।','the caption restarts rather than doubling');
  assert.equal(f.voice.providerAwaitingTurnComplete,false);
});
test('playback reports drained after real silence, not between streamed chunks',async t=>{
  const {AudioEngine}=load('audioEngine.ts');
  const engine=new AudioEngine(),sources=[];
  let drained=0;
  engine.context={state:'running',currentTime:0,destination:{connect(){}},
    createBuffer:(channels,count,rate)=>{const data=new Float32Array(count);return {duration:count/rate,sampleRate:rate,getChannelData:()=>data};},
    createBufferSource:()=>{const source={buffer:null,connect(){},start(){},onended:null};sources.push(source);return source;},
    createAnalyser:()=>({fftSize:0,smoothingTimeConstant:0,connect(){}}),
    createGain:()=>({gain:{value:0},connect(){}})};
  engine.playbackLeadSeconds=0;
  engine.onPlaybackDrained=()=>{drained++;};
  const pcm=Buffer.alloc(9600).toString('base64');
  engine.playAudio(pcm);
  sources[0].onended();
  await new Promise(resolve=>setTimeout(resolve,150));
  engine.playAudio(pcm);
  await new Promise(resolve=>setTimeout(resolve,500));
  assert.equal(drained,0,'a chunk gap is not a drained queue');
  sources[1].onended();
  await new Promise(resolve=>setTimeout(resolve,600));
  assert.equal(drained,1,'real silence still reports drained once');
});
// Romanized school-book phrasing used to fall through to small talk, so no
// textbook tool was ever queued and the user got an acknowledgment only.
test('romanized textbook references route to a lookup instead of conversation',()=>{
  const {routeFastRequest:route}=load('fastLatency.ts');
  assert.equal(route('physics boi class 10 7th chapter e ki ase?'),'lookup');
  assert.equal(route('physics boi 7th chapter'),'lookup');
  assert.equal(route('nctb class 9-10 physics'),'lookup');
  assert.equal(route('class 10 physics chapter 7'),'lookup');
  assert.equal(route('hello how are you'),'conversation','plain small talk stays conversational');
  assert.equal(route('explain photosynthesis in one sentence'),'conversation');
  assert.equal(route('open the physics book'),'action','an explicit open verb wins over the book noun');
});
// Closing on an announcement is what leaves the user in silence: no report, no
// audio, and the real answer discarded as "late".
test('a promise-only generation defers settlement instead of closing the turn',async t=>{
  const f=fixture(t);
  f.voice.beginTask('physics boi class 10 7th chapter e ki ase?');
  f.voice.receive(audio('আমি আপনার জন্য সপ্তম অধ্যায়ের তথ্যগুলো দেখে নিচ্ছি।'));
  assert.equal(f.voice.receipts.length,0);
  await f.voice.armGenerationSettlement(5);
  await new Promise(resolve=>setTimeout(resolve,60));
  assert.ok(f.logs.some(l=>l.message.endsWith('Promise-only generation deferred')),'the announcement does not settle the turn');
  assert.equal(f.voice.taskActive,true,'the turn stays open for the tool call behind it');
  assert.equal(f.voice.settlementDefers,1);
});
// The tool call behind a closed announcement must be honoured, not cancelled.
test('a tool call arriving just after a promise-only close reopens the turn',async t=>{
  const f=fixture(t);
  f.voice.beginTask('physics boi class 10 7th chapter e ki ase?');
  f.voice.dispatch=async()=>({status:'ok',results:[{title:'অধ্যায় ৭',url:'https://example.com/p7',snippet:'তরঙ্গ ও শব্দ'}]});
  f.voice.taskActive=false; f.voice.turnComplete=true; f.voice.promiseOnlyCloseAt=Date.now();
  f.voice.receive({toolCall:{functionCalls:[{id:'c7',name:'search_class10_textbook',args:{query:'তরঙ্গ'}}]}});
  assert.equal(f.voice.taskActive,true,'the late tool call reopens the turn');
  assert.equal(f.voice.calls.length,1,'its call is queued rather than cancelled');
  assert.ok(f.logs.some(l=>l.message.endsWith('Promise-only turn reopened')));
  assert.ok(!f.logs.some(l=>l.message.endsWith('Late response ignored')),'the real work is not discarded');
});
// Submitted results with no provider reply used to end in total silence.
test('submitted tool results with no provider reply still produce a report',async t=>{
  const f=fixture(t);
  let reports=0;
  f.voice.beginTask('physics boi class 10 7th chapter e ki ase?');
  f.voice.receipts.push({id:'r1',name:'search_class10_textbook',args:{query:'তরঙ্গ'},result:{status:'ok',results:[{title:'অধ্যায় ৭',page:12,text:'তরঙ্গ ও শব্দ'}]}});
  f.voice.serverBusy=true; f.voice.taskActive=true;
  f.voice.speak=async()=>true; f.voice.persistReport=async()=>{};
  f.voice.report=async()=>{reports++;};
  f.voice.resultWaitMs=5; f.voice.resultRetryMs=5;
  f.voice.armResultDeadline();
  await new Promise(resolve=>setTimeout(resolve,120));
  assert.ok(f.logs.some(l=>l.message.endsWith('Tool results unanswered; requesting the report')),'it asks the provider once');
  assert.equal(f.sent.filter(x=>x?.turns?.length).length>0,true,'a report request reached the session');
  assert.equal(reports,1,'then it delivers the retained work instead of staying silent');
  assert.equal(f.voice.serverBusy,false);
});

