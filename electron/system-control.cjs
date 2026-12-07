const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const SETTINGS_URIS = Object.freeze({
  home: 'ms-settings:',
  wifi: 'ms-settings:network-wifi',
  network: 'ms-settings:network-status',
  bluetooth: 'ms-settings:bluetooth',
  display: 'ms-settings:display',
  sound: 'ms-settings:sound',
  battery: 'ms-settings:batterysaver',
  power: 'ms-settings:powersleep',
  apps: 'ms-settings:appsfeatures',
  storage: 'ms-settings:storagesense',
  windowsupdate: 'ms-settings:windowsupdate',
  privacy: 'ms-settings:privacy',
  notifications: 'ms-settings:notifications',
});

const MEDIA_VK = Object.freeze({
  play_pause: 0xB3,
  next: 0xB0,
  previous: 0xB1,
  stop: 0xB2,
});

const CORE_AUDIO_CS = `
using System;
using System.Runtime.InteropServices;
namespace OrvixSys {
  [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IAudioEndpointVolume {
    int RegisterControlChangeNotify(IntPtr pNotify);
    int UnregisterControlChangeNotify(IntPtr pNotify);
    int GetChannelCount(out uint pnChannelCount);
    int SetMasterVolumeLevel(float fLevelDB, ref Guid pguidEventContext);
    int SetMasterVolumeLevelScalar(float fLevel, ref Guid pguidEventContext);
    int GetMasterVolumeLevel(out float pfLevelDB);
    int GetMasterVolumeLevelScalar(out float pfLevel);
    int SetChannelVolumeLevel(uint nChannel, float fLevelDB, ref Guid pguidEventContext);
    int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, ref Guid pguidEventContext);
    int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
    int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid pguidEventContext);
    int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
    int GetVolumeStepInfo(out uint pnStep, out uint pnStepCount);
    int VolumeStepUp(ref Guid pguidEventContext);
    int VolumeStepDown(ref Guid pguidEventContext);
    int QueryHardwareSupport(out uint pdwHardwareSupportMask);
    int GetVolumeRange(out float pflMindB, out float pflMaxdB, out float pflIncrementdB);
  }
  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IMMDevice {
    int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
  }
  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IMMDeviceEnumerator {
    int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
  }
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
  public class MMDeviceEnumeratorComObject { }
  public static class AudioControl {
    static IAudioEndpointVolume Endpoint() {
      var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
      IMMDevice dev;
      Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(0, 1, out dev));
      Guid iid = typeof(IAudioEndpointVolume).GUID;
      object o;
      Marshal.ThrowExceptionForHR(dev.Activate(ref iid, 23, IntPtr.Zero, out o));
      return (IAudioEndpointVolume)o;
    }
    public static int GetVolume() {
      float level;
      Marshal.ThrowExceptionForHR(Endpoint().GetMasterVolumeLevelScalar(out level));
      return (int)Math.Round(level * 100.0);
    }
    public static bool GetMute() {
      bool muted;
      Marshal.ThrowExceptionForHR(Endpoint().GetMute(out muted));
      return muted;
    }
    public static void SetVolume(int percent) {
      float scalar = Math.Max(0f, Math.Min(1f, percent / 100f));
      Guid ctx = Guid.Empty;
      Marshal.ThrowExceptionForHR(Endpoint().SetMasterVolumeLevelScalar(scalar, ref ctx));
    }
    public static void SetMute(bool muted) {
      Guid ctx = Guid.Empty;
      Marshal.ThrowExceptionForHR(Endpoint().SetMute(muted, ref ctx));
    }
  }
  public static class MediaKey {
    [DllImport("user32.dll")] static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    public static void Tap(byte vk) {
      keybd_event(vk, 0, 1, UIntPtr.Zero);
      keybd_event(vk, 0, 3, UIntPtr.Zero);
    }
  }
}
`;

function runPowerShell(script, timeoutMs = 6000) {
  if (process.platform !== 'win32') {
    return Promise.resolve({ ok: false, error: 'System hardware controls require Windows.' });
  }
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return new Promise(resolve => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        const out = String(stdout || '').trim();
        if (error) {
          resolve({ ok: false, error: String(stderr || error.message || 'PowerShell execution failed.').trim().slice(0, 300) });
          return;
        }
        if (!out) {
          resolve({ ok: true });
          return;
        }
        try {
          resolve({ ok: true, data: JSON.parse(out) });
        } catch {
          resolve({ ok: true, raw: out });
        }
      }
    );
  });
}

