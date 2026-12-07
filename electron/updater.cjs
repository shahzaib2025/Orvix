// ============================================================================
// Orvix update service.
// Checks the public GitHub release feed, downloads a newer NSIS installer in
// the background, verifies it through electron-updater, and installs on
// restart. Never installs while an Agent task or voice session is active.
// ============================================================================

const STARTUP_DELAY_MS = 15_000;
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;
const MAX_RELEASE_NOTES = 1500;

function cleanNotes(value) {
  if (!value) return "";
  const text = Array.isArray(value)
    ? value.map(item => (typeof item === "string" ? item : item?.note || "")).join("\n")
    : String(value);
  return text
    .replace(/<[^>]+>/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_RELEASE_NOTES);
}

function friendlyError(error) {
  const message = String(error?.message || error || "Update check failed");
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo|net::ERR/i.test(message)) {
    return "Could not reach the update server. Check your internet connection and try again.";
  }
  if (/404|not found/i.test(message)) {
    return "No published release is available for this version yet.";
  }
  if (/403|rate limit/i.test(message)) {
    return "The update server refused the request. Try again later.";
  }
  return message.slice(0, 300);
}

function createUpdateService({ app, ipcMain, isBusy, onChange, log = console.log }) {
  let autoUpdater = null;
  let loadError = "";
  try {
    ({ autoUpdater } = require("electron-updater"));
  } catch (error) {
    loadError = error.message;
  }

  const supported = Boolean(autoUpdater) && app.isPackaged;
  const state = {
    phase: supported ? "idle" : app.isPackaged ? "error" : "dev",
    supported,
    currentVersion: app.getVersion(),
    availableVersion: "",
    releaseNotes: "",
    progress: 0,
    transferred: 0,
    total: 0,
    bytesPerSecond: 0,
    checkedAt: 0,
    error: supported ? "" : app.isPackaged ? `Update module unavailable: ${loadError}` : "",
    busy: false,
  };

  let checking = false;
  let downloading = false;
  let timers = [];

  const snapshot = () => ({ ...state, busy: Boolean(isBusy?.()) });
  const publish = patch => {
    if (patch) Object.assign(state, patch);
    onChange?.(snapshot());
    return snapshot();
  };

  const remember = () => {
    state.checkedAt = Date.now();
  };

  if (supported) {
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowDowngrade = false;
    autoUpdater.allowPrerelease = false;
    autoUpdater.logger = {
      info: message => log("[Updater]", message),
      warn: message => log("[Updater]", message),
      error: message => log("[Updater]", message),
      debug: () => {},
    };

    autoUpdater.on("checking-for-update", () => publish({ phase: "checking", error: "" }));
    autoUpdater.on("update-available", info => publish({
      phase: "available",
      availableVersion: String(info?.version || ""),
      releaseNotes: cleanNotes(info?.releaseNotes),
      progress: 0,
      transferred: 0,
      total: 0,
      error: "",
    }));
    autoUpdater.on("update-not-available", info => {
      remember();
      publish({
        phase: "up-to-date",
        availableVersion: "",
        releaseNotes: "",
        progress: 0,
        transferred: 0,
        total: 0,
        error: "",
        currentVersion: String(info?.version || app.getVersion()),
      });
    });
    autoUpdater.on("download-progress", progress => publish({
      phase: "downloading",
      progress: Math.max(0, Math.min(100, Number(progress?.percent) || 0)),
      transferred: Number(progress?.transferred) || 0,
      total: Number(progress?.total) || 0,
      bytesPerSecond: Number(progress?.bytesPerSecond) || 0,
    }));
    autoUpdater.on("update-downloaded", info => {
      remember();
      publish({
        phase: "ready",
        availableVersion: String(info?.version || state.availableVersion || ""),
        releaseNotes: cleanNotes(info?.releaseNotes) || state.releaseNotes,
        progress: 100,
        error: "",
      });
    });
    autoUpdater.on("error", error => {
      console.warn("[Updater] Update error:", error?.message || error);
      publish({ phase: "error", error: friendlyError(error) });
    });
  }

  async function check({ manual = false } = {}) {
    if (!supported) return publish();
    if (checking || downloading) return snapshot();
    if (state.phase === "ready") return snapshot();
    checking = true;
    try {
      publish({ phase: "checking", error: "" });
      await autoUpdater.checkForUpdates();
    } catch (error) {
      if (manual) console.warn("[Updater] Check failed:", error?.message || error);
      publish({ phase: "error", error: friendlyError(error) });
    } finally {
      checking = false;
    }
    return snapshot();
  }

  async function download() {
    if (!supported) return publish();
    if (downloading) return snapshot();
    if (state.phase === "ready") return snapshot();
    if (!state.availableVersion) {
      return publish({ phase: "error", error: "Check for updates before downloading." });
    }
    downloading = true;
    try {
      publish({ phase: "downloading", progress: 0, error: "" });
      await autoUpdater.downloadUpdate();
    } catch (error) {
      console.warn("[Updater] Download failed:", error?.message || error);
      publish({ phase: "error", error: friendlyError(error) });
    } finally {
      downloading = false;
    }
    return snapshot();
  }

  function install() {
    if (!supported) {
      return { ok: false, reason: "unsupported", message: "Updates are available in the installed app only." };
    }
    if (state.phase !== "ready") {
      return { ok: false, reason: "not-ready", message: "The update has not finished downloading." };
    }
    if (isBusy?.()) {
      return {
        ok: false,
        reason: "busy",
        message: "An Agent task or voice session is still running. Finish or stop it, then restart to update.",
      };
    }
    publish({ phase: "installing" });
    setTimeout(() => {
      try {
        autoUpdater.quitAndInstall(false, true);
      } catch (error) {
        publish({ phase: "error", error: friendlyError(error) });
      }
    }, 80);
    return { ok: true };
  }

  function registerIpc() {
    if (!ipcMain) return;
    ipcMain.handle("orvix:update-state", () => snapshot());
    ipcMain.handle("orvix:update-check", () => check({ manual: true }));
    ipcMain.handle("orvix:update-download", () => download());
    ipcMain.handle("orvix:update-install", () => install());
  }

  function start() {
    registerIpc();
    publish();
    if (!supported) return;
    const first = setTimeout(() => { void check(); }, STARTUP_DELAY_MS);
    const loop = setInterval(() => { void check(); }, CHECK_INTERVAL_MS);
    first.unref?.();
    loop.unref?.();
    timers = [first, loop];
  }

  function stop() {
    for (const timer of timers) clearTimeout(timer);
    timers = [];
  }

  return { start, stop, check, download, install, state: snapshot };
}

module.exports = { createUpdateService, friendlyError, cleanNotes };
