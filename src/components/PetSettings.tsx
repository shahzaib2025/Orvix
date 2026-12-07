import { useEffect, useRef, useState } from 'react';
import type { PetState } from '../desktop';

export default function PetSettings() {
  const [state, setState] = useState<PetState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestBusy = useRef(false);

  useEffect(() => {
    const desktop = window.orvixDesktop;
    if (!desktop || typeof desktop.getPetState !== 'function' || typeof desktop.onPetStateChanged !== 'function') return;
    let alive = true;
    let receivedUpdate = false;
    const unsubscribe = desktop.onPetStateChanged(value => {
      receivedUpdate = true;
      if (alive) setState(value);
    });
    desktop.getPetState().then(value => {
      if (alive && !receivedUpdate) setState(value);
    }).catch(() => {
      if (alive) setError('The desktop pet setting could not be read.');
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
      if (window.orvixDesktop?.setPetEnabled) {
        setState(await window.orvixDesktop.setPetEnabled(next));
      } else {
        setState({ supported: false, enabled: next, status: next ? 'on' : 'off' });
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The desktop pet setting could not be changed.');
    } finally {
      requestBusy.current = false;
      setBusy(false);
    }
  }

  const enabled = state?.enabled ?? true;
  const message = error || (enabled
    ? 'On · Floating companion is active on your desktop and auto-starts on launch.'
    : 'Off · Pet window is closed and will not auto-start on launch.');

  return (
    <section id="settings-pet" className="settings-section" aria-labelledby="settings-pet-title">
      <div className="settings-section-heading">
        <h2 id="settings-pet-title">Desktop pet</h2>
        <p>Interactive floating desktop companion with animations and reactions.</p>
      </div>
      <div className="settings-rows">
        <div className="settings-row">
          <div className="settings-row-copy">
            <strong>Show desktop pet</strong>
            <p>When turned off, the pet window is closed and will not auto-start on launch, saving background CPU and GPU resources.</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Show desktop pet"
            aria-checked={enabled}
            aria-describedby="pet-setting-status"
            disabled={busy}
            className={`toggle${enabled ? ' on' : ''}`}
            onClick={() => void change(!enabled)}
          >
            <span />
          </button>
        </div>
      </div>
      <p id="pet-setting-status" role="status" className="startup-setting-status">{message}</p>
    </section>
  );
}
