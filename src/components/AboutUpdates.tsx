import { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw, RotateCw } from 'lucide-react';
import type { UpdateState } from '../desktop';
import './about-updates.css';

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0 MB';
  const mb = value / (1024 * 1024);
  if (mb < 1) return `${Math.max(1, Math.round(value / 1024))} KB`;
  return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
}

function relativeTime(at: number): string {
  if (!at) return 'not yet';
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  return `${hours} hour${hours === 1 ? '' : 's'} ago`;
}

function statusLine(state: UpdateState, manualChecked: boolean): string {
  switch (state.phase) {
    case 'dev':
      return 'Update checks run in the installed app.';
    case 'idle':
      return 'Not checked yet. Orvix checks automatically after launch.';
    case 'checking':
      return 'Checking for updates…';
    case 'up-to-date':
      return manualChecked ? "You're on the latest version." : `Up to date · checked ${relativeTime(state.checkedAt)}`;
    case 'available':
      return state.availableVersion ? `Version ${state.availableVersion} is available.` : 'An update is available.';
    case 'downloading':
      return `Downloading ${Math.round(state.progress)}% · ${formatBytes(state.transferred)} of ${formatBytes(state.total)}`;
    case 'ready':
      return state.availableVersion ? `Version ${state.availableVersion} is ready to install.` : 'The update is ready to install.';
    case 'installing':
      return 'Restarting to install the update…';
    case 'error':
      return state.error || 'The update check failed.';
    default:
      return '';
  }
}

export function AboutUpdates() {
  const [state, setState] = useState<UpdateState | null>(null);
  const [manualChecked, setManualChecked] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const bridge = window.orvixDesktop;
    if (!bridge?.getUpdateState) return;
    let alive = true;
    bridge.getUpdateState()
      .then(value => { if (alive) setState(value); })
      .catch(() => {});
    const stop = bridge.onUpdateState?.(value => { if (alive) setState(value); });
    return () => { alive = false; stop?.(); };
  }, []);

  const runCheck = useCallback(async () => {
    setManualChecked(true);
    setNotice('');
    try {
      const value = await window.orvixDesktop?.checkForUpdates?.();
      if (value) setState(value);
    } catch {
      setNotice('Could not start the update check.');
    }
  }, []);

  const runDownload = useCallback(async () => {
    setNotice('');
    try {
      const value = await window.orvixDesktop?.downloadUpdate?.();
      if (value) setState(value);
    } catch {
      setNotice('Could not start the download.');
    }
  }, []);

  const runInstall = useCallback(async () => {
    setNotice('');
    try {
      const result = await window.orvixDesktop?.installUpdate?.();
      if (result && !result.ok) setNotice(result.message || 'The update cannot restart right now.');
    } catch {
      setNotice('Could not restart to install the update.');
    }
  }, []);

  if (!state) {
    return (
      <section className="settings-panel">
        <div className="settings-panel-header">
          <h3>About Orvix</h3>
          <p>Update status is not available in this build.</p>
        </div>
      </section>
    );
  }

  const busy = state.busy;
  const canCheck = state.supported && state.phase !== 'checking' && state.phase !== 'downloading' && state.phase !== 'ready' && state.phase !== 'installing';
  const showProgress = state.phase === 'downloading';

  return (
    <div className="settings-stack">
      <section className="settings-panel about-update-panel">
        <div className="settings-panel-header">
          <h3>About Orvix</h3>
          <p>Orvix installs updates from the published GitHub release feed.</p>
        </div>
        <div className="settings-rows">
          <div className="settings-row">
            <div className="settings-row-copy">
              <strong>Version {state.currentVersion}</strong>
              <p className={`about-update-status is-${state.phase}`}>{statusLine(state, manualChecked)}</p>
              {showProgress && (
                <div
                  className="about-update-progress"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(state.progress)}
                >
                  <span style={{ width: `${Math.max(2, Math.min(100, state.progress))}%` }} />
                </div>
              )}
            </div>
            {state.phase === 'available' ? (
              <button type="button" className="settings-action-btn" onClick={runDownload}>
                <Download size={13} aria-hidden="true" /> Download
              </button>
            ) : state.phase === 'ready' ? (
              <button
                type="button"
                className="settings-action-btn"
                onClick={runInstall}
                disabled={busy}
                title={busy ? 'Finish the running Agent task or voice session first.' : undefined}
              >
                <RotateCw size={13} aria-hidden="true" /> Restart &amp; update
              </button>
            ) : (
              <button type="button" className="settings-action-btn" onClick={runCheck} disabled={!canCheck}>
                <RefreshCw size={13} aria-hidden="true" /> Check for updates
              </button>
            )}
          </div>

          {state.phase === 'ready' && busy && (
            <div className="settings-row">
              <div className="settings-row-copy">
                <strong>Agent work is still running</strong>
                <p>Finish or stop the current task, then restart to install the update.</p>
              </div>
              <span className="settings-value">Waiting</span>
            </div>
          )}

          {state.phase === 'error' && state.supported && (
            <div className="settings-row">
              <div className="settings-row-copy">
                <strong>Update check failed</strong>
                <p>The installed version keeps working. Try again when the connection is stable.</p>
              </div>
              <button type="button" className="settings-action-btn" onClick={runCheck} disabled={!canCheck}>
                Retry
              </button>
            </div>
          )}

          {notice && (
            <div className="settings-row">
              <div className="settings-row-copy">
                <strong>Update</strong>
                <p>{notice}</p>
              </div>
            </div>
          )}

          {state.checkedAt > 0 && state.phase !== 'up-to-date' && (
            <div className="settings-row">
              <div className="settings-row-copy">
                <strong>Last check</strong>
                <p>{relativeTime(state.checkedAt)}</p>
              </div>
              <span className="settings-value">{state.supported ? 'Automatic' : 'Manual'}</span>
            </div>
          )}
        </div>
      </section>

      {state.phase === 'ready' && state.releaseNotes && (
        <section className="settings-panel">
          <div className="settings-panel-header">
            <h3>What&apos;s new in {state.availableVersion}</h3>
            <p>{state.releaseNotes}</p>
          </div>
        </section>
      )}
    </div>
  );
}
