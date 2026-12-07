import { useEffect, useState } from 'react';
import {
  AGENT_OUTPUT_PROFILES,
  MAX_AGENT_OUTPUT_CUSTOM_PROMPT_LENGTH,
  loadSavedOutputProfile,
  outputProfileLabel,
  saveOutputProfileSettings,
  sanitizeCustomOutputPrompt,
  type AgentOutputProfile,
} from '../agentOutputProfiles';
import {
  AGENT_UI_ELEMENT_OPTIONS,
  loadAgentBehaviorConfig,
  saveAgentBehaviorConfig,
  type AgentBehaviorConfig,
  type AgentUiElements,
} from '../agentBehaviors';
import './agent-behaviors.css';

export interface AgentBehaviorsPageProps {
  embedded?: boolean;
}

export default function AgentBehaviorsPage(_props: AgentBehaviorsPageProps) {
  const [outputProfile, setOutputProfile] = useState<AgentOutputProfile>(
    () => loadSavedOutputProfile().profile,
  );
  const [customOutputPrompt, setCustomOutputPrompt] = useState<string>(
    () => loadSavedOutputProfile().customPrompt,
  );
  const [directivesDraft, setDirectivesDraft] = useState<string>(
    () => loadSavedOutputProfile().customPrompt,
  );
  const [behaviorConfig, setBehaviorConfig] = useState<AgentBehaviorConfig>(
    () => loadAgentBehaviorConfig(),
  );
  const [statusMessage, setStatusMessage] = useState<string>('');

  useEffect(() => {
    const syncAll = () => {
      const savedOutput = loadSavedOutputProfile();
      setOutputProfile(savedOutput.profile);
      setCustomOutputPrompt(savedOutput.customPrompt);
      setDirectivesDraft(savedOutput.customPrompt);
      setBehaviorConfig(loadAgentBehaviorConfig());
    };

    window.addEventListener('orvix:settings-updated', syncAll);
    window.addEventListener('storage', syncAll);
    return () => {
      window.removeEventListener('orvix:settings-updated', syncAll);
      window.removeEventListener('storage', syncAll);
    };
  }, []);

  const handleSelectOutputProfile = (nextProfile: AgentOutputProfile) => {
    setOutputProfile(nextProfile);
    saveOutputProfileSettings(nextProfile, customOutputPrompt);
    setStatusMessage(`Active profile set to ${outputProfileLabel(nextProfile)}.`);
  };

  const handleToggleUiElement = (key: keyof AgentUiElements) => {
    const next = saveAgentBehaviorConfig({
      ...behaviorConfig,
      uiElements: {
        ...behaviorConfig.uiElements,
        [key]: !behaviorConfig.uiElements[key],
      },
    });
    setBehaviorConfig(next);
  };

  const handleSaveDirectives = () => {
    const sanitized = sanitizeCustomOutputPrompt(directivesDraft);
    const nextProfile: AgentOutputProfile =
      sanitized && outputProfile === 'concise'
        ? 'custom'
        : !sanitized && outputProfile === 'custom'
          ? 'concise'
          : outputProfile;
    setDirectivesDraft(sanitized);
    setCustomOutputPrompt(sanitized);
    setOutputProfile(nextProfile);
    saveOutputProfileSettings(nextProfile, sanitized);
    setStatusMessage(
      sanitized
        ? 'Saved custom response style instructions.'
        : 'Cleared custom response instructions.',
    );
  };

  const showOutputInBox = behaviorConfig.uiElements.showOutputStyleControl;
  const otherUiControls = AGENT_UI_ELEMENT_OPTIONS.filter(
    (item) => item.key !== 'showOutputStyleControl',
  );

  return (
    <div className="ab-simple-stack">
      <div className="ab-section-header-row">
        <div className="settings-section-heading">
          <h2 id="settings-output-profile-title">Response Style &amp; Output Profiles</h2>
          <p>Select how directly Orvix writes answers and choose whether this button appears in the Agent input box.</p>
        </div>
        <div className="ab-inline-switch-wrap">
          <span className="ab-inline-switch-label">Show in input box</span>
          <button
            type="button"
            role="switch"
            aria-checked={showOutputInBox}
            aria-label="Show response style button in Agent input box"
            className={`toggle${showOutputInBox ? ' on' : ''}`}
            onClick={() => handleToggleUiElement('showOutputStyleControl')}
          >
            <span />
          </button>
        </div>
      </div>

      <div className="settings-output-grid" role="radiogroup" aria-label="Agent response output profile">
        {AGENT_OUTPUT_PROFILES.map((option) => {
          const active = outputProfile === option.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={active}
              className={`settings-output-card${active ? ' is-selected' : ''}`}
              onClick={() => handleSelectOutputProfile(option.value)}
            >
              <div className="settings-output-card-top">
                <strong>{option.label}</strong>
                <span className={`settings-output-badge${active ? ' is-active' : ''}`}>{option.badge}</span>
              </div>
              <p>{option.summary}</p>
            </button>
          );
        })}
      </div>

      <div className="settings-output-custom">
        <div className="settings-output-custom-header">
          <label htmlFor="settings-custom-output-prompt">Custom style instructions (optional)</label>
          <span>{directivesDraft.length} / {MAX_AGENT_OUTPUT_CUSTOM_PROMPT_LENGTH}</span>
        </div>
        <textarea
          id="settings-custom-output-prompt"
          className="settings-output-textarea"
          rows={3}
          maxLength={MAX_AGENT_OUTPUT_CUSTOM_PROMPT_LENGTH}
          value={directivesDraft}
          placeholder="e.g. Answer in TypeScript diffs only, explain only non-obvious gotchas, never use bullet lists."
          onChange={(event) => {
            setDirectivesDraft(event.target.value);
            if (statusMessage) setStatusMessage('');
          }}
        />
        <div className="settings-output-custom-actions">
          <button
            type="button"
            className="settings-action-btn"
            onClick={handleSaveDirectives}
          >
            Save style preference
          </button>
          {directivesDraft && (
            <button
              type="button"
              className="settings-action-btn"
              onClick={() => {
                setDirectivesDraft('');
                setCustomOutputPrompt('');
                const nextProfile: AgentOutputProfile =
                  outputProfile === 'custom' ? 'concise' : outputProfile;
                setOutputProfile(nextProfile);
                saveOutputProfileSettings(nextProfile, '');
                setStatusMessage('Cleared custom instructions.');
              }}
            >
              Clear
            </button>
          )}
          {statusMessage && <span className="settings-fast-status">{statusMessage}</span>}
        </div>
      </div>

      <div className="ab-ui-controls-section">
        <div className="settings-section-heading">
          <h3>Agent Input Box &amp; Toolbar Controls</h3>
          <p>Turn individual buttons on or off in the Agent workspace.</p>
        </div>
        <div className="settings-rows">
          {otherUiControls.map((item) => {
            const visible = behaviorConfig.uiElements[item.key];
            return (
              <div key={item.key} className="settings-row">
                <div className="settings-row-copy">
                  <strong>{item.label}</strong>
                  <p>{item.description}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={visible}
                  aria-label={item.label}
                  className={`toggle${visible ? ' on' : ''}`}
                  onClick={() => handleToggleUiElement(item.key)}
                >
                  <span />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
