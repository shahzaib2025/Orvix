function installSessionSafety({ powerMonitor, getMainWindow, onLock, onUnlock, onSuspend, onResume }) {
  let listening = false;
  const emit = state => {
    const main = getMainWindow();
    if (main && !main.isDestroyed()) main.webContents.send('orvix:session-state', { state });
  };
  const handleLock = () => { try { onLock?.(); } catch {} emit('locked'); };
  const handleUnlock = () => { try { onUnlock?.(); } catch {} emit('unlocked'); };
  const handleSuspend = () => { try { onSuspend?.(); } catch {} emit('suspended'); };
  const handleResume = () => { try { onResume?.(); } catch {} emit('resumed'); };

  return {
    start() {
      if (listening) return;
      powerMonitor.on('lock-screen', handleLock);
      powerMonitor.on('unlock-screen', handleUnlock);
      powerMonitor.on('suspend', handleSuspend);
      powerMonitor.on('resume', handleResume);
      listening = true;
    },
    stop() {
      if (!listening) return;
      powerMonitor.removeListener('lock-screen', handleLock);
      powerMonitor.removeListener('unlock-screen', handleUnlock);
      powerMonitor.removeListener('suspend', handleSuspend);
      powerMonitor.removeListener('resume', handleResume);
      listening = false;
    },
  };
}

module.exports = { installSessionSafety };
