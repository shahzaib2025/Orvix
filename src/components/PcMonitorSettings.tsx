import { useEffect, useRef, useState } from 'react';
import type { PcMonitorState } from '../desktop';

export default function PcMonitorSettings() {
  const [state, setState] = useState<PcMonitorState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestBusy = useRef(false);

  useEffect(() => {
    const desktop = window.orvixDesktop;
    if (!desktop || typeof desktop.getPcMonitorState !== 'function' || typeof desktop.onPcMonitorStateChanged !== 'function') return;
    let alive = true;
    let receivedUpdate = false;
    const unsubscribe = desktop.onPcMonitorStateChanged(value => {
      receivedUpdate = true;
      if (alive) setState(value);
    });
    desktop.getPcMonitorState().then(value => {
      if (alive && !receivedUpdate) setState(value);
    }).catch(() => {
      if (alive) setError('The PC monitor setting could not be read.');
    });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  async function change(next: boolean) {
    if (requestBusy.current) return;
    requestBusy.current = true;
    setBusy(true);
    setError('');
    try {
      if (window.orvixDesktop?.setPcMonitorEnabled) {
        setState(await window.orvixDesktop.setPcMonitorEnabled(next));
      } else {
        setState({ supported: false, enabled: next, status: next ? 'on' : 'off' });
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The PC monitor setting could not be changed.');
    } finally {
      requestBusy.current = false;
      setBusy(false);
    }
  }

  const enabled = state?.enabled ?? true;
  const message = error || (enabled
    ? 'On · PC sensor telemetry is active for system inspections, active window titles, and voice grounding.'
    : 'Off · Background monitor daemon is completely stopped (0% CPU, 0 MB memory).');

  return (
    <section id="settings-pc-monitor" className="settings-section" aria-labelledby="settings-pc-monitor-title">
      <div className="settings-section-heading">
        <h2 id="settings-pc-monitor-title">PC sensor monitor</h2>
        <p>Background system telemetry (active window, battery, volume, brightness) used for agent grounding.</p>
      </div>
      <div className="settings-rows">
        <div className="settings-row">
          <div className="settings-row-copy">
            <strong>Enable PC sensor monitor</strong>
            <p>When turned off, the background monitor daemon and file watchers are completely terminated, reducing background processes and freeing up CPU and memory.</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Enable PC sensor monitor"
            aria-checked={enabled}
            aria-describedby="pc-monitor-setting-status"
            disabled={busy}
            className={`toggle${enabled ? ' on' : ''}`}
            onClick={() => void change(!enabled)}
          >
            <span />
          </button>
        </div>
      </div>
      <p id="pc-monitor-setting-status" role="status" className="startup-setting-status">{message}</p>
    </section>
  );
}
