import { useEffect, useRef, useState } from "react";
import { Check, KeyRound, Pencil, RotateCcw, Trash2, X } from "lucide-react";
import type { AgentApiKeyMutation } from "../desktop";
import { API_MODELS, REQUESTY_DAILY_LIMIT, type ApiModel } from "./agentProviderCatalogs";

export type OpenCodeKeyStatus = Awaited<ReturnType<NonNullable<Window["orvixDesktop"]>["getOpenCodeStatus"]>> | null;

const TIERS = ['google', 'nara', 'groq', 'cerebras', 'routeway', 'requesty', 'inception'] as const;

const TIER_META: Record<ApiModel['credentialTier'], { tabLabel: string; cardTitle: string; mark: string; noteSuffix: string }> = {
  google: { tabLabel: 'Google', cardTitle: 'Google Gemini', mark: 'G', noteSuffix: '' },
  nara: { tabLabel: 'Nara Router', cardTitle: 'Nara Router', mark: 'N', noteSuffix: ' · Official endpoint configured' },
  groq: { tabLabel: 'Groq', cardTitle: 'Groq', mark: 'Gr', noteSuffix: '' },
  cerebras: { tabLabel: 'Cerebras', cardTitle: 'Cerebras', mark: 'C', noteSuffix: '' },
  routeway: { tabLabel: 'Routeway', cardTitle: 'Routeway', mark: 'R', noteSuffix: ' · Free models' },
  requesty: { tabLabel: 'Requesty', cardTitle: 'Requesty', mark: 'Rq', noteSuffix: ' · Free models' },
  inception: { tabLabel: 'Inception AI', cardTitle: 'Inception AI', mark: 'In', noteSuffix: ' · Mercury 3 chat' },
};

interface AgentKeyDialogProps {
  open: boolean;
  keyStatus: OpenCodeKeyStatus;
  onKeyStatusChange: (next: OpenCodeKeyStatus) => void;
  selectedTier: ApiModel['credentialTier'];
  onSelectedTierChange: (tier: ApiModel['credentialTier']) => void;
  onClearDashboardNotice: () => void;
  onClose: () => void;
}

/**
 * Modal dialog for configuring API provider keys without causing keystroke
 * re-renders in the main AgentDashboard tree.
 */
