import { useEffect, useState } from "react";
import { LayoutDashboard, MessageCircle, Settings2, Sliders, Power } from "lucide-react";
import WhatsAppDashboard from "./WhatsAppDashboard";
import WhatsAppChat from "./WhatsAppChat";
import WhatsAppMode from "./WhatsAppMode";
import WhatsAppSettings from "./WhatsAppSettings";
import { getWhatsAppSocket, disconnectWhatsAppSocket, fetchWhatsAppHealth } from "../services/whatsappApi";
import "./whatsapp-page.css";

type WhatsAppTab = "dashboard" | "chat" | "mode" | "settings";

interface WhatsAppPageProps {
  initialTab?: WhatsAppTab;
  onNavigateTab: (tab: WhatsAppTab) => void;
}

const tabConfig: Record<WhatsAppTab, { title: string; subtitle: string; emptyTitle: string; emptyDescription: string; icon: typeof LayoutDashboard }> = {
  dashboard: {
    title: "Dashboard",
    subtitle: "Monitor and manage your WhatsApp connection.",
    emptyTitle: "WhatsApp Dashboard",
    emptyDescription: "Live connection metrics, service status, and activity overview will be displayed here.",
    icon: LayoutDashboard,
  },
  chat: {
    title: "Chat",
    subtitle: "View and observe your WhatsApp conversations.",
    emptyTitle: "WhatsApp Chat",
    emptyDescription: "Incoming messages, live observation streams, and conversation history will appear here.",
    icon: MessageCircle,
  },
  mode: {
    title: "Modes",
    subtitle: "Automations and AI operating profiles.",
    emptyTitle: "WhatsApp Modes",
    emptyDescription: "Automation modes including Seller, Clone, Assistant, and custom triggers will be managed here.",
    icon: Sliders,
  },
  settings: {
    title: "Settings",
    subtitle: "Configuration and integration options.",
    emptyTitle: "WhatsApp Settings",
    emptyDescription: "Bridge server configuration, API tokens, and anti-ban controls will be configured here.",
    icon: Settings2,
  },
};

