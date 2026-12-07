import { useState, useEffect, useCallback, useMemo } from "react";
import {
  KeyRound,
  RotateCcw,
  Check,
  AlertCircle,
  Pause,
  Play,
  Trash2,
  Plus,
  ShieldCheck,
  Zap,
  Clock,
  X,
} from "lucide-react";
import type { AgentProviderKeyStatus, AgentApiKey } from "../desktop";
import "./api-manager.css";

type ProviderTier =
  | "google"
  | "groq"
  | "cerebras"
  | "nara"
  | "routeway"
  | "requesty"
  | "inception";

interface ProviderConfig {
  id: ProviderTier;
  name: string;
  avatarClass: string;
  avatarLabel: string;
  description: string;
  modelsInfo: string;
}

const PROVIDERS: ProviderConfig[] = [
  {
    id: "google",
    name: "Google Gemini",
    avatarClass: "is-google",
    avatarLabel: "G",
    description: "Gemini 3.8 Flash, 3.6 Flash, 3.5 Flash-Lite, and 3.8 Pro models for fast multimodal tasks.",
    modelsInfo: "4 listed models · Tool calling",
  },
  {
    id: "groq",
    name: "Groq",
    avatarClass: "is-groq",
    avatarLabel: "Gr",
    description: "LPU-accelerated ultra-low latency inference for Llama 3.3 70B and fast completion models.",
    modelsInfo: "LPU inference engine · Fast token rate",
  },
  {
    id: "cerebras",
    name: "Cerebras",
    avatarClass: "is-cerebras",
    avatarLabel: "C",
    description: "Wafer-Scale Engine (CS-3) inference delivering lightning-fast token output rates.",
    modelsInfo: "CS-3 Wafer-Scale · Instant streaming",
  },
  {
    id: "nara",
    name: "Nara Router",
    avatarClass: "is-nara",
    avatarLabel: "N",
    description: "Multi-model routing gateway with automatic model tiering and prompt optimizations.",
    modelsInfo: "Smart routing gateway · Cooldown managed",
  },
  {
    id: "routeway",
    name: "Routeway",
    avatarClass: "is-routeway",
    avatarLabel: "R",
    description: "Routeway model router providing access to fast free models and community tiers.",
    modelsInfo: "Free tier models · 5 req/min, 200/day",
  },
  {
    id: "requesty",
    name: "Requesty",
    avatarClass: "is-requesty",
    avatarLabel: "Rq",
    description: "Requesty multi-provider router with daily free allowance and fallback handling.",
    modelsInfo: "Router integration · Daily free quota",
  },
  {
    id: "inception",
    name: "Inception AI",
    avatarClass: "is-inception",
    avatarLabel: "In",
    description: "Mercury 3 conversational models with high reasoning and extended context windows.",
    modelsInfo: "Mercury 3 · 100M token grant tier",
  },
];

