import { useEffect, useState } from 'react';
import type { AgentSubagentProfile, AgentSwarmConfig } from '../desktop';
import './subagent-settings.css';

type Draft = {
  editingId: string;
  id: string;
  label: string;
  description: string;
  prompt: string;
  accessMode: 'Plan' | 'Full access';
  isolation: 'shared' | 'staging';
  tools: string;
  modelId: string;
  thinkingVariant: string;
  temperature: string;
  color: string;
};

const EMPTY: Draft = {
  editingId: '',
  id: '',
  label: '',
  description: '',
  prompt: '',
  accessMode: 'Plan',
  isolation: 'shared',
  tools: '',
  modelId: '',
  thinkingVariant: '',
  temperature: '',
  color: '#8f9ad6',
};

function draftFor(profile: AgentSubagentProfile): Draft {
  return {
    editingId: profile.id,
    id: profile.id,
    label: profile.label,
    description: profile.description,
    prompt: profile.prompt,
    accessMode: profile.accessMode,
    isolation: profile.isolation === 'staging' ? 'staging' : 'shared',
    tools: Array.isArray(profile.tools) ? profile.tools.join(', ') : '',
    modelId: profile.modelId ?? '',
    thinkingVariant: profile.thinkingVariant ?? '',
    temperature: profile.temperature === null ? '' : String(profile.temperature),
    color: profile.color ?? '#8f9ad6',
  };
}

