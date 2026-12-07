function registerBrowserIpc({ ipcMain, getMainWindow, getManager }) {
  const requireMain = event => {
    const window = getMainWindow();
    if (!window || window.isDestroyed() || event.sender !== window.webContents) throw new Error('Unavailable from this window.');
    return window;
  };
  const manager = () => {
    const value = getManager();
    if (!value) throw new Error('The in-app browser is not available.');
    return value;
  };
  const taskId = input => {
    if (typeof input?.taskId !== 'string' || !input.taskId.trim()) throw new Error('A task ID is required for the browser.');
    return input.taskId;
  };
  const tabId = input => {
    if (typeof input?.tabId !== 'string' || input.tabId.length > 100) throw new Error('A browser tab ID is required.');
    return input.tabId;
  };
  const url = input => {
    if (input?.url !== undefined && typeof input.url !== 'string') throw new Error('The browser URL must be text.');
    return input?.url;
  };

  ipcMain.handle('orvix:browser-open', (event, input) => {
    requireMain(event);
    return manager().open({ taskId: taskId(input), url: url(input) });
  });
  ipcMain.handle('orvix:browser-create-tab', (event, input) => {
    requireMain(event);
    const tab = manager().createTab({ taskId: taskId(input), url: url(input), activate: input?.activate !== false });
    return manager().getState(tab.taskId);
  });
  ipcMain.handle('orvix:browser-close-tab', (event, input) => {
    requireMain(event);
    return manager().closeTab(tabId(input));
  });
  ipcMain.handle('orvix:browser-activate-tab', (event, input) => {
    requireMain(event);
    return manager().activateTab(tabId(input));
  });
  ipcMain.handle('orvix:browser-navigate', (event, input) => {
    requireMain(event);
    return manager().navigate(tabId(input), url(input));
  });
  ipcMain.handle('orvix:browser-back', (event, input) => {
    requireMain(event);
    return manager().back(tabId(input));
  });
  ipcMain.handle('orvix:browser-forward', (event, input) => {
    requireMain(event);
    return manager().forward(tabId(input));
  });
  ipcMain.handle('orvix:browser-reload', (event, input) => {
    requireMain(event);
    return manager().reload(tabId(input));
  });
  ipcMain.handle('orvix:browser-stop', (event, input) => {
    requireMain(event);
    return manager().stop(tabId(input));
  });
  ipcMain.handle('orvix:browser-find', (event, input) => {
    requireMain(event);
    return manager().find(tabId(input), typeof input?.text === 'string' ? input.text : '', { forward: input?.forward, findNext: input?.findNext });
  });
  ipcMain.handle('orvix:browser-stop-find', (event, input) => {
    requireMain(event);
    return manager().stopFind(tabId(input));
  });
  ipcMain.handle('orvix:browser-set-zoom', (event, input) => {
    requireMain(event);
    return manager().setZoom(tabId(input), input?.factor);
  });
  ipcMain.handle('orvix:browser-pick-element', (event, input) => {
    requireMain(event);
    return manager().pickElement(tabId(input));
  });
  ipcMain.handle('orvix:browser-cancel-pick', (event, input) => {
    requireMain(event);
    return manager().cancelPickElement(tabId(input));
  });
  ipcMain.handle('orvix:browser-set-bounds', (event, input) => {
    requireMain(event);
    return manager().setBounds(input ?? {});
  });
  ipcMain.on('orvix:browser-set-bounds-fast', (event, input) => {
    try {
      requireMain(event);
      manager().setBoundsFast(input ?? {});
    } catch {}
  });
  ipcMain.handle('orvix:browser-set-visible', (event, input) => {
    requireMain(event);
    return manager().setVisible(input ?? {});
  });
  ipcMain.handle('orvix:browser-get-state', (event, input) => {
    requireMain(event);
    const requested = typeof input === 'string' ? input : input?.taskId;
    return requested ? manager().getState(requested) : manager().getState();
  });
  ipcMain.handle('orvix:browser-set-foreground', (event, input) => {
    requireMain(event);
    return manager().setForeground(input);
  });
  ipcMain.handle('orvix:browser-close-task', (event, input) => {
    requireMain(event);
    return manager().closeTask(taskId(input));
  });
  ipcMain.handle('orvix:browser-close-all', event => {
    requireMain(event);
    manager().closeAll();
    return manager().getState();
  });
  ipcMain.handle('orvix:browser-command', (event, input) => {
    requireMain(event);
    return manager().execute(input);
  });
}

module.exports = { registerBrowserIpc };