export default function AgentKeyDialog({
  open,
  keyStatus,
  onKeyStatusChange,
  selectedTier,
  onSelectedTierChange,
  onClearDashboardNotice,
  onClose,
}: AgentKeyDialogProps) {
  const [goKeyDraft, setGoKeyDraft] = useState("");
  const [kiloKeyDraft, setKiloKeyDraft] = useState("");
  const [apiKeyDrafts, setApiKeyDrafts] = useState<Record<ApiModel['credentialTier'], string>>({
    google: '', groq: '', cerebras: '', nara: '', routeway: '', requesty: '', inception: '',
  });
  const [apiKeyLabel, setApiKeyLabel] = useState('');
  const [editingApiKeyId, setEditingApiKeyId] = useState<string | null>(null);
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyFeedback, setKeyFeedback] = useState('');
  const [keyError, setKeyError] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const refresh = () => {
      void window.orvixDesktop?.getOpenCodeStatus().then(status => {
        if (active) onKeyStatusChange(status);
      }).catch(() => {});
    };
    const refreshIfVisible = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      refresh();
    };
    refresh();
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && (document.hidden || !document.hasFocus())) return;
      refresh();
    }, 12000);
    window.addEventListener('focus', refreshIfVisible);
    document.addEventListener('visibilitychange', refreshIfVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshIfVisible);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    };
  }, [open, onKeyStatusChange]);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previous = document.activeElement as HTMLElement | null;
    const focusable = () =>
      Array.from(dialog.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), summary, [tabindex="0"]'))
        .filter(item => item.offsetParent !== null && item.checkVisibility());
    focusable()[0]?.focus();
    const handleKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
      if (event.key !== 'Tab') return;
      const elements = focusable();
      const first = elements[0];
      const last = elements.at(-1);
      if (!dialog.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('keydown', handleKey);
      previous?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  const saveGoKey = async () => {
    const key = goKeyDraft;
    if (!key.trim()) return;
    try {
      const status = await window.orvixDesktop!.setOpenCodeKey("go", key);
      onKeyStatusChange(status);
      setKeyError("");
      setGoKeyDraft("");
      onClearDashboardNotice();
    } catch (error) {
      setKeyError(error instanceof Error ? error.message : "Could not save the key.");
    }
  };

  const saveKiloKey = async () => {
    if (!kiloKeyDraft.trim()) return;
    try {
      onKeyStatusChange(await window.orvixDesktop!.setOpenCodeKey('kilo', kiloKeyDraft));
      setKiloKeyDraft('');
      setKeyError('');
      onClearDashboardNotice();
    } catch (error) {
      setKeyError(error instanceof Error ? error.message : 'Could not save the Kilo key.');
    }
  };

  const changeApiKey = async (tier: ApiModel['credentialTier'], input: AgentApiKeyMutation) => {
    if (keyBusy) return false;
    setKeyBusy(true);
    setKeyError('');
    setKeyFeedback('');
    try {
      onKeyStatusChange(await window.orvixDesktop!.changeAgentProviderKey(tier, input));
      if (input.operation === 'remove' && input.id === editingApiKeyId) {
        setEditingApiKeyId(null);
        setApiKeyLabel('');
        setApiKeyDrafts(current => ({ ...current, [tier]: '' }));
      }
      setKeyFeedback(
        input.operation === 'add'
          ? 'Key added to .env.'
          : input.operation === 'update'
            ? 'Key replaced in .env.'
            : input.operation === 'remove'
              ? 'Key removed.'
              : 'Key status updated.',
      );
      return true;
    } catch (error) {
      setKeyError(error instanceof Error ? error.message : 'Could not update this key.');
      return false;
    } finally {
      setKeyBusy(false);
    }
  };

  const saveApiKey = async (tier: ApiModel['credentialTier']) => {
    if (!apiKeyDrafts[tier].trim()) return;
    if (await changeApiKey(tier, { operation: editingApiKeyId ? 'update' : 'add', id: editingApiKeyId ?? undefined, label: apiKeyLabel, key: apiKeyDrafts[tier] })) {
      setApiKeyDrafts(current => ({ ...current, [tier]: '' }));
      setApiKeyLabel('');
      setEditingApiKeyId(null);
      onClearDashboardNotice();
    }
  };

  const removeKey = async (tier: "zen" | "go" | "kilo") => {
    try {
      onKeyStatusChange(await window.orvixDesktop!.setOpenCodeKey(tier, ""));
      setKeyError("");
    } catch (error) {
      setKeyError(error instanceof Error ? error.message : "Could not remove the key.");
    }
  };

  const meta = TIER_META[selectedTier];
  const count = API_MODELS.filter(model => model.credentialTier === selectedTier).length;
  const status = keyStatus?.[selectedTier];
  const keys = status?.keys ?? [];
  const ready = keys.filter(key => key.status === 'ready').length;
  const configuredLabel = keys.length ? `${ready} ready · ${keys.length} keys` : 'No keys yet';

  return (
    <div className="agent-key-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={dialogRef} className="agent-key-dialog" role="dialog" aria-modal="true" aria-labelledby="agent-key-title">
        <div className="agent-key-dialog-head">
          <div>
            <KeyRound size={18} />
            <div>
              <h2 id="agent-key-title">Provider connections</h2>
              <span>Manage the models available to your Agent</span>
            </div>
          </div>
          <button onClick={onClose} aria-label="Close provider settings"><X size={17} /></button>
        </div>

        <div className="agent-key-storage-note">
          <span className="agent-key-storage-dot" />
          <p>Keys save locally in <code>.env</code>. Keep this plaintext file private.</p>
        </div>

        <div
          className="agent-key-provider-tabs"
          role="tablist"
          aria-label="API provider settings"
          onKeyDown={event => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
            if (!tabs.length) return;
            const index = tabs.indexOf(document.activeElement as HTMLButtonElement);
            const next = event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? tabs.length - 1
                : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
            event.preventDefault();
            tabs[next]?.focus();
            tabs[next]?.click();
          }}
        >
          {TIERS.map(tier => (
            <button
              type="button"
              key={tier}
              role="tab"
              id={`agent-key-tab-${tier}`}
              aria-selected={selectedTier === tier}
              aria-controls={`agent-key-panel-${tier}`}
              disabled={keyBusy}
              className={selectedTier === tier ? 'selected' : ''}
              onClick={() => {
                setApiKeyDrafts(current => ({ ...current, [selectedTier]: '' }));
                onSelectedTierChange(tier);
                setApiKeyLabel('');
                setEditingApiKeyId(null);
                setKeyFeedback('');
                setKeyError('');
              }}
            >
              <span>{TIER_META[tier].tabLabel}</span>
              <small>{keyStatus?.[tier]?.keys?.length ?? 0}</small>
            </button>
          ))}
        </div>

        <div className="agent-provider-cards is-single">
          <section className={`agent-provider-card${ready ? ' is-connected' : ''}`} key={selectedTier} id={`agent-key-panel-${selectedTier}`} role="tabpanel" aria-labelledby={`agent-key-tab-${selectedTier}`}>
            <header className="agent-provider-card-head">
              <div className={`agent-provider-mark is-${selectedTier}`} aria-hidden="true">{meta.mark}</div>
              <div className="agent-provider-card-title">
                <strong>{meta.cardTitle}</strong>
                <span>{count} listed models{meta.noteSuffix}</span>
              </div>
              <span className={`agent-provider-status${ready ? ' is-connected' : ''}`}><i />{configuredLabel}</span>
            </header>

            <div className="agent-key-rotation-note">
              <RotateCcw size={13} aria-hidden="true" />
              <p>
                {selectedTier === 'routeway'
                  ? 'Free access: 5 requests/minute, 200/day, one request at a time. Tasks share a queue and respect provider cooldowns. Additional keys do not increase a shared account quota.'
                  : selectedTier === 'requesty'
                    ? `Free tier: up to ${REQUESTY_DAILY_LIMIT} requests per day. Orvix serializes calls and respects provider cooldowns; model availability can change. Free-plan prompts may be used for training by Requesty or the upstream provider, so avoid sensitive content.`
                    : selectedTier === 'inception'
                      ? 'Mercury 3 is the currently listed general chat model. Inception says new API keys include a 100 million token grant; account eligibility and remaining usage are provider-managed.'
                      : 'Keys rotate in order for new model requests. Limited keys cool down; invalid and paused keys are skipped. Keys on the same account may share quota.'}
              </p>
            </div>

            <div className="agent-provider-key-list" aria-label={`${meta.cardTitle} saved keys`}>
              {keys.length ? keys.map(key => (
                <div className={`agent-provider-key-item is-${key.status}`} key={key.id}>
                  <div className="agent-provider-key-info">
                    <div>
                      <strong>{key.label}</strong>
                      <code>{key.maskedKey}</code>
                      <span className={`agent-key-state is-${key.status}`}>
                        {key.status === 'cooldown'
                          ? `Cooldown · ${Math.max(1, Math.ceil((key.cooldownUntil - Date.now()) / 1000))}s`
                          : key.status === 'ready'
                            ? 'Ready'
                            : key.status === 'invalid'
                              ? 'Invalid key'
                              : 'Paused'}
                      </span>
                    </div>
                    <small>{key.successes} completed · {key.failures} failed · this app session{key.source === 'environment' ? ' · Environment-managed' : ''}</small>
                  </div>
                  {key.source !== 'environment' && (
                    <div className="agent-provider-key-actions">
                      <button type="button" disabled={keyBusy} onClick={() => void changeApiKey(selectedTier, { operation: 'toggle', id: key.id })} aria-label={`${key.enabled ? 'Pause' : 'Resume'} ${key.label}`}>{key.enabled ? 'Pause' : 'Resume'}</button>
                      <button
                        type="button"
                        disabled={keyBusy}
                        title={`Replace ${key.label}`}
                        aria-label={`Replace ${key.label}`}
                        onClick={() => {
                          setEditingApiKeyId(key.id);
                          setApiKeyLabel(key.label);
                          setApiKeyDrafts(current => ({ ...current, [selectedTier]: '' }));
                          setKeyFeedback('');
                        }}
                      >
                        <Pencil size={13} />
                      </button>
                      <button type="button" className="is-remove" disabled={keyBusy} title={`Remove ${key.label}`} aria-label={`Remove ${key.label}`} onClick={() => void changeApiKey(selectedTier, { operation: 'remove', id: key.id })}><Trash2 size={13} /></button>
                    </div>
                  )}
                </div>
              )) : (
                <div className="agent-provider-key-empty">
                  <KeyRound size={20} />
                  <strong>Add your first {meta.cardTitle} key</strong>
                  <span>You can add more keys at any time. No application key-count limit.</span>
                </div>
              )}
            </div>

            <form className="agent-provider-add-key" onSubmit={event => { event.preventDefault(); void saveApiKey(selectedTier); }}>
              <div className="agent-provider-add-key-heading">
                <strong>{editingApiKeyId ? 'Replace a key' : 'Add another key'}</strong>
                {editingApiKeyId && (
                  <button type="button" disabled={keyBusy} onClick={() => { setEditingApiKeyId(null); setApiKeyLabel(''); setApiKeyDrafts(current => ({ ...current, [selectedTier]: '' })); }}>Cancel</button>
                )}
              </div>
              <div className="agent-provider-key-field">
                <label htmlFor={`agent-${selectedTier}-label`}>Name <span>(optional)</span></label>
                <input id={`agent-${selectedTier}-label`} type="text" maxLength={80} autoComplete="off" placeholder="e.g. Personal project" value={apiKeyLabel} disabled={keyBusy} onChange={event => setApiKeyLabel(event.target.value)} />
              </div>
              <div className="agent-provider-key-field">
                <label htmlFor={`agent-${selectedTier}-key`}>API key</label>
                <div className="agent-key-input-line">
                  <input
                    id={`agent-${selectedTier}-key`}
                    type="password"
                    autoComplete="new-password"
                    spellCheck={false}
                    aria-label={`${meta.cardTitle} API key`}
                    placeholder={editingApiKeyId ? 'Paste the replacement key' : 'Paste a new API key'}
                    value={apiKeyDrafts[selectedTier]}
                    disabled={keyBusy}
                    onChange={event => setApiKeyDrafts(current => ({ ...current, [selectedTier]: event.target.value }))}
                  />
                  <button type="submit" disabled={keyBusy || !apiKeyDrafts[selectedTier].trim()}>
                    {keyBusy ? 'Saving…' : editingApiKeyId ? 'Replace key' : 'Add key'}
                  </button>
                </div>
              </div>
            </form>
          </section>
        </div>

        <details className="agent-key-other-providers">
          <summary>Other provider credentials</summary>
          <div className="agent-key-row">
            <div>
              <strong>OpenCode Zen Free</strong>
              <span className="is-configured">Official agent connection · no API key needed</span>
            </div>
          </div>
          <div className="agent-key-row">
            <div>
              <strong>OpenCode Go</strong>
              <span className={keyStatus?.go.configured ? 'is-configured' : ''}>
                {keyStatus?.go.configured ? (keyStatus.go.fromEnvironment ? 'Configured from environment' : 'Configured securely on this device') : 'No key added'}
              </span>
            </div>
            {!keyStatus?.go.fromEnvironment && (
              <div className="agent-key-input-line">
                <input type="password" autoComplete="new-password" spellCheck={false} aria-label="OpenCode Go API key" placeholder={keyStatus?.go.configured ? 'Replace key' : 'Paste API key'} value={goKeyDraft} onChange={event => setGoKeyDraft(event.target.value)} />
                <button onClick={() => void saveGoKey()} disabled={!goKeyDraft.trim()}>Save</button>
              </div>
            )}
            {keyStatus?.go.configured && !keyStatus.go.fromEnvironment && (
              <button className="agent-remove-key" onClick={() => void removeKey('go')}>Remove saved key</button>
            )}
          </div>
          <div className="agent-key-row">
            <div>
              <strong>Kilo</strong>
              <span className={keyStatus?.kilo?.configured ? 'is-configured' : ''}>
                {keyStatus?.kilo?.configured ? (keyStatus.kilo.fromEnvironment ? 'Configured from environment' : 'Configured securely on this device') : 'No key added'}
              </span>
            </div>
            {!keyStatus?.kilo?.fromEnvironment && (
              <div className="agent-key-input-line">
                <input type="password" autoComplete="new-password" spellCheck={false} aria-label="Kilo API key" placeholder={keyStatus?.kilo?.configured ? 'Replace key' : 'Paste API key'} value={kiloKeyDraft} onChange={event => setKiloKeyDraft(event.target.value)} />
                <button onClick={() => void saveKiloKey()} disabled={!kiloKeyDraft.trim()}>Save</button>
              </div>
            )}
            {keyStatus?.kilo?.configured && !keyStatus.kilo.fromEnvironment && (
              <button className="agent-remove-key" onClick={() => void removeKey('kilo')}>Remove saved key</button>
            )}
          </div>
        </details>

        {keyFeedback && <p className="agent-key-feedback" role="status"><Check size={13} />{keyFeedback}</p>}
        <p className="agent-key-security-note">Keys are sent only to the selected provider. They are never shown after saving.</p>
        {keyError && <p className="agent-response-error" role="alert">{keyError}</p>}
      </div>
    </div>
  );
}
