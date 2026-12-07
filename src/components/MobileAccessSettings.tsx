import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import type { MobileLiveInfo, RemoteAccessState, RemotePairing } from '../desktop';
import { copyTextToClipboard } from '../clipboard';
import './mobile-access-settings.css';

function formatWhen(value: number | null | undefined) {
  if (!value) return '';
  return new Date(value).toLocaleString();
}

function countdown(expiresAt: number, now: number) {
  const remaining = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  const minutes = Math.floor(remaining / 60);
  const seconds = remaining % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function sameMobileLiveInfo(a: MobileLiveInfo | null, b: MobileLiveInfo): boolean {
  return Boolean(a && a.host === b.host && a.port === b.port && a.version === b.version);
}

function sameRemoteAccessState(a: RemoteAccessState | null, b: RemoteAccessState): boolean {
  return Boolean(
    a &&
    a.supported === b.supported &&
    a.enabled === b.enabled &&
    a.status === b.status &&
    a.host === b.host &&
    a.port === b.port &&
    a.url === b.url &&
    a.startedAt === b.startedAt &&
    a.lastPairingAt === b.lastPairingAt &&
    a.pairing.active === b.pairing.active &&
    a.pairing.expiresAt === b.pairing.expiresAt &&
    a.error === b.error
  );
}

const LIVE_AGENT_VERSION = '20261118-1';

function liveAgentUrl(value: string | null | undefined) {
  if (!value) return '';
  try {
    const host = new URL(value).hostname;
    if (!host || host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '::1' || host === '::') return '';
    return `https://${host}:8082/desktop/?page=agent&v=${LIVE_AGENT_VERSION}`;
  } catch {
    return '';
  }
}

export default function MobileAccessSettings() {
  const [state, setState] = useState<RemoteAccessState | null>(null);
  const [pairing, setPairing] = useState<RemotePairing | null>(null);
  const [liveInfo, setLiveInfo] = useState<MobileLiveInfo | null>(null);
  const [liveQr, setLiveQr] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const desktop = window.orvixDesktop;
    if (!desktop?.getRemoteAccessState) return;
    let alive = true;
    desktop.getRemoteAccessState()
      .then(value => { if (alive) setState(value); })
      .catch(error => { if (alive) setNotice(error instanceof Error ? error.message : 'Mobile access could not be read.'); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const desktop = window.orvixDesktop;
    if (!desktop?.getMobileLiveInfo) return;
    let alive = true;
    const refresh = () => {
      desktop.getMobileLiveInfo?.()
        .then(value => {
          if (alive) setLiveInfo(current => (sameMobileLiveInfo(current, value) ? current : value));
        })
        .catch(() => { /* Keep the last known address. */ });
    };
    const refreshIfVisible = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      refresh();
    };
    refresh();
    const timer = window.setInterval(refreshIfVisible, 10000);
    document.addEventListener('visibilitychange', refreshIfVisible);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    };
  }, []);

  useEffect(() => {
    if (!pairing || pairing.expiresAt <= Date.now()) return;
    setNow(Date.now());
    const tick = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const currentNow = Date.now();
      setNow(currentNow);
      if (currentNow >= pairing.expiresAt) window.clearInterval(timer);
    };
    const timer = window.setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [pairing]);

  const liveAgentTarget = liveAgentUrl(
    liveInfo?.host ? `http://${liveInfo.host}` : (state?.url || pairing?.phoneUrl),
  );

  useEffect(() => {
    if (!liveAgentTarget) {
      setLiveQr('');
      return;
    }
    let alive = true;
    QRCode.toDataURL(liveAgentTarget, {
      width: 440,
      margin: 4,
      errorCorrectionLevel: 'L',
      color: { dark: '#101318', light: '#ffffff' },
    }).then(url => { if (alive) setLiveQr(url); })
      .catch(() => { if (alive) setLiveQr(''); });
    return () => { alive = false; };
  }, [liveAgentTarget]);

  const remaining = pairing ? Math.max(0, Math.ceil((pairing.expiresAt - now) / 1000)) : 0;
  const expired = Boolean(pairing && remaining <= 0);
  const supported = state?.supported !== false;
  const enabled = state?.enabled === true;
  const changing = busy || state?.status === 'starting';

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const refresh = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      window.orvixDesktop?.getRemoteAccessState?.()
        .then(value => {
          if (alive) setState(current => (sameRemoteAccessState(current, value) ? current : value));
        })
        .catch(() => { /* Keep the last known state while the core is busy. */ });
    };
    const timer = window.setInterval(refresh, 10000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [enabled]);

  async function toggle(next: boolean) {
    if (busy || !supported || !state) return;
    if (!next && !window.confirm('Disable local remote access and revoke every paired browser?')) return;
    setBusy(true);
    setNotice('');
    try {
      const desktop = window.orvixDesktop;
      const result = next ? await desktop?.enableRemoteAccess?.() : await desktop?.disableRemoteAccess?.();
      if (!result) throw new Error('The desktop bridge does not support mobile access yet.');
      setState(result);
      setPairing(null);
      setNotice(next ? 'Local remote core is on. It is reachable only from this computer.' : 'Local remote core is off. All paired browsers were revoked.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Mobile access could not be changed.');
      try {
        const current = await window.orvixDesktop?.getRemoteAccessState?.();
        if (current) setState(current);
      } catch { /* Keep the last known state. */ }
    } finally {
      setBusy(false);
    }
  }

  async function makePairing() {
    if (busy || !enabled) return;
    setBusy(true);
    setNotice('');
    try {
      const result = await window.orvixDesktop?.createRemotePairing?.();
      if (!result) throw new Error('The desktop bridge does not support pairing yet.');
      setPairing(result);
      setNow(Date.now());
      setNotice('One-time local pairing link created. It expires in five minutes.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'A pairing link could not be created.');
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    if (!pairing) return;
    try {
      await copyTextToClipboard(pairing.phoneUrl || pairing.url);
      setNotice('Pairing link copied. Treat it as a temporary password.');
    } catch {
      setNotice('The pairing link could not be copied. Select it manually.');
    }
  }

  async function copyCode() {
    if (!pairing) return;
    try {
      await copyTextToClipboard(pairing.code);
      setNotice('Pairing code copied. It expires in five minutes.');
    } catch {
      setNotice('The pairing code could not be copied. Select it manually.');
    }
  }

  function openLink() {
    if (!pairing) return;
    void window.orvixDesktop?.openExternalUrl?.(pairing.url);
  }

  async function revokeAll() {
    if (busy || !enabled) return;
    if (!window.confirm('Revoke every paired browser? They will all need a new pairing link.')) return;
    setBusy(true);
    setNotice('');
    try {
      const result = await window.orvixDesktop?.revokeRemoteSessions?.();
      if (!result) throw new Error('The desktop bridge does not support revocation yet.');
      setState(result);
      setPairing(null);
      setNotice('All local sessions revoked. The desktop secret was rotated.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Sessions could not be revoked.');
    } finally {
      setBusy(false);
    }
  }

  const statusText = !state
    ? 'Checking local remote access…'
    : !supported
      ? 'Unavailable · Windows secure storage is required.'
      : state?.status === 'error'
        ? `Error · ${state?.error || 'The local core could not start.'}`
        : enabled
          ? `On · ${state?.url || '127.0.0.1'}`
          : 'Off · Legacy browser pairing is off. The Live Agent QR still works.';

  return <section id="settings-mobile-access" className="settings-section" aria-labelledby="settings-mobile-access-title">
    <div className="settings-section-heading">
      <h2 id="settings-mobile-access-title">Mobile access</h2>
      <p>Connect Orvix Mobile on the same Wi-Fi. Scan the Live Agent QR below. The legacy browser pairing server is optional and only needed for browser access.</p>
    </div>

    <div className="settings-rows">
      <div className="settings-row">
        <div className="settings-row-copy">
          <strong>Enable legacy browser pairing</strong>
          <p>Starts the old browser pairing server for this PC. Orvix Mobile uses the Live Agent QR above and does not need this switch.</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-label="Enable local remote core"
          aria-checked={enabled}
          aria-describedby="mobile-access-status"
          disabled={!supported || changing || !state}
          className={`toggle${enabled ? ' on' : ''}`}
          onClick={() => void toggle(!enabled)}
        >
          <span />
        </button>
      </div>
    </div>

    <p id="mobile-access-status" role="status" className="startup-setting-status">{statusText}</p>

    {liveAgentTarget && <div className="mobile-access-panel mobile-access-live-panel">
      <div className="mobile-access-panel-head">
        <div>
          <strong>Live Agent QR</strong>
          <p>{liveInfo?.host ? `Current PC address · ${liveInfo.host}` : 'Current PC address'}</p>
        </div>
        <span className="mobile-access-live">Ready</span>
      </div>
      <p className="mobile-access-hint">
        Scan this inside <strong>Orvix Mobile</strong>. It opens the Live Agent directly — no pairing code needed.
      </p>
      {liveQr ? <img className="mobile-access-qr" src={liveQr} alt="Scan inside Orvix Mobile to open your Live Agent" /> : null}
      <code className="mobile-access-link">{liveAgentTarget}</code>
      <p className="mobile-access-hint">No certificate install is needed in the Orvix Mobile app. Keep the PC on the same Wi-Fi and the Orvix Mobile Server running.</p>
    </div>}

    {enabled && <div className="mobile-access-panel">
      <div className="mobile-access-panel-head">
        <div>
          <strong>Legacy browser access</strong>
          <p>One-time local browser link · not used by Orvix Mobile</p>
        </div>
        <button type="button" className="mobile-access-secondary" disabled={busy} onClick={() => void makePairing()}>
          {pairing ? 'Replace browser link' : 'Create browser link'}
        </button>
      </div>

      {pairing && <div className="mobile-access-link-block">
        <div className="mobile-access-link-head">
          <span>{expired ? 'Expired link' : `Expires in ${countdown(pairing.expiresAt, now)}`}</span>
          {pairing && !expired && <span className="mobile-access-live">Ready</span>}
        </div>
        <code className="mobile-access-link">{pairing.phoneUrl || pairing.url}</code>
        <div className="mobile-access-actions">
          <button type="button" className="mobile-access-secondary" disabled={expired} onClick={() => void copyLink()}>Copy link</button>
          <button type="button" className="mobile-access-secondary" disabled={expired} onClick={() => void copyCode()}>Copy code</button>
          <button type="button" className="mobile-access-secondary" disabled={expired} onClick={openLink}>Open local test</button>
        </div>
        <p className="mobile-access-hint">
          This one-time link is only for the legacy browser remote. For Orvix Mobile, use the Live Agent QR above.
        </p>
        <p className="mobile-access-hint">Browser address: <code>{pairing.phoneUrl || pairing.url}</code></p>
        <p className="mobile-access-hint"><strong>Legacy pairing code:</strong> <code>{pairing.code}</code></p>
      </div>}

      <div className="mobile-access-facts">
        <div><span>Agent bridge</span><strong>Status · chat · steer · cancel</strong></div>
        <div><span>Approvals</span><strong>Desktop only</strong></div>
        <div><span>Reachability</span><strong>Local Wi-Fi · paired devices</strong></div>
        <div><span>Session model</span><strong>30 day bearer / cookie</strong></div>
        <div><span>Revocation</span><strong>Revoke all · rotate secret</strong></div>
      </div>

      <div className="mobile-access-footer">
        <span>{state?.lastPairingAt ? `Last paired ${formatWhen(state.lastPairingAt)}` : 'No browser paired since this server started.'}</span>
        <button type="button" className="mobile-access-danger" disabled={busy} onClick={() => void revokeAll()}>Revoke all</button>
      </div>
    </div>}

    <div className="mobile-access-warning">
      <strong>Local-only connection.</strong>
      <p>The Live Agent QR only carries this PC’s current Wi-Fi address. The legacy browser pairing link is a separate temporary bearer credential; anyone who has it within five minutes can pair a browser. Approvals and Full access remain desktop-only.</p>
    </div>

    <p className="settings-note" role="status" aria-live="polite">{notice}</p>
  </section>;
}