export default function ApiManagerPage() {
  const [status, setStatus] = useState<AgentProviderKeyStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<string>("all");
  const [expandedAddTier, setExpandedAddTier] = useState<string | null>(null);
  const [draftKey, setDraftKey] = useState<Record<string, string>>({});
  const [draftLabel, setDraftLabel] = useState<Record<string, string>>({});
  const [submittingTier, setSubmittingTier] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const fetchStatus = useCallback(async () => {
    if (!window.orvixDesktop?.getOpenCodeStatus) {
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setError(null);
      const res = await window.orvixDesktop.getOpenCodeStatus();
      setStatus(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load API keys.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  // Tick for cooldown remaining countdowns
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const totalKeys = useMemo(() => {
    if (!status) return 0;
    return PROVIDERS.reduce((acc, p) => acc + (status[p.id]?.keys?.length ?? 0), 0);
  }, [status]);

  const readyKeys = useMemo(() => {
    if (!status) return 0;
    return PROVIDERS.reduce((acc, p) => {
      const keys = status[p.id]?.keys ?? [];
      return acc + keys.filter((k) => k.status === "ready").length;
    }, 0);
  }, [status]);

  const cooldownOrPausedKeys = useMemo(() => {
    if (!status) return 0;
    return PROVIDERS.reduce((acc, p) => {
      const keys = status[p.id]?.keys ?? [];
      return acc + keys.filter((k) => k.status === "cooldown" || k.status === "paused").length;
    }, 0);
  }, [status]);

  const handleToggleKey = async (tier: ProviderTier, key: AgentApiKey) => {
    if (!window.orvixDesktop?.changeAgentProviderKey) return;
    try {
      setError(null);
      const updated = await window.orvixDesktop.changeAgentProviderKey(tier, {
        operation: "toggle",
        id: key.id,
      });
      setStatus(updated);
      setFeedback(`Key "${key.label}" ${key.enabled ? "paused" : "resumed"}.`);
      setTimeout(() => setFeedback(null), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to toggle key.");
    }
  };

  const handleRemoveKey = async (tier: ProviderTier, key: AgentApiKey) => {
    if (!window.orvixDesktop?.changeAgentProviderKey) return;
    try {
      setError(null);
      const updated = await window.orvixDesktop.changeAgentProviderKey(tier, {
        operation: "remove",
        id: key.id,
      });
      setStatus(updated);
      setFeedback(`Key "${key.label}" removed.`);
      setTimeout(() => setFeedback(null), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove key.");
    }
  };

  const handleAddKey = async (tier: ProviderTier) => {
    const key = draftKey[tier]?.trim();
    const label = draftLabel[tier]?.trim();
    if (!key || !window.orvixDesktop?.changeAgentProviderKey) return;

    try {
      setSubmittingTier(tier);
      setError(null);
      const updated = await window.orvixDesktop.changeAgentProviderKey(tier, {
        operation: "add",
        key,
        label: label || undefined,
      });
      setStatus(updated);
      setDraftKey((prev) => ({ ...prev, [tier]: "" }));
      setDraftLabel((prev) => ({ ...prev, [tier]: "" }));
      setExpandedAddTier(null);
      setFeedback(`Added new key for ${tier.toUpperCase()}.`);
      setTimeout(() => setFeedback(null), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add key.");
    } finally {
      setSubmittingTier(null);
    }
  };

  const visibleProviders = useMemo(() => {
    if (activeTab === "all") return PROVIDERS;
    return PROVIDERS.filter((p) => p.id === activeTab);
  }, [activeTab]);

  return (
    <div className="api-manager-page">
      {/* Compact Header */}
      <header className="api-manager-header">
        <div className="api-manager-title-group">
          <div className="api-manager-eyebrow">
            <i />
            <span>API CREDENTIALS & ROTATION</span>
          </div>
          <h1>API Manager</h1>
          <p>
            Monitor active provider keys, pool status, round-robin failover, and rate limits.
          </p>
        </div>
        <div className="api-manager-header-actions">
          <button
            type="button"
            className="api-manager-refresh-btn"
            onClick={() => void fetchStatus()}
            disabled={loading}
          >
            <RotateCcw size={12} className={loading ? "animate-spin" : ""} />
            <span>{loading ? "Refreshing…" : "Refresh"}</span>
          </button>
        </div>
      </header>

      {/* Global Alerts */}
      {feedback && (
        <div className="api-manager-feedback" role="status">
          <Check size={13} />
          <span>{feedback}</span>
        </div>
      )}
      {error && (
        <div className="api-manager-error" role="alert">
          <AlertCircle size={13} />
          <span>{error}</span>
        </div>
      )}

      {/* Sleek Top Metrics Bento Row */}
      <div className="api-manager-stats-row">
        <div className="api-manager-stat-card">
          <span className="api-manager-stat-label">
            <KeyRound size={13} />
            <span>Total Keys</span>
          </span>
          <span className="api-manager-stat-value">{totalKeys}</span>
          <span className="api-manager-stat-sub">Across 7 providers</span>
        </div>

        <div className="api-manager-stat-card">
          <span className="api-manager-stat-label is-ready">
            <ShieldCheck size={13} />
            <span>Active & Ready</span>
          </span>
          <span className="api-manager-stat-value is-ready">{readyKeys}</span>
          <span className="api-manager-stat-sub">Ready for requests</span>
        </div>

        <div className="api-manager-stat-card">
          <span className="api-manager-stat-label is-warn">
            <Clock size={13} />
            <span>Cooldown / Paused</span>
          </span>
          <span className="api-manager-stat-value is-warn">{cooldownOrPausedKeys}</span>
          <span className="api-manager-stat-sub">In timeout or paused</span>
        </div>

        <div className="api-manager-stat-card">
          <span className="api-manager-stat-label is-info">
            <Zap size={13} />
            <span>Key Failover</span>
          </span>
          <span className="api-manager-stat-value is-text">Auto Round-Robin</span>
          <span className="api-manager-stat-sub">429/401 pool retry active</span>
        </div>
      </div>

      {/* Compact Tab Filter Bar */}
      <div className="api-manager-tabs-bar" role="tablist">
        <button
          type="button"
          className={`api-manager-tab${activeTab === "all" ? " is-active" : ""}`}
          onClick={() => setActiveTab("all")}
        >
          <span>All Providers</span>
          <span className="api-manager-tab-badge">{totalKeys}</span>
        </button>

        {PROVIDERS.map((provider) => {
          const keysCount = status?.[provider.id]?.keys?.length ?? 0;
          return (
            <button
              key={provider.id}
              type="button"
              className={`api-manager-tab${activeTab === provider.id ? " is-active" : ""}`}
              onClick={() => setActiveTab(provider.id)}
            >
              <span>{provider.name}</span>
              {keysCount > 0 && <span className="api-manager-tab-badge">{keysCount}</span>}
            </button>
          );
        })}

        <button
          type="button"
          className={`api-manager-tab${activeTab === "platforms" ? " is-active" : ""}`}
          onClick={() => setActiveTab("platforms")}
        >
          <span>OpenCode & Kilo</span>
        </button>
      </div>

      {/* 2-Column Bento Grid: 2 per line */}
      {activeTab !== "platforms" ? (
        <div className="api-manager-providers-grid">
          {visibleProviders.map((provider) => {
            const providerStatus = status?.[provider.id];
            const keys = providerStatus?.keys ?? [];
            const readyCount = keys.filter((k) => k.status === "ready").length;
            const isAddOpen = expandedAddTier === provider.id;

            return (
              <div key={provider.id} className="api-manager-card">
                {/* Card Header */}
                <div className="api-manager-card-head">
                  <div className="api-manager-card-brand">
                    <span className={`api-manager-card-avatar ${provider.avatarClass}`}>
                      {provider.avatarLabel}
                    </span>
                    <div className="api-manager-card-meta">
                      <strong>{provider.name}</strong>
                      <span>{provider.modelsInfo}</span>
                    </div>
                  </div>

                  <div className="api-manager-card-badges">
                    <span
                      className={`api-manager-status-pill${
                        readyCount > 0 ? " is-ready" : keys.length ? " is-cooldown" : ""
                      }`}
                    >
                      <i />
                      <span>
                        {keys.length === 0
                          ? "0 keys"
                          : `${readyCount}/${keys.length} ready`}
                      </span>
                    </span>
                  </div>
                </div>

                <p className="api-manager-card-desc">{provider.description}</p>

                {/* Key Listing */}
                <div className="api-manager-key-list">
                  {keys.length > 0 ? (
                    keys.map((key) => {
                      const isCooldown = key.status === "cooldown";
                      const cooldownRemaining = isCooldown
                        ? Math.max(0, Math.ceil((key.cooldownUntil - now) / 1000))
                        : 0;

                      return (
                        <div
                          key={key.id}
                          className={`api-manager-key-row${
                            key.status === "invalid" ? " is-invalid" : ""
                          }`}
                        >
                          <div className="api-manager-key-info">
                            <div className="api-manager-key-title-line">
                              <strong>{key.label || "Key"}</strong>
                              <span className="api-manager-key-code">{key.maskedKey}</span>
                              <span className={`api-manager-status-pill is-${key.status}`}>
                                <i />
                                <span>
                                  {isCooldown
                                    ? `${cooldownRemaining}s`
                                    : key.status === "ready"
                                    ? "Ready"
                                    : key.status === "paused"
                                    ? "Paused"
                                    : "Invalid"}
                                </span>
                              </span>
                              <span className="api-manager-key-source">{key.source}</span>
                            </div>

                            <div className="api-manager-key-meta-line">
                              <span>
                                {key.successes} ok · {key.failures} err · {key.attempts} req
                              </span>
                            </div>
                          </div>

                          <div className="api-manager-key-actions">
                            {key.source !== "environment" && (
                              <>
                                <button
                                  type="button"
                                  className="api-manager-btn-toggle"
                                  onClick={() => void handleToggleKey(provider.id, key)}
                                  title={key.enabled ? "Pause key" : "Resume key"}
                                >
                                  {key.enabled ? <Pause size={11} /> : <Play size={11} />}
                                  <span>{key.enabled ? "Pause" : "Run"}</span>
                                </button>
                                <button
                                  type="button"
                                  className="api-manager-btn-remove"
                                  onClick={() => void handleRemoveKey(provider.id, key)}
                                  title="Remove key"
                                  aria-label="Remove key"
                                >
                                  <Trash2 size={12} />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <div className="api-manager-empty-state">
                      <KeyRound size={18} />
                      <strong>No keys added</strong>
                      <p>Add a key to enable this provider in the Agent.</p>
                    </div>
                  )}
                </div>

                {/* Collapsible Add Key Section */}
                {isAddOpen ? (
                  <form
                    className="api-manager-add-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleAddKey(provider.id);
                    }}
                  >
                    <div className="api-manager-add-heading">
                      <span>Add new {provider.name} key</span>
                      <button
                        type="button"
                        className="api-manager-btn-close-form"
                        onClick={() => setExpandedAddTier(null)}
                      >
                        <X size={12} />
                      </button>
                    </div>
                    <div className="api-manager-add-inputs">
                      <input
                        type="text"
                        className="api-manager-input"
                        placeholder="Label (optional)"
                        value={draftLabel[provider.id] || ""}
                        onChange={(e) =>
                          setDraftLabel((prev) => ({ ...prev, [provider.id]: e.target.value }))
                        }
                      />
                      <input
                        type="password"
                        className="api-manager-input"
                        placeholder="Paste API key"
                        value={draftKey[provider.id] || ""}
                        onChange={(e) =>
                          setDraftKey((prev) => ({ ...prev, [provider.id]: e.target.value }))
                        }
                        autoComplete="new-password"
                      />
                      <button
                        type="submit"
                        className="api-manager-btn-submit"
                        disabled={submittingTier === provider.id || !draftKey[provider.id]?.trim()}
                      >
                        <Plus size={12} />
                        <span>{submittingTier === provider.id ? "Saving…" : "Save"}</span>
                      </button>
                    </div>
                  </form>
                ) : (
                  <button
                    type="button"
                    className="api-manager-btn-open-add"
                    onClick={() => setExpandedAddTier(provider.id)}
                  >
                    <Plus size={12} />
                    <span>Add key to pool</span>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        /* OpenCode & Kilo Platform Status - 2 per line */
        <div className="api-manager-providers-grid">
          <div className="api-manager-card">
            <div className="api-manager-card-head">
              <div className="api-manager-card-brand">
                <span className="api-manager-card-avatar is-opencode">OC</span>
                <div className="api-manager-card-meta">
                  <strong>OpenCode Zen (Free Tier)</strong>
                  <span>Official Agent Connection · Built-in Gateway</span>
                </div>
              </div>
              <span className="api-manager-status-pill is-ready">
                <i />
                <span>Connected</span>
              </span>
            </div>
            <p className="api-manager-card-desc">
              OpenCode Zen provides free community models (Big Pickle, MiMo-V2.6 Flash, Nemotron 3 Ultra, Step 5 Preview) out of the box with zero key required.
            </p>
          </div>

          <div className="api-manager-card">
            <div className="api-manager-card-head">
              <div className="api-manager-card-brand">
                <span className="api-manager-card-avatar is-opencode">Go</span>
                <div className="api-manager-card-meta">
                  <strong>OpenCode Go Plan</strong>
                  <span>DeepSeek V4.1, Grok 4.7, GPT-6 Luna, GLM-5.3</span>
                </div>
              </div>
              <span
                className={`api-manager-status-pill${
                  status?.go?.configured ? " is-ready" : ""
                }`}
              >
                <i />
                <span>
                  {status?.go?.configured
                    ? status.go.fromEnvironment
                      ? "Configured (Env)"
                      : "Configured (Secure)"
                    : "Public fallback"}
                </span>
              </span>
            </div>
            <p className="api-manager-card-desc">
              OpenCode Go models can run with or without a private key. If no key is configured, Orvix automatically pulls from the public Go catalog.
            </p>
          </div>

          <div className="api-manager-card">
            <div className="api-manager-card-head">
              <div className="api-manager-card-brand">
                <span className="api-manager-card-avatar is-kilo">K</span>
                <div className="api-manager-card-meta">
                  <strong>Kilo Gateway</strong>
                  <span>Multi-model reasoning gateway with granular thinking</span>
                </div>
              </div>
              <span
                className={`api-manager-status-pill${
                  status?.kilo?.configured ? " is-ready" : ""
                }`}
              >
                <i />
                <span>
                  {status?.kilo?.configured
                    ? status.kilo.fromEnvironment
                      ? "Configured (Env)"
                      : "Configured (Secure)"
                    : "No key configured"}
                </span>
              </span>
            </div>
            <p className="api-manager-card-desc">
              Connect your Kilo Code account to route agent requests through the Kilo gateway with custom thinking depth.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
