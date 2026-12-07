import { useEffect, useMemo, useRef, useState } from 'react';
import type { TinyAgentListing, TinyAgentRule, TinyPredicate, TinyCondition, TinyAction, TinySchedule, TinyPolicy, TinyPreview, TinyChangeTrigger } from '../desktop';
import { Activity, Bell, Check, ChevronRight, Clock3, Copy, Pause, Play, Plus, Search, ShieldAlert, ShieldCheck, Sparkles, Trash2, X, Workflow } from 'lucide-react';
import { subscribeTinyAgentListing } from '../tinyAgentSubscription';
import { signalNames, numeric, boolean, comparisons, actionNames, defaultSchedule, defaultPolicy, newRow, flatten, describe, describeCondition, templates } from '../tinyAgentCatalog';
import TinyChangeControls, { defaultChangeTrigger, describeChange } from './TinyChangeControls';
import './tiny-agents.css';
import ConstructionLockPanel from './ConstructionLockPanel';
import TinyWorkflowWorkshop from './TinyWorkflowWorkshop';
import TinyIncidentControls from './TinyIncidentControls';
import TinyRuntimeHealth from './TinyRuntimeHealth';
import './tiny-agents-premium.css';
type Editor = { incident?: TinyAgentRule['incident']; district?: TinyAgentRule['district']; trigger?: TinyChangeTrigger; id?: string; name: string; match: 'all' | 'any'; rows: TinyPredicate[]; shape?: TinyCondition; holdSeconds: number; repeatSeconds: number; actions: TinyAction[]; schedule: TinySchedule; policy: TinyPolicy; fireOnApproval: boolean };
function blankEditor(): Editor { return { name: '', match: 'all', rows: [newRow()], holdSeconds: 0, repeatSeconds: 0, actions: [{ type: 'notify', message: '' }], schedule: defaultSchedule(), policy: defaultPolicy(), fireOnApproval: true }; }
function editorInput(e: Editor) {
  let leaf = 0;
  const preserve = (c: TinyCondition): TinyCondition => c.op === 'predicate' ? e.rows[leaf++] : { ...c, children: c.children.map(preserve) };
  return { incident: e.incident, id: e.id, name: e.name, district: e.district, trigger: e.trigger, condition: e.shape ? preserve(e.shape) : { op: e.match, children: e.rows }, actions: e.actions, schedule: e.schedule, policy: e.policy, holdSeconds: e.holdSeconds, repeatSeconds: e.repeatSeconds, fireOnApproval: e.fireOnApproval };
}
function scheduleLabel(s?: TinySchedule) {
  if (!s || s.mode === 'always') return 'Always watching';
  if (s.mode === 'once') return `Once · ${s.at ? new Date(s.at).toLocaleString() : 'Choose date'}`;
  return `${s.mode === 'daily' ? `At ${s.start}` : `${s.start}–${s.end}`} · ${(s.days || []).map(d => ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d]).join(', ')} · ${s.timezone}`;
}
function Preview({ data }: { data: TinyPreview }) {
  return <div className="tiny-preview" aria-label="Condition preview" role="status"><strong>{data.reason}</strong><div className="tiny-preview-meta">{data.nextRunAt && <span>Next eligible time: {new Date(data.nextRunAt).toLocaleString()}</span>}<span>{data.runsToday} runs today</span>{data.result && data.holdRemaining > 0 && <span>Hold: {Math.ceil(data.holdRemaining)}s remaining</span>}{data.deferred && <span>Notification waiting for delivery</span>}</div>{data.watches?.map((w,i) => <div className="tiny-preview-condition" key={i}><span>{w.actual === null ? '?' : w.pending ? '…' : '✓'}</span><div><strong>{signalNames[w.signal]}{w.target ? ' · '+w.target : ''}</strong><small>{w.actual === null ? 'Unavailable or stale' : 'Baseline: '+String(w.baseline)+' · Current: '+String(w.actual)}{w.pending ? ' · Settling: '+Math.ceil(w.settleRemaining*10)/10+'s' : ''}</small></div></div>)}{data.conditions.map((p,i) => <div className={`tiny-preview-condition ${p.result === null ? 'unknown' : p.result ? 'pass' : 'fail'}`} key={i}><span>{p.result === null ? '?' : p.result ? '✓' : '○'}</span><div><strong>{describe(p)}</strong><small>{p.actual !== null ? `Observed: ${typeof p.actual === 'number' ? Math.round(p.actual*10)/10 : String(p.actual)}` : p.reason}</small></div></div>)}</div>;
}
function sameTinyPreview(a: TinyPreview | undefined, b: TinyPreview): boolean {
  if (!a) return false;
  if (
    a.result !== b.result ||
    a.reason !== b.reason ||
    a.holdRemaining !== b.holdRemaining ||
    a.nextRunAt !== b.nextRunAt ||
    a.deferred !== b.deferred ||
    a.runsToday !== b.runsToday ||
    a.focusDay !== b.focusDay
  ) return false;
  const aw = a.watches ?? [];
  const bw = b.watches ?? [];
  if (aw.length !== bw.length) return false;
  for (let i = 0; i < aw.length; i += 1) {
    if (
      aw[i].signal !== bw[i].signal ||
      aw[i].target !== bw[i].target ||
      aw[i].actual !== bw[i].actual ||
      aw[i].baseline !== bw[i].baseline ||
      aw[i].pending !== bw[i].pending ||
      aw[i].settleRemaining !== bw[i].settleRemaining
    ) return false;
  }
  if (a.conditions.length !== b.conditions.length) return false;
  for (let i = 0; i < a.conditions.length; i += 1) {
    if (
      a.conditions[i].actual !== b.conditions[i].actual ||
      a.conditions[i].result !== b.conditions[i].result ||
      a.conditions[i].reason !== b.conditions[i].reason
    ) return false;
  }
  return true;
}

