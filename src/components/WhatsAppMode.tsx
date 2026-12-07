import { useEffect, useState, useMemo } from "react";
import {
  Activity, Bot, Check, CheckCircle2,
  Eye, EyeOff, Globe, MessageSquare, PhoneForwarded, Power, Radio, Search,
  Settings2, ShieldCheck, Sparkles, Terminal,
  Users, Wrench, X, Zap, Plus, Star, Phone
} from "lucide-react";
import {
  fetchModes,
  updateModeState,
  fetchContacts,
  fetchGroups,
  fetchChats,
  fetchMyJid,
  getWhatsAppSocket
} from "../services/whatsappApi";
import "./whatsapp-mode.css";

export interface ModeItem {
  id: string;
  name: string;
  eyebrow: string;
  category: "privacy" | "assistant" | "chat" | "business" | "system";
  description: string;
  enabled: boolean;
  color: "emerald" | "purple" | "blue" | "amber";
  icon: typeof Eye;
  badge?: string;
  config: Record<string, any>;
}

interface WhatsAppModeProps {
  onNavigateTab?: (tab: "dashboard" | "chat" | "mode" | "settings") => void;
  isAutomationActive?: boolean;
  onToggleAutomation?: () => void;
}

export default function WhatsAppMode({
  onNavigateTab: _onNavigateTab,
  isAutomationActive = true,
  onToggleAutomation,
}: WhatsAppModeProps) {
  const [filter, setFilter] = useState<"all" | "active" | "assistant" | "privacy" | "business">("all");
  const [search, setSearch] = useState("");
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [configModalMode, setConfigModalMode] = useState<ModeItem | null>(null);

  // Live contacts, chats, groups, and self-JID state
  const [contacts, setContacts] = useState<any[]>([]);
  const [groups, setGroups] = useState<any[]>([]);
  const [chats, setChats] = useState<any[]>([]);
  const [myJid, setMyJid] = useState<string | null>(null);
  const [lidJid, setLidJid] = useState<string | null>(null);
  const [targetChatSearch, setTargetChatSearch] = useState("");
  const [manualPhoneInput, setManualPhoneInput] = useState("");
  const [, setModalTick] = useState(0);
  const refreshModal = () => setModalTick(t => t + 1);

  // Initial modes state loaded with user's priority items
  const [modes, setModes] = useState<ModeItem[]>([
    {
      id: "observer",
      name: "Observer",
      eyebrow: "PRIVACY & MONITORING",
      category: "privacy",
      description: "Silently forwards messages from watched contacts to your private notify number.",
      enabled: true,
      color: "emerald",
      icon: Eye,
      badge: "Stealth Forwarding",
      config: {
        watchedContacts: "",
        notifyNumber: "",
        stealthMode: true,
      },
    },
    {
      id: "command",
      name: "Command Mode (/jarvis)",
      eyebrow: "ON-DEMAND AI ASSISTANT",
      category: "assistant",
      description: "AI answer, live web search with citations, chat summarization, and PC Agent dispatch via /jarvis prefix.",
      enabled: true,
      color: "purple",
      icon: Terminal,
      badge: "/jarvis Active",
      config: {
        prefix: "/jarvis",
        scope: "all",
        authorizedSenders: [],
        enableWebSearch: true,
        enableSummarizer: true,
        enableReplyHelper: true,
        systemPrompt: "",
      },
    },
    {
      id: "ai-chat",
      name: "AI Chat",
      eyebrow: "CONVERSATIONAL AGENT",
      category: "chat",
      description: "24/7 autonomous conversational agent in specific DMs or groups.",
      enabled: true,
      color: "blue",
      icon: Bot,
      badge: "24/7 Auto-Reply",
      config: {
        chatGroupJids: [],
        personality: "Assistant (Professional)",
        targetScope: "Designated Chats",
        respondToAllDms: false,
        systemPrompt: "",
        typingDelay: "Realistic (2-4 seconds)",
        contextWindow: 15,
      },
    },
    {
      id: "seller",
      name: "Seller Mode",
      eyebrow: "E-COMMERCE SALESPERSON",
      category: "business",
      description: "Full AI sales assistant: catalog browsing, pricing negotiation, order capture, and abandoned cart recovery.",
      enabled: false,
      color: "emerald",
      icon: Zap,
      badge: "Autonomous Orders",
      config: {
        catalogName: "Main Store Catalog",
        currency: "USD ($)",
        autoForwardOrders: true,
      },
    },
    {
      id: "pc-agent",
      name: "PC Agent",
      eyebrow: "COMPUTER CONTROL",
      category: "system",
      description: "Execute 70+ PC control actions from WhatsApp (read/search files, run commands, take screenshots, manage apps).",
      enabled: false,
      color: "blue",
      icon: Wrench,
      badge: "70+ PC Tools",
      config: {
        authorizedNumber: "",
        requireDangerousConfirmation: true,
      },
    },
    {
      id: "rehook",
      name: "Auto Rehook",
      eyebrow: "CUSTOMER RETENTION",
      category: "business",
      description: "Automatically follows up with customers who go silent mid-conversation with AI-generated re-engagement messages.",
      enabled: false,
      color: "amber",
      icon: Activity,
      badge: "Deal Recovery",
      config: {
        firstFollowUpDelay: "1 hour",
        dailyFollowUp: true,
        maxFollowUps: 3,
      },
    },
    {
      id: "informer",
      name: "Informer (Away Assistant)",
      eyebrow: "SMART AWAY MESSAGE",
      category: "assistant",
      description: "Sends an intelligent, contextual one-time away reply per person per day during non-working hours.",
      enabled: false,
      color: "purple",
      icon: MessageSquare,
      badge: "1-Reply/Day Limit",
      config: {
        returnTime: "6:00 PM",
        offReason: "in client consultations",
      },
    },
    {
      id: "spam-filter",
      name: "Spam Filter",
      eyebrow: "ANTI-BAN & PROTECTION",
      category: "privacy",
      description: "Silently blocks unsolicited broadcasts, scam patterns, and malicious links without answering.",
      enabled: true,
      color: "emerald",
      icon: ShieldCheck,
      badge: "Shield Active",
      config: {
        sensitivity: "Medium (Recommended)",
        action: "Silently Drop",
      },
    },
  ]);

  useEffect(() => {
    let mounted = true;
    fetchModes()
      .then(serverModes => {
        if (!mounted || !Array.isArray(serverModes) || serverModes.length === 0) return;
        setModes(prev =>
          prev.map(m => {
            const found = serverModes.find((sm: any) => sm.id === m.id);
            if (found) {
              return {
                ...m,
                enabled: typeof found.enabled === "boolean" ? found.enabled : m.enabled,
                config: found.config ? { ...m.config, ...found.config } : m.config,
              };
            }
            return m;
          })
        );
      })
      .catch(err => {
        console.warn("WhatsApp server modes fetch skipped:", err);
      });

    const loadMeta = () => {
      fetchContacts().then(c => mounted && Array.isArray(c) && setContacts(c)).catch(() => {});
      fetchGroups().then(g => mounted && Array.isArray(g) && setGroups(g)).catch(() => {});
      fetchChats().then(ch => mounted && Array.isArray(ch) && setChats(ch)).catch(() => {});
      fetchMyJid().then(d => {
        if (!mounted) return;
        if (d.jid) setMyJid(d.jid);
        if (d.lidJid) setLidJid(d.lidJid);
      }).catch(() => {});
    };

    loadMeta();

    const socket = getWhatsAppSocket();
    const onStatus = (s: string) => {
      if (s === "connected") loadMeta();
    };
    const onContacts = (c: any[]) => mounted && Array.isArray(c) && setContacts(c);
    const onGroups = (g: any[]) => mounted && Array.isArray(g) && setGroups(g);
    const onChats = (ch: any[]) => mounted && Array.isArray(ch) && setChats(ch);

    socket.on("status", onStatus);
    socket.on("contacts", onContacts);
    socket.on("groups", onGroups);
    socket.on("chats", onChats);

    return () => {
      mounted = false;
      socket.off("status", onStatus);
      socket.off("contacts", onContacts);
      socket.off("groups", onGroups);
      socket.off("chats", onChats);
    };
  }, []);

  const isMeSelected = (chatJids: string[] = []) => {
    const meTokens = new Set(["me", "self"]);
    if (myJid) {
      meTokens.add(myJid);
      meTokens.add(myJid.split("@")[0]);
      meTokens.add(myJid.split("@")[0].replace(/\D/g, ""));
    }
    if (lidJid) {
      meTokens.add(lidJid);
      meTokens.add(lidJid.split("@")[0]);
    }
    return chatJids.some(j => {
      const clean = String(j || "").trim();
      const digits = clean.split("@")[0].replace(/\D/g, "");
      return meTokens.has(clean) || (digits && meTokens.has(digits));
    });
  };

  const contactOptions = useMemo(() => {
    const list: { jid: string; label: string; sub?: string; isMe?: boolean; isGroup?: boolean }[] = [];

    // 1. Me (Your Number / Self Chat)
    const selfJid = lidJid || myJid || "me";
    const selfPhone = myJid ? myJid.split("@")[0] : "";
    list.push({
      jid: selfJid,
      label: selfPhone ? `Me (${selfPhone})` : "Me (Your Number / Self Chat)",
      sub: "Talk to AI directly from your WhatsApp phone",
      isMe: true,
    });

    // 2. Direct Contacts & Chats
    const seen = new Set<string>();
    if (myJid) seen.add(myJid.split("@")[0]);
    if (lidJid) seen.add(lidJid.split("@")[0]);

    for (const c of contacts) {
      const rawJid = c.jid || c.id;
      if (!rawJid || rawJid.endsWith("@g.us") || rawJid.endsWith("@broadcast")) continue;
      const base = rawJid.split("@")[0];
      if (seen.has(base)) continue;
      seen.add(base);

      const name = c.name || c.notify || c.verifiedName || "";
      const phone = c.phoneNumber ? c.phoneNumber : base;
      list.push({
        jid: rawJid,
        label: name ? `${name} (${phone})` : phone,
        sub: "Direct Contact (DM)",
        isGroup: false,
      });
    }

    for (const ch of chats) {
      const rawJid = ch.jid || ch.id;
      if (!rawJid || rawJid.endsWith("@g.us") || rawJid.endsWith("@broadcast")) continue;
      const base = rawJid.split("@")[0];
      if (seen.has(base)) continue;
      seen.add(base);

      const name = ch.name || "";
      const phone = ch.phoneNumber || base;
      list.push({
        jid: rawJid,
        label: name ? `${name} (${phone})` : phone,
        sub: "Recent DM Chat",
        isGroup: false,
      });
    }

    // 3. Groups
    for (const g of groups) {
      const rawJid = g.jid || g.id;
      if (!rawJid) continue;
      list.push({
        jid: rawJid,
        label: g.name || g.subject || rawJid.split("@")[0],
        sub: "Group Chat",
        isGroup: true,
      });
    }

    return list;
  }, [contacts, chats, groups, myJid, lidJid]);

  const getChatLabel = (jid: string) => {
    if (!jid) return "";
    if (jid === "me" || jid === "self") return myJid ? `Me (${myJid.split("@")[0]})` : "Me (Self Chat)";
    if (myJid && (jid === myJid || jid.split("@")[0] === myJid.split("@")[0])) return `Me (${myJid.split("@")[0]})`;
    if (lidJid && (jid === lidJid || jid.split("@")[0] === lidJid.split("@")[0])) return `Me (${myJid ? myJid.split("@")[0] : "Self Chat"})`;
    const found = contactOptions.find(c => c.jid === jid || c.jid.split("@")[0] === jid.split("@")[0]);
    if (found) return found.label;
    return jid.includes("@") ? jid.split("@")[0] : jid;
  };

  const handleAddMyNumber = (modeItem: ModeItem) => {
    const meJid = lidJid || myJid || "me";
    const current: string[] = Array.isArray(modeItem.config.chatGroupJids) ? [...modeItem.config.chatGroupJids] : [];
    if (!isMeSelected(current)) {
      current.unshift(meJid);
      modeItem.config.chatGroupJids = current;
      updateModeState(modeItem.id, modeItem.enabled, modeItem.config).catch(err => {
        console.warn("Failed to save self-chat:", err);
      });
      setModes(prev => prev.map(m => m.id === modeItem.id ? { ...m, config: { ...modeItem.config } } : m));
      showToast("Added your number to AI Chat! You can now talk to it from WhatsApp.");
      refreshModal();
    }
  };

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  const toggleMode = (id: string) => {
    setModes(prev =>
      prev.map(m => {
        if (m.id === id) {
          const nextState = !m.enabled;
          showToast(`${m.name} is now ${nextState ? "ENABLED" : "PAUSED"}`);
          updateModeState(id, nextState, m.config).catch(err => {
            console.warn(`Failed to update mode ${id} on backend:`, err);
          });
          return { ...m, enabled: nextState };
        }
        return m;
      })
    );
  };

  const filteredModes = modes.filter(m => {
    if (filter === "active" && !m.enabled) return false;
    if (filter === "assistant" && m.category !== "assistant") return false;
    if (filter === "privacy" && m.category !== "privacy") return false;
    if (filter === "business" && m.category !== "business") return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        m.name.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.eyebrow.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const activeCount = modes.filter(m => m.enabled).length;

  return (
    <div className="whatsapp-modes-container">
      {/* Top Banner Status */}
      <div className="wa-modes-ribbon">
        <div className="wa-modes-ribbon-left">
          <div className="wa-modes-pill">
            <span className="wa-pulse-dot" />
            <span>22 Total Modes Available</span>
          </div>
          <div className="wa-modes-pill blue">
            <span>{activeCount} Modes Active</span>
          </div>
          <div className="wa-modes-pill purple">
            <span>Priority Execution Order</span>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div className="wa-ribbon-stat">
            <span>Observer Stealth:</span>
            <strong>{modes.find(m => m.id === "observer")?.enabled ? "Active" : "Paused"}</strong>
          </div>
          <div className="wa-ribbon-stat">
            <span>Anti-Ban Engine:</span>
            <strong>Gaussian Paced</strong>
          </div>
        </div>
      </div>

      {toastMessage && (
        <div className="wa-toast-banner">
          <CheckCircle2 size={16} />
          <span>{toastMessage}</span>
        </div>
      )}

      {!isAutomationActive && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 16,
            padding: "12px 18px",
            borderRadius: 14,
            background: "rgba(245, 158, 11, 0.08)",
            border: "1px solid rgba(245, 158, 11, 0.28)",
            color: "#fde68a",
            fontSize: 12,
            flexWrap: "wrap",
            boxShadow: "0 4px 16px rgba(0, 0, 0, 0.25)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Power size={16} style={{ color: "#f59e0b", flex: "none" }} />
            <div>
              <strong style={{ color: "#fef3c7", fontWeight: 700 }}>
                Master Automation Engine is Currently Paused
              </strong>
              <div style={{ color: "#fcd34d", opacity: 0.85, fontSize: 11, marginTop: 2 }}>
                Observer, Jarvis commands, and 24/7 AI chat triggers are on standby until resumed.
              </div>
            </div>
          </div>
          {onToggleAutomation && (
            <button
              type="button"
              onClick={onToggleAutomation}
              style={{
                background: "linear-gradient(135deg, #f59e0b, #d97706)",
                color: "#18181b",
                border: "none",
                borderRadius: 8,
                padding: "6px 14px",
                fontSize: 11,
                fontWeight: 750,
                cursor: "pointer",
                transition: "transform 0.15s ease",
              }}
              onMouseEnter={(e) => (e.currentTarget.style.transform = "translateY(-1px)")}
              onMouseLeave={(e) => (e.currentTarget.style.transform = "translateY(0)")}
            >
              Resume Engine
            </button>
          )}
        </div>
      )}

      {/* Filter Tabs and Search Bar */}
      <div className="wa-modes-bar">
        <div className="wa-modes-filters" role="tablist">
          <button
            type="button"
            className={`wa-mode-tab${filter === "all" ? " active" : ""}`}
            onClick={() => setFilter("all")}
          >
            <span>All Modes</span>
            <span className="tab-badge">{modes.length}</span>
          </button>
          <button
            type="button"
            className={`wa-mode-tab${filter === "active" ? " active" : ""}`}
            onClick={() => setFilter("active")}
          >
            <span>Active</span>
            <span className="tab-badge">{activeCount}</span>
          </button>
          <button
            type="button"
            className={`wa-mode-tab${filter === "assistant" ? " active" : ""}`}
            onClick={() => setFilter("assistant")}
          >
            <span>AI & Commands</span>
            <span className="tab-badge">2</span>
          </button>
          <button
            type="button"
            className={`wa-mode-tab${filter === "privacy" ? " active" : ""}`}
            onClick={() => setFilter("privacy")}
          >
            <span>Privacy & Forwarding</span>
            <span className="tab-badge">2</span>
          </button>
          <button
            type="button"
            className={`wa-mode-tab${filter === "business" ? " active" : ""}`}
            onClick={() => setFilter("business")}
          >
            <span>Business & Sales</span>
            <span className="tab-badge">2</span>
          </button>
        </div>

        <div className="wa-modes-search">
          <Search size={14} />
          <input
            type="text"
            placeholder="Search modes or commands..."
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              style={{ background: "transparent", border: 0, color: "#8b91a3", cursor: "pointer", padding: 0 }}
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Grid of Modes */}
      <div className="wa-modes-grid">
        {filteredModes.map(item => {
          const Icon = item.icon;
          return (
            <div
              key={item.id}
              className={`wa-mode-card${item.enabled ? " is-active" : ""}`}
            >
              <div className="wa-card-head">
                <div className="wa-card-identity">
                  <div className={`wa-mode-icon-box ${item.color}`}>
                    <Icon size={20} />
                  </div>
                  <div className="wa-card-title-group">
                    <div className={`wa-card-eyebrow ${item.color}`}>
                      {item.eyebrow}
                    </div>
                    <h3>{item.name}</h3>
                  </div>
                </div>

                {/* Interactive Toggle Switch */}
                <button
                  type="button"
                  className={`wa-toggle-btn${item.enabled ? " is-checked" : ""}`}
                  aria-pressed={item.enabled}
                  aria-label={`Toggle ${item.name}`}
                  onClick={() => toggleMode(item.id)}
                />
              </div>

              {/* Description */}
              <p className="wa-card-desc">{item.description}</p>

              {/* Dedicated custom details per mode */}
              {item.id === "observer" && (
                <div className="wa-card-features">
                  <div className="wa-feature-row">
                    <span className="label">
                      <PhoneForwarded size={12} /> Watched Contacts:
                    </span>
                    <span className="value">{item.config.watchedContacts}</span>
                  </div>
                  <div className="wa-feature-row">
                    <span className="label">
                      <Radio size={12} /> Forward To:
                    </span>
                    <span className="value highlight">{item.config.notifyNumber}</span>
                  </div>
                  <div className="wa-feature-tag-list">
                    <span className="wa-feature-tag">
                      <EyeOff size={11} /> Zero Read Receipts
                    </span>
                    <span className="wa-feature-tag">
                      <ShieldCheck size={11} /> 100% Undetected
                    </span>
                  </div>
                </div>
              )}

              {item.id === "command" && (
                <div className="wa-card-features">
                  <div className="wa-feature-row">
                    <span className="label">
                      <Terminal size={12} /> Trigger Prefix:
                    </span>
                    <span className="value highlight">
                      <code>{item.config.prefix || "/jarvis"}</code>
                    </span>
                  </div>
                  <div className="wa-feature-row">
                    <span className="label">
                      <Users size={12} /> Allowed Senders:
                    </span>
                    <span className="value">
                      {item.config.scope === "me-only"
                        ? "Only You (Self-Chat)"
                        : item.config.scope === "authorized"
                        ? `${item.config.authorizedSenders?.length || 0} Whitelisted Senders`
                        : "All Chats & Groups"}
                    </span>
                  </div>
                  <div className="wa-feature-tag-list">
                    <span className="wa-feature-tag">
                      <code>{item.config.prefix || "/jarvis"} search</code>
                    </span>
                    <span className="wa-feature-tag">
                      <code>{item.config.prefix || "/jarvis"} summarize</code>
                    </span>
                    <span className="wa-feature-tag">
                      <code>{item.config.prefix || "/jarvis"} reply</code>
                    </span>
                    <span className="wa-feature-tag">
                      <Globe size={11} /> Live Web
                    </span>
                  </div>
                </div>
              )}

              {item.id === "ai-chat" && (
                <div className="wa-card-features">
                  <div className="wa-feature-row">
                    <span className="label">
                      <Sparkles size={12} /> Personality:
                    </span>
                    <span className="value highlight">{item.config.personality || "Assistant"}</span>
                  </div>
                  <div className="wa-feature-row">
                    <span className="label">
                      <Users size={12} /> Target Scope:
                    </span>
                    <span className="value">
                      {item.config.respondToAllDms
                        ? "All Incoming DMs"
                        : item.config.chatGroupJids?.length
                        ? `${item.config.chatGroupJids.length} Designated Chats`
                        : "No chats selected"}
                    </span>
                  </div>

                  {/* Self-chat status / Quick add my number */}
                  <div className="wa-card-self-chat-status">
                    {isMeSelected(item.config.chatGroupJids) ? (
                      <span className="wa-self-chat-badge-active">
                        <Star size={11} /> Self-Chat Ready (Talk from your phone)
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="wa-card-quick-add-me"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleAddMyNumber(item);
                        }}
                      >
                        <Plus size={11} />
                        <span>Add Your Number to Talk</span>
                      </button>
                    )}
                  </div>

                  <div className="wa-feature-tag-list">
                    <span className="wa-feature-tag">
                      <Bot size={11} /> 24/7 DMs &amp; Groups
                    </span>
                    <span className="wa-feature-tag">
                      <Zap size={11} /> Anti-Ban Pacing
                    </span>
                  </div>
                </div>
              )}

              {item.id !== "observer" && item.id !== "command" && item.id !== "ai-chat" && (
                <div className="wa-card-features">
                  <div className="wa-feature-row">
                    <span className="label">Operating Status:</span>
                    <span className={`value ${item.enabled ? "highlight" : ""}`}>
                      {item.enabled ? "Active & Listening" : "Paused"}
                    </span>
                  </div>
                  <div className="wa-feature-tag-list">
                    {item.badge && <span className="wa-feature-tag">{item.badge}</span>}
                    <span className="wa-feature-tag">Automated Engine</span>
                  </div>
                </div>
              )}

              {/* Card Footer */}
              <div className="wa-card-foot">
                <div className={`wa-badge-status${item.enabled ? " active" : ""}`}>
                  <span className="wa-status-dot" />
                  <span>{item.enabled ? "Operational" : "Disabled"}</span>
                </div>

                <button
                  type="button"
                  className="wa-card-btn"
                  onClick={() => setConfigModalMode(item)}
                >
                  <Settings2 size={13} />
                  <span>Configure</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Configuration Modal */}
      {configModalMode && (
        <div
          className="wa-config-modal-backdrop"
          onClick={() => setConfigModalMode(null)}
        >
          <div
            className="wa-config-modal"
            onClick={e => e.stopPropagation()}
          >
            <div className="wa-modal-header">
              <h3>
                <Settings2 size={18} color="#34d399" />
                <span>Configure {configModalMode.name}</span>
              </h3>
              <button
                type="button"
                className="wa-modal-close-btn"
                onClick={() => setConfigModalMode(null)}
              >
                <X size={16} />
              </button>
            </div>

            {configModalMode.id === "observer" && (
              <>
                <div className="wa-form-group">
                  <label>Watched Contacts / Groups</label>
                  <input
                    type="text"
                    defaultValue={configModalMode.config.watchedContacts}
                    onChange={e => {
                      configModalMode.config.watchedContacts = e.target.value;
                    }}
                    placeholder="Enter phone numbers or contact names separated by comma"
                  />
                  <small style={{ color: "#71788e", fontSize: 11 }}>
                    Messages from these senders will be monitored silently.
                  </small>
                </div>
                <div className="wa-form-group">
                  <label>Private Notify JID / Phone Number</label>
                  <input
                    type="text"
                    defaultValue={configModalMode.config.notifyNumber}
                    onChange={e => {
                      configModalMode.config.notifyNumber = e.target.value;
                    }}
                    placeholder="+1 (555) 019-2834"
                  />
                  <small style={{ color: "#71788e", fontSize: 11 }}>
                    All intercepted messages will be forwarded instantly to this number.
                  </small>
                </div>
              </>
            )}

            {configModalMode.id === "command" && (() => {
              const currentPrefix = configModalMode.config.prefix || "/jarvis";
              const currentScope = configModalMode.config.scope || "all";
              const authorizedSenders: string[] = Array.isArray(configModalMode.config.authorizedSenders)
                ? configModalMode.config.authorizedSenders
                : [];

              const handleAddAuthorized = (jid: string) => {
                if (!jid) return;
                const current = Array.isArray(configModalMode.config.authorizedSenders)
                  ? [...configModalMode.config.authorizedSenders]
                  : [];
                if (!current.includes(jid)) {
                  configModalMode.config.authorizedSenders = [...current, jid];
                  refreshModal();
                }
              };

              const handleRemoveAuthorized = (jidToRemove: string) => {
                const current = Array.isArray(configModalMode.config.authorizedSenders)
                  ? [...configModalMode.config.authorizedSenders]
                  : [];
                configModalMode.config.authorizedSenders = current.filter(j => j !== jidToRemove);
                refreshModal();
              };

              const prefixPresets = ["/jarvis", "!ai", "/ai", "/ask", "jarvis"];

              return (
                <div className="wa-command-config-wrap">
                  {/* Overview Card */}
                  <div className="wa-command-overview-card">
                    <div className="wa-cmd-overview-header">
                      <div className="wa-cmd-overview-icon">
                        <Terminal size={16} />
                      </div>
                      <div className="wa-cmd-overview-info">
                        <strong>On-Demand Assistant with Meta AI Behavior</strong>
                        <p>
                          Type <code>{currentPrefix}</code> followed by any question, search, or instruction in WhatsApp to get an instant AI response.
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* 1. Trigger Prefix & Presets */}
                  <div className="wa-form-group">
                    <div className="wa-form-group-head">
                      <label>Command Trigger Prefix</label>
                      <span className="wa-sub-note">Case-insensitive</span>
                    </div>
                    <div className="wa-cmd-prefix-input-wrap">
                      <input
                        type="text"
                        value={currentPrefix}
                        onChange={e => {
                          configModalMode.config.prefix = e.target.value;
                          refreshModal();
                        }}
                        placeholder="/jarvis"
                      />
                    </div>
                    <div className="wa-prefix-presets">
                      <span className="wa-prefix-presets-label">Quick Presets:</span>
                      {prefixPresets.map(preset => (
                        <button
                          key={preset}
                          type="button"
                          className={`wa-preset-btn ${currentPrefix === preset ? "active" : ""}`}
                          onClick={() => {
                            configModalMode.config.prefix = preset;
                            refreshModal();
                          }}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 2. Execution Scope (Who Can Trigger Commands) */}
                  <div className="wa-form-group">
                    <div className="wa-form-group-head">
                      <label>Who Can Trigger Commands?</label>
                      <span className="wa-sub-note">Access Control &amp; Safety</span>
                    </div>
                    <div className="wa-scope-options-grid">
                      <div
                        className={`wa-scope-option-card ${currentScope === "all" ? "selected" : ""}`}
                        onClick={() => {
                          configModalMode.config.scope = "all";
                          refreshModal();
                        }}
                      >
                        <div className="wa-scope-radio-row">
                          <input
                            type="radio"
                            name="cmdScope"
                            checked={currentScope === "all"}
                            onChange={() => {
                              configModalMode.config.scope = "all";
                              refreshModal();
                            }}
                          />
                          <strong>All Chats &amp; Groups</strong>
                        </div>
                        <p>Anyone who types {currentPrefix} in any conversation can trigger the bot.</p>
                      </div>

                      <div
                        className={`wa-scope-option-card ${currentScope === "me-only" ? "selected" : ""}`}
                        onClick={() => {
                          configModalMode.config.scope = "me-only";
                          refreshModal();
                        }}
                      >
                        <div className="wa-scope-radio-row">
                          <input
                            type="radio"
                            name="cmdScope"
                            checked={currentScope === "me-only"}
                            onChange={() => {
                              configModalMode.config.scope = "me-only";
                              refreshModal();
                            }}
                          />
                          <strong>Only Me (Self-Chat)</strong>
                        </div>
                        <p>Only messages sent from your phone/number are executed. Other users are ignored.</p>
                      </div>

                      <div
                        className={`wa-scope-option-card ${currentScope === "authorized" ? "selected" : ""}`}
                        onClick={() => {
                          configModalMode.config.scope = "authorized";
                          refreshModal();
                        }}
                      >
                        <div className="wa-scope-radio-row">
                          <input
                            type="radio"
                            name="cmdScope"
                            checked={currentScope === "authorized"}
                            onChange={() => {
                              configModalMode.config.scope = "authorized";
                              refreshModal();
                            }}
                          />
                          <strong>Authorized Senders</strong>
                        </div>
                        <p>Only you and whitelisted contacts/numbers can execute commands.</p>
                      </div>
                    </div>
                  </div>

                  {/* Whitelist Manager if Authorized Scope is chosen */}
                  {currentScope === "authorized" && (
                    <div className="wa-form-group">
                      <div className="wa-form-group-head">
                        <label>Whitelisted Senders ({authorizedSenders.length})</label>
                        <span className="wa-sub-note">Only these senders can run commands</span>
                      </div>
                      <div className="wa-chat-chips-wrap">
                        {authorizedSenders.length === 0 ? (
                          <div className="wa-chat-chips-empty">
                            No senders whitelisted. Pick from the contact list below to allow them.
                          </div>
                        ) : (
                          authorizedSenders.map(jid => (
                            <div key={jid} className="wa-chat-chip dm-chip">
                              <span className="wa-chip-icon">
                                <Users size={11} />
                              </span>
                              <span className="wa-chip-label" title={jid}>
                                {getChatLabel(jid)}
                              </span>
                              <button
                                type="button"
                                className="wa-chip-remove"
                                onClick={() => handleRemoveAuthorized(jid)}
                              >
                                <X size={11} />
                              </button>
                            </div>
                          ))
                        )}
                      </div>

                      {/* Search & Add Senders */}
                      <div className="wa-chat-picker-search" style={{ marginTop: 8 }}>
                        <Search size={14} className="wa-search-icon" />
                        <input
                          type="text"
                          placeholder="Search contact or group to whitelist..."
                          value={targetChatSearch}
                          onChange={e => setTargetChatSearch(e.target.value)}
                        />
                        {targetChatSearch && (
                          <button
                            type="button"
                            className="wa-picker-clear"
                            onClick={() => setTargetChatSearch("")}
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>

                      <div className="wa-chat-options-scroll">
                        {contactOptions
                          .filter(opt => {
                            if (authorizedSenders.includes(opt.jid)) return false;
                            if (!targetChatSearch.trim()) return true;
                            const q = targetChatSearch.toLowerCase().trim();
                            return opt.label.toLowerCase().includes(q) || opt.jid.toLowerCase().includes(q);
                          })
                          .slice(0, 15)
                          .map(opt => (
                            <div
                              key={opt.jid}
                              className="wa-chat-option-row"
                              onClick={() => handleAddAuthorized(opt.jid)}
                            >
                              <div className="wa-chat-option-left">
                                <span className="wa-opt-icon">
                                  {opt.isGroup ? <Users size={13} /> : <Phone size={13} />}
                                </span>
                                <div className="wa-opt-text">
                                  <span className="wa-opt-title">{opt.label}</span>
                                  {opt.sub && <span className="wa-opt-sub">{opt.sub}</span>}
                                </div>
                              </div>
                              <button
                                type="button"
                                className="wa-opt-add-btn"
                                onClick={e => {
                                  e.stopPropagation();
                                  handleAddAuthorized(opt.jid);
                                }}
                              >
                                <Plus size={12} />
                                <span>Allow</span>
                              </button>
                            </div>
                          ))}
                      </div>
                    </div>
                  )}

                  {/* 3. Capabilities Checklist */}
                  <div className="wa-form-group">
                    <label>Active Capabilities</label>
                    <div className="wa-capabilities-checklist">
                      <label className="wa-capability-item">
                        <input
                          type="checkbox"
                          checked={configModalMode.config.enableWebSearch !== false}
                          onChange={e => {
                            configModalMode.config.enableWebSearch = e.target.checked;
                            refreshModal();
                          }}
                        />
                        <div className="wa-capability-text">
                          <strong>Live Google &amp; Web Search ({currentPrefix} search &lt;query&gt;)</strong>
                          <span>Searches the live web and synthesizes answers with source citations.</span>
                        </div>
                      </label>

                      <label className="wa-capability-item">
                        <input
                          type="checkbox"
                          checked={configModalMode.config.enableSummarizer !== false}
                          onChange={e => {
                            configModalMode.config.enableSummarizer = e.target.checked;
                            refreshModal();
                          }}
                        />
                        <div className="wa-capability-text">
                          <strong>Chat History Summarizer ({currentPrefix} summarize [N])</strong>
                          <span>Analyzes the last N conversation messages, extracting topics and decisions.</span>
                        </div>
                      </label>

                      <label className="wa-capability-item">
                        <input
                          type="checkbox"
                          checked={configModalMode.config.enableReplyHelper !== false}
                          onChange={e => {
                            configModalMode.config.enableReplyHelper = e.target.checked;
                            refreshModal();
                          }}
                        />
                        <div className="wa-capability-text">
                          <strong>Contextual Reply Helper ({currentPrefix} reply this)</strong>
                          <span>Suggests natural AI replies to quoted messages matching your requested tone.</span>
                        </div>
                      </label>

                      <label className="wa-capability-item">
                        <input
                          type="checkbox"
                          checked={true}
                          readOnly
                        />
                        <div className="wa-capability-text">
                          <strong>Vision &amp; Image Understanding</strong>
                          <span>Attach photos with your command to have the AI analyze their visual content.</span>
                        </div>
                      </label>
                    </div>
                  </div>

                  {/* 4. Custom System Prompt */}
                  <div className="wa-form-group">
                    <div className="wa-form-group-head">
                      <label>Jarvis Persona / System Prompt</label>
                      <span className="wa-sub-note">Optional instructions</span>
                    </div>
                    <textarea
                      rows={3}
                      value={configModalMode.config.systemPrompt || ""}
                      onChange={e => {
                        configModalMode.config.systemPrompt = e.target.value;
                        refreshModal();
                      }}
                      placeholder="You are Jarvis, an ultra-smart WhatsApp assistant. Keep responses direct, friendly, and structured..."
                    />
                  </div>

                  {/* 5. Commands Cheatsheet Reference */}
                  <div className="wa-cmd-cheatsheet-card">
                    <div className="wa-cmd-cheatsheet-head">
                      <Terminal size={14} />
                      <strong>WhatsApp Command Reference</strong>
                    </div>
                    <div className="wa-cmd-cheatsheet-list">
                      <div className="wa-cmd-cheat-item">
                        <code>{currentPrefix} &lt;question&gt;</code>
                        <span>Ask anything directly (general AI inquiry)</span>
                      </div>
                      <div className="wa-cmd-cheat-item">
                        <code>{currentPrefix} search &lt;query&gt;</code>
                        <span>Live web search with source links</span>
                      </div>
                      <div className="wa-cmd-cheat-item">
                        <code>{currentPrefix} summarize 30</code>
                        <span>Summarize last 30 messages in current chat</span>
                      </div>
                      <div className="wa-cmd-cheat-item">
                        <code>{currentPrefix} reply this</code>
                        <span>Draft contextual reply to quoted text</span>
                      </div>
                      <div className="wa-cmd-cheat-item">
                        <code>{currentPrefix} clear</code>
                        <span>Reset conversation context memory</span>
                      </div>
                      <div className="wa-cmd-cheat-item">
                        <code>{currentPrefix} status</code>
                        <span>Check system uptime &amp; model status</span>
                      </div>
                      <div className="wa-cmd-cheat-item">
                        <code>{currentPrefix} help</code>
                        <span>Send command guide to WhatsApp</span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            {configModalMode.id === "ai-chat" && (() => {
              const activeChatJids: string[] = Array.isArray(configModalMode.config.chatGroupJids)
                ? configModalMode.config.chatGroupJids
                : configModalMode.config.chatGroupJid
                ? [configModalMode.config.chatGroupJid]
                : [];

              const isMeConfigured = isMeSelected(activeChatJids);
              const selfJid = lidJid || myJid || "me";
              const selfPhone = myJid ? myJid.split("@")[0].replace(/\D/g, "") : "";

              const handleAddJid = (jid: string) => {
                if (!jid) return;
                const current = Array.isArray(configModalMode.config.chatGroupJids)
                  ? [...configModalMode.config.chatGroupJids]
                  : [];
                if (!current.includes(jid)) {
                  configModalMode.config.chatGroupJids = [...current, jid];
                  refreshModal();
                }
              };

              const handleRemoveJid = (jidToRemove: string) => {
                const current = Array.isArray(configModalMode.config.chatGroupJids)
                  ? [...configModalMode.config.chatGroupJids]
                  : [];
                configModalMode.config.chatGroupJids = current.filter((j: string) => {
                  if (j === jidToRemove) return false;
                  if ((jidToRemove === "me" || jidToRemove === "self") && isMeSelected([j])) return false;
                  return true;
                });
                refreshModal();
              };

              const handleAddManual = () => {
                const val = manualPhoneInput.trim();
                if (!val) return;
                let target = val;
                if (!target.includes("@")) {
                  const digits = target.replace(/\D/g, "");
                  if (digits) target = `${digits}@s.whatsapp.net`;
                }
                handleAddJid(target);
                setManualPhoneInput("");
              };

              const filteredOptions = contactOptions.filter(opt => {
                if (opt.isMe && isMeConfigured) return false;
                if (!opt.isMe && activeChatJids.some(j => j === opt.jid || j.split("@")[0] === opt.jid.split("@")[0])) return false;
                if (!targetChatSearch.trim()) return true;
                const q = targetChatSearch.toLowerCase().trim();
                return (
                  opt.label.toLowerCase().includes(q) ||
                  opt.jid.toLowerCase().includes(q) ||
                  (opt.sub && opt.sub.toLowerCase().includes(q))
                );
              });

              return (
                <div className="wa-ai-chat-config-wrap">
                  {/* Self-Chat Quick Card */}
                  <div className={`wa-self-chat-card ${isMeConfigured ? "connected" : "unlinked"}`}>
                    <div className="wa-self-chat-header">
                      <div className="wa-self-chat-icon">
                        <Star size={16} />
                      </div>
                      <div className="wa-self-chat-info">
                        <div className="wa-self-chat-title">
                          <strong>Talk to AI from Your Phone (Self Chat)</strong>
                          <span className={`wa-self-status-tag ${isMeConfigured ? "active" : ""}`}>
                            {isMeConfigured ? "Enabled & Active" : "Not Linked"}
                          </span>
                        </div>
                        <p className="wa-self-chat-desc">
                          {isMeConfigured
                            ? `Your number (${selfPhone ? "+" + selfPhone : "Self Chat"}) is active. Open WhatsApp on your phone and text yourself — AI will reply to you 1-on-1.`
                            : "Link your number so you can chat with the AI directly from WhatsApp without affecting any of your contacts."}
                        </p>
                      </div>
                    </div>
                    <div className="wa-self-chat-action">
                      {isMeConfigured ? (
                        <button
                          type="button"
                          className="wa-card-btn wa-btn-remove"
                          onClick={() => handleRemoveJid(selfJid)}
                        >
                          <X size={12} />
                          <span>Remove My Number</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="wa-card-btn primary wa-btn-add-me"
                          onClick={() => handleAddJid(selfJid)}
                        >
                          <Plus size={12} />
                          <span>+ Add My Number {selfPhone ? `(+${selfPhone})` : "(Self Chat)"}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Target Chats List (Chips) */}
                  <div className="wa-form-group">
                    <div className="wa-form-group-head">
                      <label>Target Chats &amp; Contacts ({activeChatJids.length})</label>
                      <span className="wa-sub-note">AI replies to messages in these chats</span>
                    </div>

                    <div className="wa-chat-chips-wrap">
                      {activeChatJids.length === 0 ? (
                        <div className="wa-chat-chips-empty">
                          No specific chats selected. Add your number above, pick from the contact list below, or enable "Respond to All DMs".
                        </div>
                      ) : (
                        activeChatJids.map(jid => {
                          const isMe = isMeSelected([jid]);
                          const isGroup = jid.endsWith("@g.us");
                          const label = getChatLabel(jid);
                          return (
                            <div key={jid} className={`wa-chat-chip ${isMe ? "me-chip" : isGroup ? "group-chip" : "dm-chip"}`}>
                              <span className="wa-chip-icon">
                                {isMe ? <Star size={11} /> : isGroup ? <Users size={11} /> : <MessageSquare size={11} />}
                              </span>
                              <span className="wa-chip-label" title={jid}>
                                {label}
                              </span>
                              <button
                                type="button"
                                className="wa-chip-remove"
                                onClick={() => handleRemoveJid(jid)}
                                title="Remove chat"
                              >
                                <X size={11} />
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* Search & Add Contacts / DMs / Groups */}
                  <div className="wa-form-group">
                    <label>Add Contacts, DMs, or Groups</label>
                    <div className="wa-chat-picker-search">
                      <Search size={14} className="wa-search-icon" />
                      <input
                        type="text"
                        placeholder="Search contact name, phone number, or group..."
                        value={targetChatSearch}
                        onChange={e => setTargetChatSearch(e.target.value)}
                      />
                      {targetChatSearch && (
                        <button
                          type="button"
                          className="wa-picker-clear"
                          onClick={() => setTargetChatSearch("")}
                        >
                          <X size={12} />
                        </button>
                      )}
                    </div>

                    <div className="wa-chat-options-scroll">
                      {filteredOptions.length === 0 ? (
                        <div className="wa-chat-option-empty">
                          {targetChatSearch ? "No matching contacts or groups found." : "All available contacts and groups are already added."}
                        </div>
                      ) : (
                        filteredOptions.slice(0, 30).map(opt => (
                          <div
                            key={opt.jid}
                            className={`wa-chat-option-row ${opt.isMe ? "me-option" : ""}`}
                            onClick={() => handleAddJid(opt.jid)}
                          >
                            <div className="wa-chat-option-left">
                              <span className="wa-opt-icon">
                                {opt.isMe ? <Star size={13} /> : opt.isGroup ? <Users size={13} /> : <Phone size={13} />}
                              </span>
                              <div className="wa-opt-text">
                                <span className="wa-opt-title">{opt.label}</span>
                                {opt.sub && <span className="wa-opt-sub">{opt.sub}</span>}
                              </div>
                            </div>
                            <button
                              type="button"
                              className="wa-opt-add-btn"
                              onClick={e => {
                                e.stopPropagation();
                                handleAddJid(opt.jid);
                              }}
                            >
                              <Plus size={12} />
                              <span>Add</span>
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Manual Phone Number Entry */}
                  <div className="wa-form-group">
                    <label>Or Add Custom Phone Number</label>
                    <div className="wa-manual-phone-row">
                      <input
                        type="text"
                        placeholder="e.g. +1 (555) 234-5678 or 15552345678"
                        value={manualPhoneInput}
                        onChange={e => setManualPhoneInput(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleAddManual();
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="wa-card-btn primary"
                        disabled={!manualPhoneInput.trim()}
                        onClick={handleAddManual}
                      >
                        <Plus size={13} />
                        <span>Add Number</span>
                      </button>
                    </div>
                  </div>

                  {/* Respond to All DMs Checkbox */}
                  <div className="wa-form-group">
                    <div className="wa-dm-all-toggle-card">
                      <label className="wa-dm-all-label">
                        <input
                          type="checkbox"
                          checked={Boolean(configModalMode.config.respondToAllDms)}
                          onChange={e => {
                            configModalMode.config.respondToAllDms = e.target.checked;
                            refreshModal();
                          }}
                        />
                        <div className="wa-dm-all-text">
                          <strong>Respond to All Direct Messages (DMs)</strong>
                          <span>AI will automatically reply to incoming messages from ANY contact in 1:1 chats, in addition to designated chats.</span>
                        </div>
                      </label>
                    </div>
                  </div>

                  {/* AI Personality Mode */}
                  <div className="wa-form-group">
                    <label>AI Personality Mode</label>
                    <select
                      value={configModalMode.config.personality || "Assistant (Professional)"}
                      onChange={e => {
                        configModalMode.config.personality = e.target.value;
                        refreshModal();
                      }}
                    >
                      <option value="Assistant (Professional)">Assistant (Professional &amp; Clear)</option>
                      <option value="Friend (Casual)">Friend (Casual, Warm &amp; Conversational)</option>
                      <option value="Clone (Mirrors Your Writing Style)">Clone (Mirrors Your Writing Style)</option>
                    </select>
                  </div>

                  {/* System Prompt */}
                  <div className="wa-form-group">
                    <div className="wa-form-group-head">
                      <label>Custom System Prompt</label>
                      <span className="wa-sub-note">Optional instructions &amp; knowledge</span>
                    </div>
                    <textarea
                      rows={3}
                      value={configModalMode.config.systemPrompt || ""}
                      onChange={e => {
                        configModalMode.config.systemPrompt = e.target.value;
                        refreshModal();
                      }}
                      placeholder="You are an intelligent WhatsApp AI assistant. Answer concisely, politely, and helpfully..."
                    />
                  </div>
                </div>
              );
            })()}

            {configModalMode.id !== "observer" && configModalMode.id !== "command" && configModalMode.id !== "ai-chat" && (
              <div className="wa-form-group">
                <label>Mode Status & Trigger Parameters</label>
                <p style={{ fontSize: 13, color: "#9aa1b3", margin: 0 }}>
                  This mode operates under the automated priority execution loop. You can toggle it on/off directly from the main panel.
                </p>
              </div>
            )}

            <div className="wa-modal-footer">
              <button
                type="button"
                className="wa-card-btn"
                onClick={() => setConfigModalMode(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="wa-card-btn primary"
                onClick={() => {
                  updateModeState(configModalMode.id, configModalMode.enabled, configModalMode.config).catch(err => {
                    console.warn("Failed to save mode config on backend:", err);
                  });
                  setModes(prev =>
                    prev.map(m => (m.id === configModalMode.id ? { ...m, config: { ...configModalMode.config } } : m))
                  );
                  showToast(`Settings for ${configModalMode.name} saved!`);
                  setConfigModalMode(null);
                }}
              >
                <Check size={14} />
                <span>Save Changes</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
