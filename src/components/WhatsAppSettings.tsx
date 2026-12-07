import { useEffect, useState } from "react";
import {
  ShieldCheck,
  Cpu,
  RefreshCw,
  Activity,
  Zap,
  Globe,
} from "lucide-react";
import { fetchWhatsAppHealth } from "../services/whatsappApi";
import "./whatsapp-settings.css";

interface WhatsAppSettingsProps {
  onNavigateTab: (tab: "dashboard" | "chat" | "mode" | "settings") => void;
  isServerRunning: boolean;
  onToggleServer: () => void;
}

interface BanProtectionConfig {
  humanJitter: boolean;
  typingDelayMin: number;
  typingDelayMax: number;
  hourlyRateLimit: number;
  warmupMode: boolean;
  zeroResourceStandby: boolean;
  smartCooldown: boolean;
}

const defaultBanConfig: BanProtectionConfig = {
  humanJitter: true,
  typingDelayMin: 2,
  typingDelayMax: 5,
  hourlyRateLimit: 30,
  warmupMode: true,
  zeroResourceStandby: true,
  smartCooldown: true,
};

export default function WhatsAppSettings({
  onNavigateTab: _onNavigateTab,
  isServerRunning,
  onToggleServer,
}: WhatsAppSettingsProps) {
  const [banConfig, setBanConfig] = useState<BanProtectionConfig>(() => {
    try {
      const saved = localStorage.getItem("orvix.wa.ban_protection");
      return saved ? { ...defaultBanConfig, ...JSON.parse(saved) } : defaultBanConfig;
    } catch {
      return defaultBanConfig;
    }
  });

  const [pingLatency, setPingLatency] = useState<number | null>(null);
  const [isPinging, setIsPinging] = useState(false);
  const [pingStatus, setPingStatus] = useState<string | null>(null);
  const [saveToast, setSaveToast] = useState(false);

  const updateConfig = <K extends keyof BanProtectionConfig>(key: K, val: BanProtectionConfig[K]) => {
    setBanConfig((prev) => {
      const next = { ...prev, [key]: val };
      try {
        localStorage.setItem("orvix.wa.ban_protection", JSON.stringify(next));
      } catch {}
      return next;
    });
    setSaveToast(true);
    setTimeout(() => setSaveToast(false), 2000);
  };

  const handlePingTest = async () => {
    setIsPinging(true);
    setPingStatus("Pinging daemon...");
    const start = performance.now();
    try {
      const res = await fetchWhatsAppHealth();
      const latency = Math.round(performance.now() - start);
      if (res.ok) {
        setPingLatency(latency);
        setPingStatus(`Healthy (${latency}ms roundtrip)`);
      } else {
        setPingLatency(null);
        setPingStatus("Daemon offline / non-responsive");
      }
    } catch {
      setPingLatency(null);
      setPingStatus("Unreachable (0% CPU standby)");
    } finally {
      setIsPinging(false);
    }
  };

  useEffect(() => {
    if (isServerRunning) {
      void handlePingTest();
    } else {
      setPingLatency(null);
      setPingStatus("Standby (Zero-Resource Mode)");
    }
  }, [isServerRunning]);

  return (
    <div className="wa-settings-container">
      {saveToast && (
        <div className="wa-engine-toast active" style={{ top: 20 }}>
          <span className="wa-toast-dot" />
          <span>Protection settings saved</span>
        </div>
      )}

      {/* Bento Grid */}
      <div className="wa-settings-grid">
        {/* Anti-Ban Protection Suite */}
        <div className="wa-settings-card col-8">
          <div className="wa-settings-card-header">
            <div className="wa-settings-card-title-group">
              <div className="wa-settings-icon-badge shield">
                <ShieldCheck size={20} />
              </div>
              <div>
                <div className="wa-settings-card-title">Anti-Ban Protection Shield</div>
                <div className="wa-settings-card-subtitle">
                  AI behavioral emulation and telemetry masking to prevent WhatsApp algorithmic flags
                </div>
              </div>
            </div>
            <span
              className="online-badge"
              style={{
                background: banConfig.humanJitter ? "rgba(16, 185, 129, 0.15)" : "rgba(255, 255, 255, 0.05)",
                color: banConfig.humanJitter ? "#34d399" : "#9ca3af",
              }}
            >
              {banConfig.humanJitter ? "Shield Active" : "Unprotected"}
            </span>
          </div>

          <div className="wa-settings-list">
            {/* Human Typing Jitter */}
            <div className="wa-setting-item">
              <div className="wa-setting-info">
                <span className="wa-setting-label">Human Typing Jitter & Hesitation</span>
                <span className="wa-setting-desc">
                  Simulates realistic keystroke delays (2.5s - 5.0s) and presence updates ("composing...") before dispatching AI answers.
                </span>
              </div>
              <button
                type="button"
                className={`wa-toggle-switch${banConfig.humanJitter ? " active" : ""}`}
                role="switch"
                aria-checked={banConfig.humanJitter}
                onClick={() => updateConfig("humanJitter", !banConfig.humanJitter)}
              >
                <div className="wa-toggle-thumb" />
              </button>
            </div>

            {/* Smart Burst Rate Limiter */}
            <div className="wa-setting-item">
              <div className="wa-setting-info">
                <span className="wa-setting-label">Hourly Velocity & Burst Limiter</span>
                <span className="wa-setting-desc">
                  Limits outreach to safe thresholds (max 30 automated messages/hour) with intelligent cooldown intervals.
                </span>
              </div>
              <button
                type="button"
                className={`wa-toggle-switch${banConfig.smartCooldown ? " active" : ""}`}
                role="switch"
                aria-checked={banConfig.smartCooldown}
                onClick={() => updateConfig("smartCooldown", !banConfig.smartCooldown)}
              >
                <div className="wa-toggle-thumb" />
              </button>
            </div>

            {/* Session Warm-up Mode */}
            <div className="wa-setting-item">
              <div className="wa-setting-info">
                <span className="wa-setting-label">Account Warm-up Protocol</span>
                <span className="wa-setting-desc">
                  Gradually increases automation frequency over 7 days for new phone numbers to avoid sudden volume spikes.
                </span>
              </div>
              <button
                type="button"
                className={`wa-toggle-switch${banConfig.warmupMode ? " active" : ""}`}
                role="switch"
                aria-checked={banConfig.warmupMode}
                onClick={() => updateConfig("warmupMode", !banConfig.warmupMode)}
              >
                <div className="wa-toggle-thumb" />
              </button>
            </div>

            {/* Zero Resource Standby Sleep */}
            <div className="wa-setting-item">
              <div className="wa-setting-info">
                <span className="wa-setting-label">Zero-Resource Auto Standby</span>
                <span className="wa-setting-desc">
                  Completely shuts down WhatsApp bridge process when no tasks are active. Consumes 0% CPU and 0 MB RAM.
                </span>
              </div>
              <button
                type="button"
                className={`wa-toggle-switch${banConfig.zeroResourceStandby ? " active" : ""}`}
                role="switch"
                aria-checked={banConfig.zeroResourceStandby}
                onClick={() => updateConfig("zeroResourceStandby", !banConfig.zeroResourceStandby)}
              >
                <div className="wa-toggle-thumb" />
              </button>
            </div>
          </div>
        </div>

        {/* Engine Diagnostics & Status */}
        <div className="wa-settings-card col-4">
          <div className="wa-settings-card-header">
            <div className="wa-settings-card-title-group">
              <div className="wa-settings-icon-badge cpu">
                <Cpu size={20} />
              </div>
              <div>
                <div className="wa-settings-card-title">Engine Health</div>
                <div className="wa-settings-card-subtitle">Daemon telemetry & socket</div>
              </div>
            </div>
          </div>

          <div className="wa-status-stat-grid" style={{ marginBottom: 16 }}>
            <div className="wa-status-stat-box">
              <span className="wa-stat-box-label">DAEMON POWER</span>
              <span className={`wa-stat-box-val ${isServerRunning ? "green" : ""}`}>
                {isServerRunning ? "ONLINE" : "STANDBY"}
              </span>
            </div>
            <div className="wa-status-stat-box">
              <span className="wa-stat-box-label">ROUNDTRIP PING</span>
              <span className="wa-stat-box-val purple">
                {pingLatency !== null ? `${pingLatency}ms` : "—"}
              </span>
            </div>
            <div className="wa-status-stat-box">
              <span className="wa-stat-box-label">LOCAL BRIDGE</span>
              <span className="wa-stat-box-val" style={{ fontSize: 13 }}>
                127.0.0.1:3001
              </span>
            </div>
            <div className="wa-status-stat-box">
              <span className="wa-stat-box-label">CPU FOOTPRINT</span>
              <span className={`wa-stat-box-val ${isServerRunning ? "" : "green"}`}>
                {isServerRunning ? "Active" : "0% (Idle)"}
              </span>
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <button
              type="button"
              className="wa-action-btn secondary"
              style={{ width: "100%" }}
              onClick={handlePingTest}
              disabled={isPinging}
            >
              <RefreshCw size={14} className={isPinging ? "rotate-spin" : ""} />
              <span>{isPinging ? "Testing Latency..." : "Run Health Check"}</span>
            </button>

            <button
              type="button"
              className={`wa-action-btn ${isServerRunning ? "danger" : "primary"}`}
              style={{ width: "100%" }}
              onClick={onToggleServer}
            >
              <Zap size={14} />
              <span>{isServerRunning ? "Shut Down Daemon (Free CPU)" : "Power On WhatsApp Daemon"}</span>
            </button>
          </div>

          {pingStatus && (
            <div
              style={{
                marginTop: 12,
                fontSize: 11,
                color: isServerRunning ? "#34d399" : "#9ca3af",
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <Activity size={12} />
              <span>{pingStatus}</span>
            </div>
          )}
        </div>

        {/* Device & Session Fingerprint */}
        <div className="wa-settings-card col-12">
          <div className="wa-settings-card-header">
            <div className="wa-settings-card-title-group">
              <div className="wa-settings-icon-badge wrench">
                <Globe size={20} />
              </div>
              <div>
                <div className="wa-settings-card-title">Browser & Device Identity Emulation</div>
                <div className="wa-settings-card-subtitle">
                  Signature headers passed during Baileys WebSocket handshake
                </div>
              </div>
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
              gap: 16,
            }}
          >
            <div className="wa-status-stat-box">
              <span className="wa-stat-box-label">PLATFORM SIGNATURE</span>
              <span style={{ fontSize: 13, color: "#f3f4f6", fontWeight: 600 }}>
                macOS Sonoma 14.5 (Desktop Client)
              </span>
            </div>
            <div className="wa-status-stat-box">
              <span className="wa-stat-box-label">BROWSER USER-AGENT</span>
              <span style={{ fontSize: 13, color: "#f3f4f6", fontWeight: 600 }}>
                Google Chrome 127.0.6533.120
              </span>
            </div>
            <div className="wa-status-stat-box">
              <span className="wa-stat-box-label">HANDSHAKE PROTOCOL</span>
              <span style={{ fontSize: 13, color: "#f3f4f6", fontWeight: 600 }}>
                Noise_XX_25519_AESGCM_SHA256
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