function LiveTinyPreview({ruleId}:{ruleId:string}) {
  const [value,setValue]=useState<TinyPreview>();
  useEffect(()=>{
    let live=true,busy=false,pending=false,countdownTimer:ReturnType<typeof setTimeout>|null=null;
    const clearCountdown=()=>{if(countdownTimer!==null){clearTimeout(countdownTimer);countdownTimer=null;}};
    const scheduleCountdown=(preview?:TinyPreview)=>{
      clearCountdown();
      const needsTick=Boolean(preview&&((preview.holdRemaining>0&&preview.result)||preview.watches?.some(w=>w.pending)));
      if(!live||!needsTick)return;
      countdownTimer=setTimeout(()=>{countdownTimer=null;if(live&&!document.hidden)void refresh();},1000);
    };
    const refresh=async()=>{
      if(document.hidden||busy){pending=true;return;}
      busy=true;
      pending=false;
      try{
        const next=await window.orvixDesktop?.previewTinyAgent(ruleId);
        if(live&&next){
          setValue(previous=>sameTinyPreview(previous,next)?previous:next);
          scheduleCountdown(next);
        }
      }catch{}finally{
        busy=false;
        if(live&&pending&&!document.hidden)void refresh();
      }
    };
    const onVisible=()=>{if(!document.hidden)void refresh();};
    void refresh();
    const off=window.orvixDesktop?.onTinyAgentEvent?.(event=>{
      if(!live)return;
      if(event.ruleId&&event.ruleId!==ruleId&&event.kind!=='snapshot'&&event.kind!=='sync')return;
      void refresh();
    });
    document.addEventListener('visibilitychange',onVisible);
    return()=>{
      live=false;
      clearCountdown();
      off?.();
      document.removeEventListener('visibilitychange',onVisible);
    };
  },[ruleId]);
  return value?<Preview data={value}/>:null;
}
function Countdown({endsAt}:{endsAt:number}) { const [now,setNow]=useState(Date.now());useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[]);return <>Shutdown in {Math.max(0,Math.ceil((endsAt-now)/1000))}s</>; }
export default function TinyAgentsWorkbench({ initialRuleId = null, selectionRequest = 0 }: { initialRuleId?: string | null; selectionRequest?: number; onWorld?: () => void }) {
  const [data,setData] = useState<TinyAgentListing>({ rules: [], history: [], shutdownPending: null });
  const [selectedId,setSelectedId] = useState<string | null>(initialRuleId), [search,setSearch] = useState('');
  const [editor,setEditor] = useState<Editor | null>(null), [error,setError] = useState(''), [deleting,setDeleting] = useState(false);
  const [now,setNow] = useState(Date.now()), [testing,setTesting] = useState(false), [saving,setSaving] = useState(false), [testStatus,setTestStatus] = useState('');
  const [showTemplates,setShowTemplates] = useState(false), [editorPreview,setEditorPreview] = useState<TinyPreview | null>(null);
  const bridge = window.orvixDesktop;
  const modal = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!editor) return;
    const previous = document.activeElement as HTMLElement | null;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) { setEditor(null); return; }
      if (event.key !== 'Tab') return;
      const controls = Array.from(modal.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, [tabindex="0"]') || []).filter(el => el.getClientRects().length);
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus(); };
  }, [!!editor, saving]);
  const fail = (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause));
  useEffect(() => { setSelectedId(initialRuleId); setDeleting(false); }, [initialRuleId, selectionRequest]);
  useEffect(() => bridge ? subscribeTinyAgentListing(bridge,setData,fail) : undefined, [bridge]);
  useEffect(() => { const expiry = data.rules.map(r => r.snoozedUntil || 0).filter(at => at > Date.now()).sort((a,b) => a-b)[0]; if (!expiry) return; const timer = setTimeout(() => setNow(Date.now()), Math.min(2147483647,expiry-Date.now()+50)); return () => clearTimeout(timer); }, [data.rules,now]);
  const selected = data.rules.find(r => r.id === selectedId) || data.rules[0] || null;
  const visible = useMemo(() => data.rules.filter(r => `${r.name} ${r.trigger ? describeChange(r.trigger) : describeCondition(r.condition)}`.toLowerCase().includes(search.toLowerCase())),[data.rules,search]);
  const active = data.rules.filter(r => r.enabled).length, drafts = data.rules.filter(r => r.draft).length;
  
  const openEditor = (r?: TinyAgentRule) => {
    setError(''); setEditorPreview(null); if (!r) { setEditor(blankEditor()); return; }
    setEditor({ incident: r.incident ? structuredClone(r.incident) : undefined, trigger:r.trigger ? structuredClone(r.trigger) : undefined, id:r.id, name:r.name, district:r.district, match:r.condition.op === 'any' ? 'any' : 'all', rows:flatten(r.condition), shape:r.condition.op !== 'predicate' && r.condition.children.some(c => c.op !== 'predicate') ? r.condition : undefined,
      holdSeconds:r.holdSeconds, repeatSeconds:r.repeatSeconds, fireOnApproval:r.fireOnApproval !== false, actions:r.actions || [r.action], schedule:{ ...defaultSchedule(),...r.schedule }, policy:{ ...defaultPolicy(),...r.policy,quietHours:{ ...defaultPolicy().quietHours,...r.policy?.quietHours } } });
  };
  const edit = (patch: Partial<Editor>) => { setEditorPreview(null); setEditor(e => e && { ...e,...patch }); };
  const updateRow = (index:number,patch:Partial<TinyPredicate>) => { setEditorPreview(null); setEditor(e => e && { ...e,rows:e.rows.map((r,i) => i === index ? { ...r,...patch } : r) }); };
  const updateAction = (index:number,patch:Partial<TinyAction>) => { setEditorPreview(null); setEditor(e => e && { ...e,actions:e.actions.map((a,i) => i === index ? { ...a,...patch } : a) }); };
  const pickPath = async (kind:'file'|'folder',apply:(path:string)=>void) => { try { const path = await bridge?.pickTinyAgentPath(kind); if (path) apply(path); } catch(c) { fail(c); } };
  const save = async () => { if (!editor || !bridge || saving) return; if (modal.current?.querySelector('[aria-invalid="true"]')) { setError('Finish the invalid fields before saving.'); return; } setSaving(true); setError(''); try { const result = await bridge.draftTinyAgent(editorInput(editor)); setEditor(null); setSelectedId(result.rule.id); } catch(c) { fail(c); } finally { setSaving(false); } };
  const testConditions = async () => { if (!editor || !bridge) return; setError(''); try { setEditorPreview(await bridge.previewTinyAgent(editorInput(editor))); } catch(c) { fail(c); } };
  const act = async (action:'approve'|'toggle'|'delete'|'cancel'|'copy'|'snooze'|'clear_snooze',seconds=1800) => {
    if (!bridge) return; setError('');
    try { if (action === 'cancel') await bridge.cancelTinyAgentShutdown(); else if (selected) {
      if (action === 'approve') await bridge.approveTinyAgent(selected.id);
      if (action === 'toggle') await bridge.setTinyAgentEnabled(selected.id,!selected.enabled);
      if (action === 'delete') { await bridge.deleteTinyAgent(selected.id); setSelectedId(null); setDeleting(false); }
      if (action === 'copy') { const result = await bridge.duplicateTinyAgent(selected.id); setSelectedId(result.rule.id); }
      if (action === 'snooze' || action === 'clear_snooze') await bridge.snoozeTinyAgent(selected.id,action === 'snooze' ? seconds : 0);
    } } catch(c) { fail(c); }
  };
  const testNotification = async () => { if (!bridge || testing) return; setTesting(true); setError(''); setTestStatus(''); try { const result = await bridge.testNotification(); setTestStatus(result.status === 'queued' ? 'Test queued. Delivery status appears in activity below.' : 'Test could not be queued. Check activity.'); } catch(c) { fail(c); } finally { setTesting(false); } };
  const applyTemplate = (i:number) => { const t = templates[i]; setEditor({ ...blankEditor(),trigger:t.trigger ? structuredClone(t.trigger) : undefined,name:t.name,rows:t.rows.map(r=>({...r})),schedule:t.schedule || defaultSchedule(),policy:t.policy || defaultPolicy(),holdSeconds:t.holdSeconds || 0,fireOnApproval:t.fireOnApproval !== false,actions:[{ type:'notify',message:t.message }] }); setEditorPreview(null); setError(''); setShowTemplates(false); };
  const scheduleEdit = (patch:Partial<TinySchedule>) => editor && edit({ schedule:{ ...editor.schedule,...patch } });
  const policyEdit = (patch:Partial<TinyPolicy>) => editor && edit({ policy:{ ...editor.policy,...patch } });

  return <div className="tiny-page">
    <header className="tiny-heading">
      <div className="tiny-hero-copy"><span className="tiny-eyebrow"><span /> LOCAL AUTOMATION, THOUGHTFULLY CONTROLLED</span><h1>Tiny Agents<span className="tiny-title-dot" aria-hidden="true">.</span></h1><p>Small agents. Considered work. Monitor your PC and build useful workflows, with every action on your terms.</p><div className="tiny-hero-trust"><span><ShieldCheck size={14}/>Review before execution</span><span><Activity size={14}/>Follow every step</span></div></div>
      <div className="tiny-signal-art" aria-hidden="true"><div className="tiny-signal-orbit"/><div className="tiny-signal-core"><Workflow size={30} strokeWidth={1.3}/></div><span className="tiny-signal-node tiny-signal-observe"><Activity size={15}/>Observe</span><span className="tiny-signal-node tiny-signal-review"><ShieldCheck size={15}/>Review</span><span className="tiny-signal-node tiny-signal-execute"><Check size={15}/>Execute</span></div>
      <div className="tiny-heading-actions"><button className="tiny-test-notice" disabled={!bridge || testing} onClick={()=>void testNotification()}><Bell size={16}/>{testing ? 'Sending…' : 'Test notification'}</button><button className="tiny-test-notice" aria-expanded={showTemplates} onClick={()=>setShowTemplates(!showTemplates)}><Sparkles size={16}/>Templates</button><button disabled={!bridge} className="tiny-primary" onClick={()=>openEditor()}><Plus size={17}/>New tiny agent</button></div>
    </header>
    <div className="tiny-overview"><nav className="tiny-section-nav" aria-label="Tiny Agents sections"><a href="#tiny-workflows"><Workflow size={14}/>Workshop</a><a href="#tiny-monitors"><Activity size={14}/>Monitors</a><a href="#tiny-protection"><ShieldCheck size={14}/>Protection</a><a href="#tiny-activity"><Clock3 size={14}/>Activity</a></nav><div className="tiny-overview-note"><span/>Your rules. Your approval.</div></div>
    <div className="tiny-stats" aria-label="Monitor summary"><div><span className="tiny-stat-icon"><Activity size={18}/></span><strong>{active}</strong><span>Enabled monitors</span></div><div><span className="tiny-stat-icon"><Pause size={18}/></span><strong>{data.rules.length-active-drafts}</strong><span>Paused monitors</span></div><div><span className="tiny-stat-icon"><Sparkles size={18}/></span><strong>{drafts}</strong><span>Awaiting review</span></div></div>
    <TinyRuntimeHealth/><div id="tiny-workflows" className="tiny-page-anchor"><TinyWorkflowWorkshop initialId={initialRuleId?.startsWith('workflow:')?initialRuleId.slice(9):null} selectionRequest={selectionRequest}/></div>
    {testStatus && <p className="tiny-test-status" role="status">{testStatus}</p>}{!bridge && <p className="tiny-error" role="status">Open Orvix desktop to create and run Tiny Agents.</p>}
    {showTemplates && <section className="tiny-templates" aria-label="Agent templates">{templates.map((t,i)=><button key={t.name} disabled={!bridge} onClick={()=>applyTemplate(i)}><Sparkles size={17}/><strong>{t.name}</strong><span>{t.description}</span></button>)}</section>}
    {data.shutdownPending && <div className="tiny-shutdown" role="alert"><ShieldAlert size={20}/><div><strong><Countdown endsAt={data.shutdownPending.endsAt}/></strong><span>{data.rules.find(r=>r.id === data.shutdownPending?.ruleId)?.name} triggered this countdown.</span></div><button onClick={()=>void act('cancel')}>Cancel shutdown</button></div>}
    {error && !editor && <p className="tiny-error" role="alert">{error}</p>}
    <div id="tiny-monitors" className="tiny-workspace tiny-page-anchor"><section className="tiny-rule-list" aria-label="Tiny agents"><div className="tiny-panel-head"><div><span>YOUR MONITORS</span><strong>{data.rules.length} tiny agents</strong></div><label><Search size={15}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search agents" aria-label="Search tiny agents"/></label></div><div className="tiny-rule-scroll">{visible.length ? visible.map(r=><button key={r.id} className={`tiny-rule-row${selected?.id === r.id ? ' selected' : ''}`} onClick={()=>{setSelectedId(r.id);setDeleting(false);}}><span className={`tiny-rule-icon ${r.action.type}`}>{(r.actions || [r.action]).some(a=>a.type === 'shutdown') ? <ShieldAlert size={18}/> : <Bell size={18}/>}</span><span className="tiny-rule-copy"><strong>{r.name}</strong><small>{r.trigger ? describeChange(r.trigger) : describeCondition(r.condition)}</small></span><span className={`tiny-status ${r.draft ? 'draft' : r.enabled ? 'active' : 'paused'}`}>{r.executing && !r.enabled ? 'Stopping' : r.draft ? 'Review' : (r.snoozedUntil || 0)>now ? 'Snoozed' : r.enabled ? 'Enabled' : 'Paused'}</span><ChevronRight size={15}/></button>) : <div className="tiny-empty"><Sparkles size={25}/><strong>{search ? 'No matching agents' : 'Your first tiny agent starts here'}</strong><span>Choose a template, describe a rule in Home, or create one above.</span></div>}</div></section>
      <section className="tiny-detail" aria-label="Selected tiny agent">{selected ? <><div className="tiny-detail-top"><span className="tiny-detail-kicker">{selected.draft ? 'READY FOR REVIEW' : selected.enabled ? 'MONITOR ENABLED' : 'MONITOR PAUSED'}</span><span className={`tiny-detail-led ${selected.draft ? 'draft' : selected.enabled ? 'active' : ''}`}/></div><h2>{selected.name}</h2><p className="tiny-detail-subtitle">{scheduleLabel(selected.schedule)}</p><div className="tiny-detail-section"><span>WHEN</span><div className="tiny-conditions"><p className="tiny-group-description">{selected.trigger ? describeChange(selected.trigger) : describeCondition(selected.condition)}</p>{selected.trigger && <small>Filters: {describeCondition(selected.condition)}</small>}</div></div>
        <div className="tiny-detail-grid"><div><span>{selected.trigger ? 'SETTLING' : 'HOLD FOR'}</span><strong>{selected.trigger ? `${selected.trigger.settleSeconds}s` : selected.holdSeconds ? `${selected.holdSeconds}s` : 'Instant'}</strong></div><div><span>REPEAT</span><strong>{selected.repeatSeconds ? `Every ${selected.repeatSeconds}s` : 'Once per event'}</strong></div><div><span>LAST TRIGGERED</span><strong>{selected.lastTriggeredAt ? new Date(selected.lastTriggeredAt).toLocaleString() : 'Never'}</strong></div><div><span>SIGNAL</span><strong>{selected.availability === 'unavailable' ? 'Unavailable' : selected.availability === 'ready' ? 'Ready' : 'Waiting'}</strong></div></div>
        <div className="tiny-detail-section"><span>THEN, IN ORDER</span><ol className="tiny-action-sequence">{(selected.actions || [selected.action]).map((a,i)=><li key={i}><strong>{actionNames[a.type]}</strong><span>{a.message || a.target || (a.type === 'shutdown' ? '30-second cancellable countdown' : '')}</span></li>)}</ol></div>
        <p className="tiny-policy-summary">{[selected.policy?.quietHours.enabled && `Quiet ${selected.policy.quietHours.start}–${selected.policy.quietHours.end}`,selected.policy?.deferFullscreen && 'Defer during fullscreen',selected.policy?.maxPerDay && `Limit ${selected.policy.maxPerDay}/day`,selected.policy?.cooldownSeconds && `Cooldown ${selected.policy.cooldownSeconds}s`].filter(Boolean).join(' · ')}</p>
        <LiveTinyPreview key={selected.id+selected.updatedAt} ruleId={selected.id}/><div className="tiny-actions">{selected.draft ? <button className="tiny-primary" onClick={()=>void act('approve')}><Check size={16}/>Approve & enable</button> : <button className="tiny-primary" onClick={()=>void act('toggle')}>{selected.enabled ? <Pause size={16}/> : <Play size={16}/>} {selected.enabled ? 'Pause' : 'Resume'}</button>}<button onClick={()=>openEditor(selected)}>Edit rule</button><button onClick={()=>void act('copy')}><Copy size={14}/> Duplicate</button>{deleting ? <><button onClick={()=>setDeleting(false)}>Keep</button><button className="tiny-danger" onClick={()=>void act('delete')}>Confirm delete</button></> : <button className="tiny-icon-action" aria-label="Delete tiny agent" onClick={()=>setDeleting(true)}><Trash2 size={16}/></button>}</div>
        {selected.enabled && <div className="tiny-snooze"><Clock3 size={15}/>{(selected.snoozedUntil || 0)>now ? <><span>Until {new Date(selected.snoozedUntil!).toLocaleString()}</span><button onClick={()=>void act('clear_snooze')}>Clear snooze</button></> : <><span>Snooze</span><button onClick={()=>void act('snooze',1800)}>30 min</button><button onClick={()=>void act('snooze',3600)}>1 hour</button><button onClick={()=>{const t=new Date();t.setDate(t.getDate()+1);t.setHours(9,0,0,0);void act('snooze',Math.ceil((t.getTime()-Date.now())/1000));}}>Until tomorrow 9 AM</button></>}</div>}
      </> : <div className="tiny-detail-empty"><Activity size={30}/><strong>No tiny agent selected</strong><span>Create one to see its conditions and activity here.</span></div>}</section></div>
    <div id="tiny-protection" className="tiny-page-anchor"><ConstructionLockPanel/></div>
    <section id="tiny-activity" className="tiny-activity tiny-page-anchor"><div className="tiny-panel-head"><div><span>RECENT EVENTS</span><strong>Activity & explanations</strong></div><Clock3 size={17}/></div>{data.history.length ? <div className="tiny-activity-list">{data.history.slice(0,30).map(event=><div key={event.id} className="tiny-event"><div className="tiny-event-line"><span className="tiny-activity-dot"/><strong>{event.ruleName || 'Tiny Agents'}</strong><span>{event.message}</span><time>{new Date(event.at).toLocaleString()}</time></div>{event.changes && <details><summary>What changed</summary>{event.changes.map((c,i) => <p key={i}>{signalNames[c.signal]}{c.target ? ' · '+c.target : ''}: {String(c.before)} → {String(c.after)} · {new Date(c.at).toLocaleString()}{c.count > 1 ? ' · '+c.count+' settled changes combined' : ''}</p>)}</details>}{event.trace && <details><summary>Why this ran</summary>{event.trace.map((p,i)=><p key={i}>{p.result === null ? '?' : p.result ? '✓' : '○'} {describe(p)}{p.actual !== null ? ` · Observed ${p.actual}` : ` · ${p.reason}`}</p>)}</details>}</div>)}</div> : <p>No events yet.</p>}</section>
    {editor && <div className="tiny-modal-backdrop" onMouseDown={e=>{if(e.target === e.currentTarget && !saving)setEditor(null);}}><div ref={modal} className="tiny-modal" role="dialog" aria-modal="true" aria-labelledby="tiny-editor-title"><div className="tiny-modal-head"><div><span>RULE BUILDER</span><h2 id="tiny-editor-title">{editor.id ? 'Edit tiny agent' : 'Create tiny agent'}</h2></div><button disabled={saving} aria-label="Close rule builder" onClick={()=>setEditor(null)}><X size={19}/></button></div><p>Save a draft, review its conditions and actions, then approve it.</p>
      <label className="tiny-field">Trigger<select aria-label="Trigger mode" value={editor.trigger ? 'change' : 'condition'} onChange={e => edit(e.target.value === 'change' ? { trigger:defaultChangeTrigger(), rows:[newRow('always')], shape:undefined, actions:[{type:'notify',message:''}], holdSeconds:0, repeatSeconds:0, fireOnApproval:false, schedule:{...editor.schedule,mode:editor.schedule.mode === 'window' ? 'window' : 'always'} } : {trigger:undefined})}><option value="condition">When conditions become true</option><option value="change">When something changes</option></select></label>
      {editor.trigger && <TinyChangeControls trigger={editor.trigger} onChange={trigger => edit({trigger})} pickFile={apply => void pickPath('file',apply)}/>}
      <label className="tiny-field">Island work area<select aria-label="Island work area" value={editor.district || ''} onChange={e=>edit({district:e.target.value as TinyAgentRule['district'] || undefined})}><option value="">Automatic from PC task</option><option value="workshop">The workshop</option><option value="garden">The gardens</option><option value="library">The library</option><option value="harbor">The harbor</option></select></label><label className="tiny-field">Name<input autoFocus value={editor.name} maxLength={80} onChange={e=>edit({name:e.target.value})} placeholder="e.g. Take a break"/></label>
      <fieldset className="tiny-editor-section"><legend>Schedule</legend><label className="tiny-field">When<select value={editor.schedule.mode} onChange={e=>scheduleEdit({mode:e.target.value as TinySchedule['mode']})}><option value="always">Always watching</option>{!editor.trigger && <option value="daily">At a time on selected days</option>}<option value="window">Only during a time window</option>{!editor.trigger && <option value="once">Once, on a date</option>}</select></label>
        {editor.schedule.mode !== 'always' && <><label className="tiny-field">Time zone<input value={editor.schedule.timezone} onChange={e=>scheduleEdit({timezone:e.target.value})} placeholder="Asia/Dhaka"/></label>{editor.schedule.mode === 'once' ? <label className="tiny-field">Date and time (this device’s local time)<input type="datetime-local" value={editor.schedule.at ? new Date(editor.schedule.at-new Date(editor.schedule.at).getTimezoneOffset()*60000).toISOString().slice(0,16) : ''} onChange={e=>scheduleEdit({at:new Date(e.target.value).getTime()})}/></label> : <><div className="tiny-builder-times"><label className="tiny-field">{editor.schedule.mode === 'daily' ? 'At' : 'From'}<input type="time" value={editor.schedule.start || '09:00'} onChange={e=>scheduleEdit({start:e.target.value})}/></label>{editor.schedule.mode === 'window' && <label className="tiny-field">Until<input type="time" value={editor.schedule.end || '17:00'} onChange={e=>scheduleEdit({end:e.target.value})}/></label>}</div><div className="tiny-days" aria-label="Days of week">{['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((label,day)=><label key={day}><input type="checkbox" checked={editor.schedule.days?.includes(day) || false} onChange={e=>scheduleEdit({days:e.target.checked ? [...(editor.schedule.days || []),day] : editor.schedule.days?.filter(d=>d !== day)})}/>{label}</label>)}</div></>}{editor.schedule.mode !== 'window' && <label className="tiny-field">If the scheduled time is missed<select value={editor.schedule.missed || 'skip'} onChange={e=>scheduleEdit({missed:e.target.value as 'skip'|'catch_up'})}><option value="skip">Skip missed occurrence</option><option value="catch_up">Run when available (same day for daily rules)</option></select></label>}</>}
      </fieldset>
      <div className="tiny-builder-head"><strong>{editor.trigger ? 'Optional filters (checked after change settles)' : 'Conditions'}</strong><select aria-label="Match conditions" disabled={!!editor.shape} value={editor.match} onChange={e=>edit({match:e.target.value as 'all'|'any'})}><option value="all">Match all</option><option value="any">Match any</option></select></div>{editor.shape && <p>Grouped AND/OR logic is preserved while editing values.</p>}
      {editor.rows.map((row,index)=>{
        const boolField=['browser_tab','browser_video'].includes(row.signal) && ['active','audible','muted','playing'].includes(row.field || '');
        const options=Object.keys(comparisons).filter(c=>row.signal === 'folder_new_file' ? c === 'contains' : row.signal === 'browser_download' ? c === 'eq' : numeric.has(row.signal) ? c !== 'contains' : boolean.has(row.signal) || boolField ? ['eq','neq'].includes(c) : ['eq','neq','contains'].includes(c));
        const target=['window_state','active_app','app_active_seconds','browser_tab','browser_video','browser_download','file_exists','folder_new_file','disk_free_percent'].includes(row.signal);
        return <div className="tiny-builder-row" key={index}><select aria-label={`Condition ${index+1} signal`} value={row.signal} onChange={e=>updateRow(index,newRow(e.target.value))}>{Object.entries(signalNames).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select>
          {target && <><input aria-label={`Condition ${index+1} target`} value={row.target || ''} onChange={e=>updateRow(index,{target:e.target.value})} placeholder={row.signal === 'disk_free_percent' ? 'Drive, e.g. C:' : ['file_exists','folder_new_file'].includes(row.signal) ? 'Absolute local path' : row.signal === 'browser_download' ? 'Filename contains (optional)' : 'App or browser'}/>{['file_exists','folder_new_file'].includes(row.signal) && <button aria-label={`Browse condition ${index+1} path`} onClick={()=>void pickPath(row.signal === 'file_exists' ? 'file' : 'folder',path=>updateRow(index,{target:path}))}>Browse</button>}</>}
          {['browser_tab','browser_video','media_session'].includes(row.signal) && <select aria-label={`Condition ${index+1} field`} value={row.field || 'title'} onChange={e=>{const field=e.target.value;updateRow(index,{field,comparator:'eq',value:['active','audible','muted','playing'].includes(field) ? 'true' : ''});}}><option value="title">Title</option>{row.signal === 'browser_tab' && <><option value="url">URL</option><option value="active">Active</option><option value="audible">Audible</option><option value="muted">Muted</option></>}{row.signal === 'browser_video' && <><option value="playing">Playing</option><option value="muted">Muted</option></>}{row.signal === 'media_session' && <><option value="artist">Artist</option><option value="source">Source</option></>}</select>}
          <select aria-label={`Condition ${index+1} comparison`} value={row.comparator} onChange={e=>updateRow(index,{comparator:e.target.value})}>{options.map(c=><option key={c} value={c}>{comparisons[c]}</option>)}</select>
          {numeric.has(row.signal) ? <input aria-label={`Condition ${index+1} value`} type="number" min="0" max={['idle_seconds','active_seconds','app_active_seconds'].includes(row.signal) ? 86400 : 100} value={Number(row.value)} onChange={e=>updateRow(index,{value:Number(e.target.value)})}/> : boolean.has(row.signal) || boolField ? <select aria-label={`Condition ${index+1} value`} value={String(row.value)} onChange={e=>updateRow(index,{value:boolField ? e.target.value : e.target.value === 'true'})}><option value="true">Yes</option><option value="false">No</option></select> : row.signal === 'window_state' ? <select aria-label={`Condition ${index+1} value`} value={String(row.value)} onChange={e=>updateRow(index,{value:e.target.value})}><option value="minimized">Minimized</option><option value="normal">Normal</option><option value="maximized">Maximized</option></select> : row.signal === 'browser_download' ? <select aria-label={`Condition ${index+1} value`} value={String(row.value)} onChange={e=>updateRow(index,{value:e.target.value})}><option value="complete">Completed</option><option value="interrupted">Failed / interrupted</option></select> : <input aria-label={`Condition ${index+1} value`} value={String(row.value)} onChange={e=>updateRow(index,{value:e.target.value})} placeholder={row.signal === 'folder_new_file' ? 'Filename contains, or * for all' : 'Value'}/>}
          {row.signal === 'window_state' && <select aria-label={`Condition ${index+1} window scope`} value={row.scope || 'any'} onChange={e=>updateRow(index,{scope:e.target.value as 'any'|'all'})}><option value="any">Any window</option><option value="all">All windows</option></select>}
          {['idle_seconds','active_seconds','app_active_seconds'].includes(row.signal) && <small className="tiny-row-unit">Seconds · {Math.round(Number(row.value)/60*10)/10} minutes</small>}{!editor.shape && editor.rows.length>1 && <button aria-label={`Remove condition ${index+1}`} onClick={()=>edit({rows:editor.rows.filter((_,i)=>i !== index)})}><X size={16}/></button>}
        </div>;
      })}
      <button disabled={!!editor.shape || editor.rows.length>=12} className="tiny-add-condition" onClick={()=>edit({rows:[...editor.rows,newRow()]})}><Plus size={15}/>Add condition</button>
      {editor.rows.some(r=>['active_seconds','app_active_seconds'].includes(r.signal)) && <p>Active time counts while the PC monitor runs, excludes idle/locked time, and resets at midnight in this device’s time zone.</p>}
      {editor.rows.some(r=>r.signal === 'browser_download') && <p>Watches new completion/failure transitions while the paired Chrome companion is connected. Existing completed downloads are ignored.</p>}
      {editor.rows.some(r=>r.signal === 'folder_new_file') && <p>Watches new filenames in this folder without recursion. Existing files are ignored. New files wait for a stable size across two checks. File arrivals use instant conditions.</p>}
      {editor.rows.some(r=>r.signal === 'network_online') && <p>Checks Microsoft’s connectivity endpoint every 30 seconds while this watcher is enabled.</p>}
      {!editor.trigger && <div className="tiny-builder-times"><label className="tiny-field">Hold for seconds<input type="number" min="0" max="86400" value={editor.holdSeconds} onChange={e=>edit({holdSeconds:Number(e.target.value)})}/></label><label className="tiny-field">Repeat every seconds (0 = once)<input type="number" min="0" max="86400" disabled={!!editor.incident} value={editor.repeatSeconds} onChange={e=>edit({repeatSeconds:Number(e.target.value)})}/></label></div>}
      <fieldset className="tiny-editor-section"><legend>Actions, in order</legend>{editor.actions.map((a,index)=><div className="tiny-builder-row" key={index}><select aria-label={`Action ${index+1} type`} value={a.type} onChange={e=>updateAction(index,{type:e.target.value as TinyAction['type'],target:'',message:''})}>{Object.entries(actionNames).filter(([type]) => !editor.trigger && !editor.incident || type === 'notify').map(([type,label])=><option key={type} value={type}>{label}</option>)}</select>{a.type === 'notify' ? <input aria-label={`Action ${index+1} message`} value={a.message} maxLength={240} onChange={e=>updateAction(index,{message:e.target.value})} placeholder="Notification text"/> : a.type !== 'shutdown' ? <><input aria-label={`Action ${index+1} target`} value={a.target || ''} onChange={e=>updateAction(index,{target:e.target.value})} placeholder={a.type === 'open_url' ? 'https://example.com' : a.type === 'open_path' ? 'Absolute file or .exe path' : 'App name'}/>{a.type === 'open_path' && <button aria-label={`Browse action ${index+1} path`} onClick={()=>void pickPath('file',path=>updateAction(index,{target:path}))}>Browse</button>}</> : <small>30-second cancellable countdown</small>}{editor.actions.length>1 && <button aria-label={`Remove action ${index+1}`} onClick={()=>edit({actions:editor.actions.filter((_,i)=>i !== index)})}><X size={16}/></button>}</div>)}<button className="tiny-add-condition" disabled={editor.actions.length>=6} onClick={()=>edit({actions:[...editor.actions,{type:'notify',message:''}]})}><Plus size={15}/>Add action</button>{editor.actions.some(a=>a.type === 'shutdown') && <p className="tiny-shutdown-note"><ShieldAlert size={15}/>Shutdown must be last. Its condition must remain true through the countdown.</p>}</fieldset>
      {!editor.trigger && <TinyIncidentControls value={editor.incident} entry={editor.rows[0]} onChange={incident => edit({incident,repeatSeconds:incident?0:editor.repeatSeconds,actions:incident?editor.actions.filter(a=>a.type==='notify').length?editor.actions.filter(a=>a.type==='notify'):[{type:'notify',message:''}]:editor.actions})}/>}<fieldset className="tiny-editor-section"><legend>Quiet hours & alert controls</legend><label className="tiny-field">Discard undelivered alerts after seconds (0 = retain)<input type="number" min="0" max="604800" value={editor.policy.expiresAfterSeconds ?? 0} onChange={e=>policyEdit({expiresAfterSeconds:Number(e.target.value)})}/></label>{!editor.trigger && <label className="tiny-check"><input type="checkbox" checked={editor.policy.discardRecovered ?? false} onChange={e=>policyEdit({discardRecovered:e.target.checked})}/>Discard an undelivered alert if its condition has recovered</label>}{!editor.trigger && <label className="tiny-check"><input type="checkbox" checked={editor.fireOnApproval} onChange={e=>edit({fireOnApproval:e.target.checked})}/>Notify if already true when approved</label>}<label className="tiny-check"><input type="checkbox" checked={editor.policy.deferFullscreen} onChange={e=>policyEdit({deferFullscreen:e.target.checked})}/>Wait while fullscreen or presenting</label><label className="tiny-check"><input type="checkbox" checked={editor.policy.quietHours.enabled} onChange={e=>policyEdit({quietHours:{...editor.policy.quietHours,enabled:e.target.checked}})}/>Use quiet hours</label>{editor.policy.quietHours.enabled && <div className="tiny-builder-times"><label className="tiny-field">Quiet from<input type="time" value={editor.policy.quietHours.start || '22:00'} onChange={e=>policyEdit({quietHours:{...editor.policy.quietHours,start:e.target.value}})}/></label><label className="tiny-field">Quiet until<input type="time" value={editor.policy.quietHours.end || '08:00'} onChange={e=>policyEdit({quietHours:{...editor.policy.quietHours,end:e.target.value}})}/></label></div>}<div className="tiny-builder-times"><label className="tiny-field">Daily run limit (0 = unlimited)<input type="number" min="0" max="1000" value={editor.policy.maxPerDay} onChange={e=>policyEdit({maxPerDay:Number(e.target.value)})}/></label><label className="tiny-field">Cooldown in seconds<input type="number" min="0" max="86400" value={editor.policy.cooldownSeconds} onChange={e=>policyEdit({cooldownSeconds:Number(e.target.value)})}/></label></div><p>Notification-only rules keep one pending alert for later delivery. Other actions wait for conditions and the schedule to pass again.</p></fieldset>
      {editorPreview && <Preview data={editorPreview}/>} {error && <p className="tiny-error" role="alert">{error}</p>}<div className="tiny-modal-actions"><button disabled={!bridge || saving} onClick={()=>void testConditions()}>Test conditions</button><button disabled={saving} onClick={()=>setEditor(null)}>Cancel</button><button disabled={!bridge || saving} className="tiny-primary" onClick={()=>void save()}><Check size={16}/>{saving ? 'Saving…' : 'Save for review'}</button></div>
    </div></div>}
  </div>;
}


