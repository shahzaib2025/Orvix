import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { AgentExecution, AgentProjectOverview } from '../desktop';
import AgentClarification from './AgentClarification';
import './agent-execution.css';

export default function AgentExecutionPanel({ taskId, requestId, pending = false }: { taskId: string; requestId: string; pending?: boolean }) {
  const [execution, setExecution] = useState<AgentExecution | null>(null);
  const [projects, setProjects] = useState<AgentProjectOverview[]>([]);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [freshness, setFreshness] = useState<'saved' | 'current'>('saved');
  const generation = useRef(0);
  useEffect(() => {
    setOpen(false); setExecution(null); setError('');
  }, [taskId, requestId]);
  useEffect(() => {
    const current = ++generation.current; let eventObserved = false;
    if (!open && !pending) { setLoading(false); return; }
    const unsubscribe = window.orvixDesktop?.onAgentEvent(event => {
      if (event.taskId !== taskId || event.requestId !== requestId || event.type !== 'execution') return;
      eventObserved = true; setExecution(event.execution ?? null); setProjects(event.projects ?? []); setFreshness('current');
    });
    setLoading(true); setError('');
    void window.orvixDesktop?.getAgentExecution(taskId, requestId, open).then(value => { if (generation.current === current && !eventObserved) { setExecution(value.execution); setProjects(value.projects); setFreshness(value.freshness ?? 'current'); } }).catch(cause => { if (generation.current === current) setError(String(cause)); }).finally(() => { if (generation.current === current) setLoading(false); });
    return () => { generation.current++; unsubscribe?.(); };
  }, [taskId, requestId, open, pending]);
  const acceptance = execution?.acceptance;
  return <><AgentClarification taskId={taskId} requestId={requestId} enabled={pending} /><section className="agent-execution-panel">
    <button type="button" className="agent-execution-heading" aria-expanded={open} onClick={() => setOpen(!open)}><span>Task evidence</span>{execution && <small>{freshness === 'saved' ? 'Saved checks · ' : ''}{execution.requirements.filter(item => ['verified', 'supported'].includes(item.status)).length}/{execution.requirements.length} requirements checked</small>}<span aria-hidden="true">{open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}</span></button>
    {open && loading && <p role="status">Refreshing task checks…</p>}{open && error && <p role="alert">{error}</p>}{open && !loading && !execution && !error && <p>No execution record is saved for this turn.</p>}
    {open && execution && <div className="agent-execution-body">
      {acceptance && <details><summary>Independent acceptance plan · {acceptance.status}</summary>{acceptance.reason && <p>{acceptance.reason}</p>}{acceptance.missingRequirements?.map((item, index) => <p key={index}>Missing: {item}</p>)}{acceptance.criteria?.map(item => <p key={item.id}>{item.description}<small>{item.id} · {item.method} · {item.observable}</small><small>Failure case: {item.negativeCase}</small></p>)}</details>}
      <details><summary>Requirements & actions</summary><p>{execution.objective}</p><ul>{execution.requirements.map(item => <li key={item.id}><span className={`agent-requirement-status is-${item.status}`}>{item.status}</span> {item.text}<small>{item.id} · {item.verificationTypes.join(', ')}</small></li>)}</ul><ul>{execution.actions.map(item => <li key={item.id}>{item.title}<small>{item.state}{item.dependsOn.length ? ` · after ${item.dependsOn.join(', ')}` : ''}{item.reason ? ` · ${item.reason}` : ''}</small></li>)}</ul></details>
      {execution.selectedContext && <details><summary>Selected context</summary>{execution.selectedContext.coverage && <p>{execution.selectedContext.coverage.focusIncluded}/{execution.selectedContext.coverage.focusRequested} requested paths · {execution.selectedContext.coverage.relatedIncluded}/{execution.selectedContext.coverage.relatedCandidates} related paths · {execution.selectedContext.coverage.testsIncluded} test files<small>Path coverage is not proof of correctness. {execution.selectedContext.coverage.omittedFocus.length ? `Missing: ${execution.selectedContext.coverage.omittedFocus.join(', ')}` : ''}</small></p>}{execution.selectedContext.files.map(item => <p key={item.file}>{item.file}<small>{item.reasons.join(' · ')}</small></p>)}</details>}
      {execution.runtime && <details><summary>Runtime inspection</summary><p>{execution.runtime.scope || 'Environment'} · {execution.runtime.status}</p><small>{execution.runtime.reason || new Date(execution.runtime.observedAt).toLocaleString()}</small></details>}
      {execution.projectSetup && <details><summary>Project setup & commands</summary>{execution.projectSetup.profiles.flatMap(profile => profile.projects.map(project => <div key={project.directory}><p>{project.directory}<small>{project.language} · {project.runtime.name || 'Runtime'} {project.runtime.status}{project.runtime.version ? ` · ${project.runtime.version}` : ''}</small></p>{project.commands.map(command => <p key={command.command}><code>{command.command}</code><small>{command.kind} · {command.status}{command.status === 'declared' ? ' · awaiting a successful execution' : ''}</small></p>)}{project.diagnostics.map((message, index) => <small key={index}>{message}</small>)}</div>))}</details>}
      <details><summary>Project map · {projects.length} workspaces</summary>{projects.map((item, index) => <pre key={index}>{JSON.stringify(item, null, 2)}</pre>)}</details>
    </div>}
  </section></>;
}