export default function SubagentSettings() {
  const [profiles, setProfiles] = useState<AgentSubagentProfile[]>([]);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [swarmConfig, setSwarmConfig] = useState<AgentSwarmConfig>({
    maxConcurrentWorkers: 3,
    defaultIsolation: 'branch',
    allowWorktreeShell: true,
  });
  const [swarmNotice, setSwarmNotice] = useState('');
  const [swarmSaving, setSwarmSaving] = useState(false);

  const load = () => {
    if (window.orvixDesktop?.getAgentSubagentProfiles) {
      window.orvixDesktop.getAgentSubagentProfiles()
        .then(value => setProfiles(Array.isArray(value) ? value : []))
        .catch(error => setNotice(error instanceof Error ? error.message : 'Profiles could not be loaded.'));
    }
    if (window.orvixDesktop?.getAgentSwarmConfig) {
      window.orvixDesktop.getAgentSwarmConfig()
        .then(cfg => {
          if (cfg) setSwarmConfig(cfg);
        })
        .catch(() => {});
    }
  };

  useEffect(() => { load(); }, []);

  async function saveSwarmSettings() {
    if (!window.orvixDesktop?.saveAgentSwarmConfig) return;
    setSwarmSaving(true);
    setSwarmNotice('');
    try {
      const saved = await window.orvixDesktop.saveAgentSwarmConfig(swarmConfig);
      if (saved) setSwarmConfig(saved);
      setSwarmNotice('Swarm guardrails saved.');
    } catch (error) {
      setSwarmNotice(error instanceof Error ? error.message : 'Could not save swarm guardrails.');
    } finally {
      setSwarmSaving(false);
    }
  }

  const update = (key: keyof Draft, value: string) => setDraft(current => ({ ...current, [key]: value }));

  async function save() {
    if (!window.orvixDesktop?.saveAgentSubagentProfile) return;
    if (!draft.id.trim() || !draft.label.trim()) {
      setNotice('Profile ID and label are required.');
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      const temperature = draft.temperature.trim() ? Number(draft.temperature) : null;
      await window.orvixDesktop.saveAgentSubagentProfile({
        editingId: draft.editingId || undefined,
        id: draft.id.trim(),
        label: draft.label.trim(),
        description: draft.description.trim(),
        prompt: draft.prompt,
        accessMode: draft.accessMode,
        isolation: draft.isolation,
        tools: draft.tools.trim() ? draft.tools.split(',').map(value => value.trim()).filter(Boolean) : null,
        modelId: draft.modelId.trim() || null,
        thinkingVariant: draft.thinkingVariant.trim() || null,
        temperature: Number.isFinite(temperature) ? temperature : null,
        color: draft.color || null,
      });
      setDraft(EMPTY);
      load();
      window.dispatchEvent(new CustomEvent('orvix:settings-updated', { detail: { key: 'subagentProfiles' } }));
      setNotice('Profile saved. It is available to the parent agent immediately.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Profile could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(profile: AgentSubagentProfile) {
    if (!window.orvixDesktop?.deleteAgentSubagentProfile) return;
    if (!window.confirm(`Delete the "${profile.label}" subagent profile?`)) return;
    setBusy(true);
    setNotice('');
    try {
      await window.orvixDesktop.deleteAgentSubagentProfile(profile.id);
      if (draft.editingId === profile.id) setDraft(EMPTY);
      load();
      setNotice('Profile deleted.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Profile could not be deleted.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="settings-subagents" className="settings-section subagent-settings" aria-labelledby="settings-subagents-title">
      <div className="settings-section-heading">
        <h2 id="settings-subagents-title">Subagent profiles</h2>
        <p>Define specialized child agents with a role prompt, allowed tools, model and color. Built-in General and Explore remain available.</p>
      </div>

      {profiles.length ? (
        <div className="subagent-profile-list">
          {profiles.map(profile => (
            <div className="subagent-profile-row" key={profile.id}>
              <span className="subagent-profile-color" style={{ background: profile.color ?? '#8f9ad6' }} />
              <div className="subagent-profile-copy">
                <strong>{profile.label}</strong>
                <span>{profile.id} · {profile.accessMode} · {profile.isolation === 'staging' ? 'isolated staging' : 'shared workspace'} · {profile.modelId ?? 'inherits model'}</span>
                <p>{profile.description || 'No description.'}</p>
              </div>
              <button type="button" className="subagent-profile-edit" onClick={() => setDraft(draftFor(profile))} disabled={busy}>Edit</button>
              <button type="button" className="subagent-profile-delete" onClick={() => void remove(profile)} disabled={busy}>Delete</button>
            </div>
          ))}
        </div>
      ) : <p className="subagent-profile-empty">No custom profiles yet. Built-in General and Explore are always available.</p>}

      <div className="subagent-profile-form">
        <div className="subagent-profile-form-head">
          <strong>{draft.editingId ? `Edit ${draft.label || draft.editingId}` : 'New profile'}</strong>
          {draft.editingId ? <button type="button" onClick={() => setDraft(EMPTY)} disabled={busy}>New profile</button> : null}
        </div>
        <div className="subagent-profile-grid">
          <label>ID<input value={draft.id} onChange={event => update('id', event.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))} placeholder="researcher" maxLength={41} disabled={Boolean(draft.editingId)} /></label>
          <label>Label<input value={draft.label} onChange={event => update('label', event.target.value)} placeholder="Researcher" maxLength={80} /></label>
          <label>Access<select value={draft.accessMode} onChange={event => update('accessMode', event.target.value as Draft['accessMode'])}><option value="Plan">Plan / read-only</option><option value="Full access">Full access</option></select></label>
          <label>Isolation<select value={draft.isolation} onChange={event => update('isolation', event.target.value as Draft['isolation'])}><option value="shared">Shared workspace</option><option value="staging">Isolated staging copy</option></select></label>
          <label>Color<input type="color" value={draft.color} onChange={event => update('color', event.target.value)} /></label>
          <label className="is-wide">Description<input value={draft.description} onChange={event => update('description', event.target.value)} placeholder="What this specialist is for" maxLength={500} /></label>
          <label className="is-wide">Role prompt<textarea value={draft.prompt} onChange={event => update('prompt', event.target.value)} placeholder="You are the project's research specialist. Prefer primary sources..." rows={4} /></label>
          <label className="is-wide">Allowed tools <span className="subagent-field-note">comma-separated; blank = default for access mode</span><input value={draft.tools} onChange={event => update('tools', event.target.value)} placeholder="read, grep, web_search, fetch_webpage, browser" /></label>
          <label>Model override<input value={draft.modelId} onChange={event => update('modelId', event.target.value)} placeholder="provider/model (blank = inherit)" /></label>
          <label>Thinking override<input value={draft.thinkingVariant} onChange={event => update('thinkingVariant', event.target.value)} placeholder="low / high (blank = inherit)" /></label>
          <label>Temperature<input value={draft.temperature} onChange={event => update('temperature', event.target.value)} placeholder="0.0 - 2.0" inputMode="decimal" /></label>
        </div>
        <div className="subagent-profile-actions">
          <button type="button" className="primary-button" onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : draft.editingId ? 'Save changes' : 'Create profile'}</button>
          <span role="status" aria-live="polite">{notice}</span>
        </div>
      </div>

      <div className="swarm-settings-divider">
        <div className="settings-section-heading">
          <h3>Swarm Orchestration Guardrails</h3>
          <p>Control concurrent worker execution, default worktree isolation, and scoped worktree test shells for <code>/swarm</code> runs.</p>
        </div>
        <div className="swarm-settings-grid">
          <label>
            Max Concurrent Workers (1–6)
            <input
              type="number"
              min={1}
              max={6}
              value={swarmConfig.maxConcurrentWorkers}
              onChange={e => setSwarmConfig(c => ({ ...c, maxConcurrentWorkers: Math.max(1, Math.min(6, Number(e.target.value) || 3)) }))}
            />
          </label>
          <label>
            Default Author Isolation
            <select
              value={swarmConfig.defaultIsolation}
              onChange={e => setSwarmConfig(c => ({ ...c, defaultIsolation: e.target.value as AgentSwarmConfig['defaultIsolation'] }))}
            >
              <option value="branch">Git worktree (isolated branch)</option>
              <option value="share">Git worktree (shared copy)</option>
              <option value="staging">Directory staging copy</option>
            </select>
          </label>
          <label className="swarm-settings-toggle">
            <input
              type="checkbox"
              checked={swarmConfig.allowWorktreeShell}
              onChange={e => setSwarmConfig(c => ({ ...c, allowWorktreeShell: e.target.checked }))}
            />
            Allow scoped shell &amp; verify inside worktrees
          </label>
        </div>
        <div className="subagent-profile-actions">
          <button type="button" className="primary-button" onClick={() => void saveSwarmSettings()} disabled={swarmSaving}>
            {swarmSaving ? 'Saving…' : 'Save Swarm Guardrails'}
          </button>
          <span role="status" aria-live="polite">{swarmNotice}</span>
        </div>
      </div>
    </section>
  );
}