export default function WhatsAppPage({ initialTab = "dashboard", onNavigateTab }: WhatsAppPageProps) {
  const [tab, setTab] = useState<WhatsAppTab>(initialTab);
  const [isServerRunning, setIsServerRunning] = useState<boolean>(false);
  const [isTransitioning, setIsTransitioning] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  // Sync with live Baileys backend & Electron daemon service status
  useEffect(() => {
    let mounted = true;
    const checkState = async () => {
      if (window.orvixDesktop?.getWhatsAppServiceStatus) {
        try {
          const res = await window.orvixDesktop.getWhatsAppServiceStatus();
          if (mounted) setIsServerRunning(Boolean(res?.running));
        } catch {
          if (mounted) setIsServerRunning(false);
        }
      } else {
        const health = await fetchWhatsAppHealth();
        if (mounted) setIsServerRunning(Boolean(health?.ok));
      }
    };
    checkState();

    const unsub = window.orvixDesktop?.onWhatsAppStatusChange?.((status) => {
      if (mounted) {
        setIsServerRunning(status.running);
        if (!status.running) {
          disconnectWhatsAppSocket();
        } else {
          getWhatsAppSocket();
        }
      }
    });

    return () => {
      mounted = false;
      if (unsub) unsub();
    };
  }, []);

  const switchTab = (t: WhatsAppTab) => {
    setTab(t);
    onNavigateTab(t);
  };

  const handleToggleServer = async () => {
    if (isTransitioning) return;
    setIsTransitioning(true);
    const next = !isServerRunning;
    try {
      if (next) {
        setToastMessage("Starting WhatsApp Daemon... (Zero-resource wake)");
        if (window.orvixDesktop?.startWhatsAppService) {
          const res = await window.orvixDesktop.startWhatsAppService();
          setIsServerRunning(Boolean(res?.running));
        }
        getWhatsAppSocket();
        setToastMessage("WhatsApp Engine: ONLINE (Active)");
      } else {
        setToastMessage("Shutting down WhatsApp Daemon... (0% CPU / 0 MB RAM)");
        disconnectWhatsAppSocket();
        if (window.orvixDesktop?.stopWhatsAppService) {
          await window.orvixDesktop.stopWhatsAppService();
        }
        setIsServerRunning(false);
        setToastMessage("WhatsApp Engine: OFF (Zero CPU & Memory)");
      }
    } catch (e: any) {
      setToastMessage("Error: " + (e?.message || String(e)));
    } finally {
      setIsTransitioning(false);
      setTimeout(() => setToastMessage(null), 3000);
    }
  };

  const current = tabConfig[tab] || tabConfig.dashboard;
  const CurrentIcon = current.icon;

  if (tab === "chat") {
    return (
      <div className="whatsapp-chat-fullscreen">
        <WhatsAppChat onNavigateTab={switchTab} />
      </div>
    );
  }

  return (
    <div className="whatsapp-page">
      <div className="page-header" style={{ marginBottom: 20 }}>
        <div>
          <div className="page-eyebrow" style={{ color: "#34d399" }}>
            <span style={{ background: "#25d366" }} />
            WHATSAPP AUTOMATION
          </div>
          <h1>{current.title}</h1>
          <p>{current.subtitle}</p>
        </div>

        {/* Master ON/OFF Switcher with Premium Tactile Finish */}
        <div className="wa-header-master-slot">
          <div
            className={`wa-master-toggle-pill ${isServerRunning ? "is-active" : "is-paused"}${isTransitioning ? " is-busy" : ""}`}
            role="switch"
            aria-checked={isServerRunning}
            aria-label="WhatsApp Master Server Power Switch"
            tabIndex={0}
            onClick={handleToggleServer}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleToggleServer();
              }
            }}
            title={
              isTransitioning
                ? "Toggling WhatsApp daemon..."
                : isServerRunning
                ? "Engine is ONLINE. Click to shut down (frees 100% CPU and memory)."
                : "Engine is OFF (0% CPU). Click to power on WhatsApp."
            }
          >
            {/* Status Telemetry Info */}
            <div className="wa-master-info">
              <div className="wa-master-status-row">
                <span className="wa-master-beacon">
                  <span className={`wa-beacon-dot ${isServerRunning ? "online" : "offline"}`} />
                  {isServerRunning && <span className="wa-beacon-pulse" />}
                </span>
                <span className="wa-master-eyebrow">ENGINE POWER</span>
              </div>
              <div className="wa-master-caption">
                <span className="wa-master-state-text">
                  {isTransitioning ? "WORKING…" : isServerRunning ? "ONLINE" : "OFF"}
                </span>
              </div>
            </div>

            {/* Tactical Divider */}
            <div className="wa-master-divider" />

            {/* Precision Physical-Feel Sliding Switch Track */}
            <div className={`wa-master-switch-track ${isServerRunning ? "track-on" : "track-off"}`}>
              <span className="wa-track-label on-label">ON</span>
              <span className="wa-track-label off-label">OFF</span>
              <div className="wa-switch-thumb">
                <Power size={11} strokeWidth={2.5} />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Floating Status Toast Feedback */}
      {toastMessage && (
        <div className={`wa-engine-toast ${isServerRunning ? "active" : "paused"}`}>
          <span className="wa-toast-dot" />
          <span>{toastMessage}</span>
        </div>
      )}

      <div className="folder-view-tabs" role="tablist" aria-label="WhatsApp navigation">
        <button
          type="button"
          className={tab === "dashboard" ? "selected" : ""}
          onClick={() => switchTab("dashboard")}
        >
          <LayoutDashboard size={14} />
          <span>Dashboard</span>
        </button>
        <button
          type="button"
          className={(tab as string) === "chat" ? "selected" : ""}
          onClick={() => switchTab("chat")}
        >
          <MessageCircle size={14} />
          <span>Chat</span>
        </button>
        <button
          type="button"
          className={tab === "mode" ? "selected" : ""}
          onClick={() => switchTab("mode")}
        >
          <Sliders size={14} />
          <span>Modes</span>
        </button>
        <button
          type="button"
          className={tab === "settings" ? "selected" : ""}
          onClick={() => switchTab("settings")}
        >
          <Settings2 size={14} />
          <span>Settings</span>
        </button>
      </div>

      {tab === "dashboard" ? (
        <WhatsAppDashboard
          onNavigateTab={switchTab}
          isServerRunning={isServerRunning}
          onToggleServer={handleToggleServer}
        />
      ) : tab === "mode" ? (
        <WhatsAppMode
          onNavigateTab={switchTab}
          isAutomationActive={isServerRunning}
          onToggleAutomation={handleToggleServer}
        />
      ) : tab === "settings" ? (
        <WhatsAppSettings
          onNavigateTab={switchTab}
          isServerRunning={isServerRunning}
          onToggleServer={handleToggleServer}
        />
      ) : (
        <div className="empty-panel">
          <div className="empty-icon">
            <CurrentIcon size={24} />
          </div>
          <h2>{current.emptyTitle}</h2>
          <p>{current.emptyDescription}</p>
          <button
            type="button"
            className="wa-btn primary"
            style={{ marginTop: 12 }}
            onClick={() => switchTab("dashboard")}
          >
            <LayoutDashboard size={14} />
            <span>Return to Dashboard</span>
          </button>
        </div>
      )}
    </div>
  );
}