function createSystemControl({ shell, getSnapshot, emitApproval } = {}) {
  const pendingApprovals = new Map();

  async function audioAction(op, arg) {
    const safeOp = op === 'set' ? 'set' : op === 'mute' ? 'mute' : 'get';
    const clamped = Number.isFinite(Number(arg)) ? Math.max(0, Math.min(100, Math.round(Number(arg)))) : 0;
    const muteFlag = arg === true ? '$true' : '$false';
    const script = `
Add-Type -TypeDefinition @'
${CORE_AUDIO_CS}
'@ -Language CSharp
if ('${safeOp}' -eq 'set') { [OrvixSys.AudioControl]::SetVolume(${clamped}) }
elseif ('${safeOp}' -eq 'mute') { [OrvixSys.AudioControl]::SetMute(${muteFlag}) }
@{ volume = [OrvixSys.AudioControl]::GetVolume(); muted = [OrvixSys.AudioControl]::GetMute() } | ConvertTo-Json -Compress
`;
    const res = await runPowerShell(script, 6500);
    if (!res.ok) return { status: 'failed', message: res.error, verification: { verified: false, evidence: res.error } };
    const vol = Number(res.data?.volume);
    const muted = Boolean(res.data?.muted);
    return {
      status: 'ok',
      volume: Number.isFinite(vol) ? vol : undefined,
      muted,
      verification: { verified: Number.isFinite(vol), evidence: `System volume observed at ${vol}%${muted ? ' (muted)' : ''}.` },
    };
  }

  async function brightnessAction(op, arg) {
    const safeOp = op === 'set' ? 'set' : 'get';
    const clamped = Number.isFinite(Number(arg)) ? Math.max(0, Math.min(100, Math.round(Number(arg)))) : 50;
    const script = `
$cur = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $cur) { @{ supported = $false } | ConvertTo-Json -Compress; exit 0 }
if ('${safeOp}' -eq 'set') {
  $m = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($m) { Invoke-CimMethod -InputObject $m -MethodName WmiSetBrightness -Arguments @{ Timeout = 1; Brightness = ${clamped} } | Out-Null }
  Start-Sleep -Milliseconds 120
  $cur = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction SilentlyContinue | Select-Object -First 1
}
@{ supported = $true; brightness = [int]$cur.CurrentBrightness } | ConvertTo-Json -Compress
`;
    const res = await runPowerShell(script, 6000);
    if (!res.ok) return { status: 'failed', message: res.error, verification: { verified: false, evidence: res.error } };
    if (res.data?.supported === false) {
      return { status: 'unsupported', message: 'This display does not expose WMI brightness control (common on external desktop monitors).', verification: { verified: false, evidence: 'WmiMonitorBrightness unavailable.' } };
    }
    const level = Number(res.data?.brightness);
    return {
      status: 'ok',
      brightness: Number.isFinite(level) ? level : undefined,
      verification: { verified: Number.isFinite(level), evidence: `Display brightness observed at ${level}%.` },
    };
  }

  async function mediaAction(kind) {
    const vk = MEDIA_VK[kind];
    if (!vk) return { status: 'invalid_request', message: `Unsupported media action: ${kind}` };
    const script = `
Add-Type -TypeDefinition @'
${CORE_AUDIO_CS}
'@ -Language CSharp
[OrvixSys.MediaKey]::Tap(${vk})
@{ sent = $true } | ConvertTo-Json -Compress
`;
    const res = await runPowerShell(script, 5000);
    if (!res.ok) return { status: 'failed', message: res.error, verification: { verified: false, evidence: res.error } };
    return {
      status: 'ok',
      action: kind,
      verification: { verified: true, evidence: `Global OS media key '${kind}' dispatched.` },
    };
  }

  function requestApproval(action, targetLabel, runApproved) {
    const approvalId = randomUUID();
    const timer = setTimeout(() => {
      pendingApprovals.delete(approvalId);
      emitApproval?.({ type: 'approval_closed', approvalId, accepted: false });
    }, 120_000);
    timer.unref?.();
    pendingApprovals.set(approvalId, { id: approvalId, action, target: targetLabel, run: runApproved, timer });
    emitApproval?.({ type: 'approval', approvalId, taskId: 'fast-system-control', action, target: targetLabel });
    return {
      status: 'confirmation_required',
      approvalId,
      action,
      target: targetLabel,
      message: `Confirm "${action}" on "${targetLabel}" in Orvix before continuing. Nothing has run yet.`,
      verification: { verified: false, evidence: 'Awaiting explicit user approval.' },
    };
  }

  async function resolveApproval(approvalId, accepted) {
    const item = pendingApprovals.get(approvalId);
    if (!item) return null;
    clearTimeout(item.timer);
    pendingApprovals.delete(approvalId);
    emitApproval?.({ type: 'approval_closed', approvalId, accepted: Boolean(accepted), taskId: 'fast-system-control' });
    if (!accepted) {
      return { status: 'confirmation_declined', action: item.action, message: 'User declined this system action.', verification: { verified: false, evidence: 'Declined by user.' } };
    }
    const result = await item.run();
    emitApproval?.({ type: 'result', approvalId, taskId: 'fast-system-control', action: item.action, result });
    return result;
  }

  async function execute(input = {}) {
    const action = String(input.action || '').trim().toLowerCase();
    switch (action) {
      case 'volume_get':
        return audioAction('get');
      case 'volume_set': {
        if (!Number.isFinite(Number(input.level))) return { status: 'invalid_request', message: 'Provide numeric volume level (0-100).' };
        return audioAction('set', Number(input.level));
      }
      case 'volume_change': {
        const delta = Number(input.delta);
        if (!Number.isFinite(delta)) return { status: 'invalid_request', message: 'Provide numeric volume delta (e.g. 10 or -10).' };
        const current = await audioAction('get');
        if (current.status !== 'ok' || typeof current.volume !== 'number') return current;
        return audioAction('set', current.volume + delta);
      }
      case 'volume_mute':
      case 'volume_unmute':
      case 'volume_toggle_mute': {
        if (action === 'volume_mute') return audioAction('mute', true);
        if (action === 'volume_unmute') return audioAction('mute', false);
        const current = await audioAction('get');
        if (current.status !== 'ok') return current;
        return audioAction('mute', !current.muted);
      }
      case 'brightness_get':
        return brightnessAction('get');
      case 'brightness_set': {
        if (!Number.isFinite(Number(input.level))) return { status: 'invalid_request', message: 'Provide numeric brightness level (0-100).' };
        return brightnessAction('set', Number(input.level));
      }
      case 'brightness_change': {
        const delta = Number(input.delta);
        if (!Number.isFinite(delta)) return { status: 'invalid_request', message: 'Provide numeric brightness delta (e.g. 15 or -15).' };
        const current = await brightnessAction('get');
        if (current.status !== 'ok' || typeof current.brightness !== 'number') return current;
        return brightnessAction('set', current.brightness + delta);
      }
      case 'media_play_pause':
      case 'media_next':
      case 'media_previous':
      case 'media_stop':
        return mediaAction(action.replace(/^media_/, ''));
      case 'open_settings': {
        const key = String(input.page || 'home').trim().toLowerCase().replace(/[\s_-]+/g, '');
        const uri = SETTINGS_URIS[key] || SETTINGS_URIS.home;
        if (!shell?.openExternal) return { status: 'unavailable', message: 'Settings launcher unavailable.' };
        await shell.openExternal(uri);
        return { status: 'ok', page: key, uri, verification: { verified: true, evidence: `Opened Windows Settings (${uri}).` } };
      }
      case 'system_vitals': {
        const [snapshot, audio, brightness] = await Promise.all([
          Promise.resolve(getSnapshot ? getSnapshot() : null).catch(() => null),
          audioAction('get').catch(() => null),
          brightnessAction('get').catch(() => null),
        ]);
        return {
          status: 'ok',
          retrievedAt: new Date().toISOString(),
          volume: audio?.volume ?? snapshot?.Volume ?? null,
          muted: audio?.muted ?? snapshot?.Muted ?? null,
          brightness: brightness?.brightness ?? snapshot?.Brightness ?? null,
          batteryPercent: snapshot?.BatteryPercent ?? null,
          charging: snapshot?.Charging ?? null,
          onAcPower: snapshot?.OnAcPower ?? null,
          activeWindow: snapshot?.Windows?.find?.(w => w.Active) || null,
          media: snapshot?.Media || [],
          verification: { verified: true, evidence: 'Live system hardware and PC vitals sampled.' },
        };
      }
      case 'lock_screen':
        return requestApproval('lock_screen', 'Windows lock screen', async () => {
          if (process.platform !== 'win32') return { status: 'unsupported', message: 'Windows only.' };
          return new Promise(resolve => {
            execFile('rundll32.exe', ['user32.dll,LockWorkStation'], { windowsHide: true, timeout: 4000 }, err => {
              resolve(err ? { status: 'failed', message: err.message } : { status: 'ok', verification: { verified: true, evidence: 'Workstation lock dispatched.' } });
            });
          });
        });
      case 'sleep':
        return requestApproval('sleep', 'Put PC to sleep', async () => {
          if (process.platform !== 'win32') return { status: 'unsupported', message: 'Windows only.' };
          const res = await runPowerShell('Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState([System.Windows.Forms.PowerState]::Suspend, $false, $false) | Out-Null', 5000);
          return res.ok ? { status: 'ok', verification: { verified: true, evidence: 'System sleep initiated.' } } : { status: 'failed', message: res.error };
        });
      case 'restart':
      case 'shutdown': {
        const flag = action === 'restart' ? '/r' : '/s';
        return requestApproval(action, action === 'restart' ? 'Restart Windows PC' : 'Shut down Windows PC', async () => {
          if (process.platform !== 'win32') return { status: 'unsupported', message: 'Windows only.' };
          return new Promise(resolve => {
            execFile('shutdown.exe', [flag, '/t', '5'], { windowsHide: true, timeout: 4000 }, err => {
              resolve(err ? { status: 'failed', message: err.message } : { status: 'ok', verification: { verified: true, evidence: `${action} scheduled in 5 seconds.` } });
            });
          });
        });
      }
      default:
        return { status: 'invalid_request', message: `Unsupported system_control action: ${action}` };
    }
  }

  return { execute, resolveApproval, hasApproval: id => pendingApprovals.has(id) };
}

module.exports = { createSystemControl, SETTINGS_URIS };
