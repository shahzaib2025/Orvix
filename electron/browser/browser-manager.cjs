const crypto = require('node:crypto');
const { session: electronSession } = require('electron');
const { createBrowserTab } = require('./browser-tab.cjs');
const { normalizeBrowserUrl } = require('./browser-policy.cjs');

const MAX_TASK_ID = 100;
const BATCH_ACTIONS = new Set(['click', 'hover', 'fill', 'fill_form', 'select', 'check', 'press', 'scroll', 'wait']);
const IDLE_HIBERNATE_MS = 5 * 60 * 1000;
const HIBERNATE_CHECK_MS = 60 * 1000;

function cleanTaskId(value) {
  const text = String(value ?? '').trim();
  if (!text || text.length > MAX_TASK_ID || !/^[\w-]+$/.test(text)) throw new Error('A valid task ID is required for the browser.');
  return text;
}

function cleanBounds(value) {
  if (!value || typeof value !== 'object') throw new Error('Browser bounds are required.');
  const number = key => {
    const result = Number(value[key]);
    if (!Number.isFinite(result) || result < 0 || result > 20_000) throw new Error(`Invalid browser ${key}.`);
    return Math.round(result);
  };
  const rawRadius = Number(value.borderRadius);
  const borderRadius = Number.isFinite(rawRadius) ? Math.max(0, Math.min(64, Math.round(rawRadius))) : 0;
  return { x: number('x'), y: number('y'), width: number('width'), height: number('height'), borderRadius };
}

function createBrowserManager({ window, onState }) {
  const tabs = new Map();
  const configuredPartitions = new Set();
  const focusedByTask = new Map();
  // The renderer owns which task is on screen. Agent tools may create and drive
  // tabs in the background, but they must never make another task visible.
  let foregroundTaskId = null;
  let visible = false;
  let hostSuppressed = false;
  let bounds = null;
  let destroyed = false;

  const partitionFor = taskId => `orvix-browser-${cleanTaskId(taskId).replace(/[^a-zA-Z0-9_-]/g, '_')}`;

  function configurePartition(partition) {
    if (configuredPartitions.has(partition)) return;
    configuredPartitions.add(partition);
    try {
      const target = electronSession.fromPartition(partition);
      target.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
      target.setPermissionCheckHandler(() => false);
      target.setDevicePermissionHandler(() => false);
      target.setDisplayMediaRequestHandler((_request, callback) => callback({}));
      // Browser pages may not read local files or silently write downloads.
      target.webRequest.onBeforeRequest({ urls: ['file://*/*'] }, (_details, callback) => callback({ cancel: true }));
      target.on('will-download', event => event.preventDefault());
    } catch (error) {
      console.warn('[Orvix browser] Could not configure browser partition:', error?.message || error);
    }
  }

  function taskTabs(taskId) {
    return taskId ? [...tabs.values()].filter(tab => tab.taskId === taskId) : [];
  }

  function focusedTabIdFor(taskId) {
    if (!taskId) return null;
    const taskTabList = taskTabs(taskId);
    const remembered = focusedByTask.get(taskId);
    const focused = taskTabList.find(tab => tab.id === remembered)?.id
      ?? taskTabList[0]?.id
      ?? null;
    if (focused) focusedByTask.set(taskId, focused);
    else focusedByTask.delete(taskId);
    return focused;
  }

  function state(taskId = foregroundTaskId, extra = {}) {
    const owner = taskId || null;
    const visibleTabs = taskTabs(owner);
    return {
      ...extra,
      taskId: owner,
      tabs: visibleTabs.map(tab => tab.state()),
      focusedTabId: focusedTabIdFor(owner),
      visible: Boolean(owner && owner === foregroundTaskId && visible && !hostSuppressed),
    };
  }

  function emit(extra) {
    if (destroyed) return;
    const payloadExtra = extra && typeof extra.agentActivated === 'boolean'
      ? { agentActivated: extra.agentActivated }
      : {};
    try {
      // Background tabs can still publish title/loading changes. Always send
      // the foreground task so another session cannot take over this panel.
      onState?.(state(foregroundTaskId, payloadExtra));
    } catch (error) {
      console.warn('[Orvix browser] Could not publish browser state:', error?.message || error);
    }
  }

  function hasUsableBounds() {
    return Boolean(bounds && bounds.width > 0 && bounds.height > 0);
  }

  function applyBounds() {
    const focusedTabId = focusedTabIdFor(foregroundTaskId);
    if (!bounds || !focusedTabId) return;
    // Only the focused native view needs layout. Hidden tabs are positioned
    // when they are activated, avoiding redundant Chromium view work while
    // background tabs are being prepared.
    tabs.get(focusedTabId)?.setBounds(bounds);
  }

  function showOnly(tabId) {
    const tab = tabId ? tabs.get(tabId) : null;
    const canShow = !hostSuppressed && visible && hasUsableBounds() && Boolean(tab && tab.taskId === foregroundTaskId);
    for (const item of tabs.values()) item.setVisible(canShow && item.id === tabId);
  }

  function setHostSuppressed(value) {
    hostSuppressed = Boolean(value);
    if (hostSuppressed) {
      visible = false;
      showOnly(null);
      emit();
    }
  }

  function focusActive() {
    const focusedTabId = focusedTabIdFor(foregroundTaskId);
    const tab = focusedTabId ? tabs.get(focusedTabId) : null;
    if (!tab) return;
    tab.focus();
  }

  function setForeground(input) {
    const requested = typeof input === 'string' ? input : input?.taskId;
    const owner = requested == null || String(requested).trim() === '' ? null : cleanTaskId(requested);
    if (owner === foregroundTaskId) return state(owner);
    foregroundTaskId = owner;
    visible = false;
    showOnly(null);
    emit();
    return state(owner);
  }

  function createTab({ taskId, url, activate = true }) {
    if (destroyed) throw new Error('The browser is closed.');
    const owner = cleanTaskId(taskId);
    const partition = partitionFor(owner);
    configurePartition(partition);
    const id = `tab_${crypto.randomUUID()}`;
    const tab = createBrowserTab({
      window,
      id,
      taskId: owner,
      partition,
      url: url || 'about:blank',
      onState: emit,
      onOpenTab: target => {
        try {
          createTab({ taskId: owner, url: target, activate: true });
        } catch (error) {
          console.warn('[Orvix browser] Could not open popup tab:', error?.message || error);
        }
      },
    });
    tabs.set(id, tab);
    if (!foregroundTaskId) {
      foregroundTaskId = owner;
      visible = Boolean(activate);
    }
    if (activate || !focusedByTask.get(owner)) focusedByTask.set(owner, id);
    if (owner === foregroundTaskId && activate) {
      visible = true;
      applyBounds();
      showOnly(id);
    }
    // The renderer owns the panel geometry. Keep a newly-created view hidden
    // until its first bounds/visible message so it cannot flash over the chat
    // at a stale position while the right panel is opening.
    tab.ready = tab.navigate(url || 'about:blank');
    emit();
    return tab;
  }

  function open({ taskId, url }) {
    const owner = cleanTaskId(taskId);
    if (foregroundTaskId !== owner) {
      foregroundTaskId = owner;
      visible = false;
      showOnly(null);
    }
    const existing = taskTabs(owner);
    visible = !hostSuppressed;
    if (!existing.length) {
      createTab({ taskId: owner, url, activate: true });
    } else {
      const tab = existing.find(item => item.id === focusedByTask.get(owner)) || existing[0];
      focusedByTask.set(owner, tab.id);
      if (url) tab.ready = tab.navigate(url);
      applyBounds();
      showOnly(tab.id);
      emit();
    }
    return state(owner);
  }

  function closeTab(tabId) {
    const tab = tabs.get(tabId);
    if (!tab) return state(foregroundTaskId);
    const owner = tab.taskId;
    tabs.delete(tabId);
    try { tab.dispose(); } catch {}
    if (focusedByTask.get(owner) === tabId) {
      const next = taskTabs(owner)[0] ?? null;
      if (next) focusedByTask.set(owner, next.id);
      else focusedByTask.delete(owner);
    }
    if (owner === foregroundTaskId) {
      const focusedTabId = focusedTabIdFor(owner);
      if (focusedTabId) {
        applyBounds();
        showOnly(focusedTabId);
      } else {
        visible = false;
        showOnly(null);
      }
    }
    emit();
    return state(owner);
  }

  function activateTab(tabId) {
    const tab = tabs.get(tabId);
    if (!tab) throw new Error('That browser tab is not open.');
    focusedByTask.set(tab.taskId, tab.id);
    if (tab.taskId === foregroundTaskId) {
      visible = true;
      applyBounds();
      showOnly(tab.id);
      // Switching tabs should hand wheel and keyboard input to the page, not
      // leave the previous host control focused.
      focusActive();
    }
    emit();
    return state(tab.taskId);
  }

  function navigate(tabId, url) {
    const tab = tabs.get(tabId);
    if (!tab) throw new Error('That browser tab is not open.');
    void tab.navigate(url).catch(error => console.warn('[Orvix browser] Navigation error:', error?.message || error));
    return state(tab.taskId);
  }

  function back(tabId) {
    const tab = tabs.get(tabId);
    if (tab) tab.back();
    return state(tab?.taskId ?? foregroundTaskId);
  }

  function forward(tabId) {
    const tab = tabs.get(tabId);
    if (tab) tab.forward();
    return state(tab?.taskId ?? foregroundTaskId);
  }

  function reload(tabId) {
    const tab = tabs.get(tabId);
    if (tab) tab.reload();
    return state(tab?.taskId ?? foregroundTaskId);
  }

  function stop(tabId) {
    const tab = tabs.get(tabId);
    if (tab) tab.stop();
    return state(tab?.taskId ?? foregroundTaskId);
  }

  function find(tabId, text, options) {
    const tab = tabs.get(tabId);
    if (tab) tab.find(text, options);
    return state(tab?.taskId ?? foregroundTaskId);
  }

  function stopFind(tabId) {
    const tab = tabs.get(tabId);
    if (tab) tab.stopFind();
    return state(tab?.taskId ?? foregroundTaskId);
  }

  function setZoom(tabId, factor) {
    const tab = tabs.get(tabId);
    if (tab) tab.setZoom(factor);
    return state(tab?.taskId ?? foregroundTaskId);
  }

  async function pickElement(tabId) {
    const tab = tabs.get(tabId);
    if (!tab) throw new Error('That browser tab is not open.');
    return tab.pickElement();
  }

  async function cancelPickElement(tabId) {
    const tab = tabs.get(tabId);
    if (!tab) return { cancelled: true };
    return tab.cancelPickElement();
  }

  function setBoundsFast(input = {}) {
    const requested = input?.taskId;
    const owner = requested ? cleanTaskId(requested) : foregroundTaskId;
    if (requested && owner !== foregroundTaskId) return;
    const wasUsable = hasUsableBounds();
    bounds = cleanBounds(input?.bounds ?? input);
    applyBounds();
    if (!wasUsable && hasUsableBounds() && visible && !hostSuppressed) {
      showOnly(focusedTabIdFor(foregroundTaskId));
    }
  }

  function setBounds(input = {}) {
    const requested = input?.taskId;
    const owner = requested ? cleanTaskId(requested) : foregroundTaskId;
    if (requested && owner !== foregroundTaskId) return state(owner);
    bounds = cleanBounds(input?.bounds ?? input);
    applyBounds();
    showOnly(focusedTabIdFor(foregroundTaskId));
    return state(foregroundTaskId);
  }

  function setVisible(input = {}) {
    const requested = typeof input === 'object' && input ? input.taskId : null;
    const owner = requested ? cleanTaskId(requested) : foregroundTaskId;
    if (requested && owner !== foregroundTaskId) return state(owner);
    const value = typeof input === 'boolean' ? input : input?.visible !== false;
    const focus = typeof input === 'object' && input ? input.focus !== false : true;
    visible = !hostSuppressed && Boolean(value);
    showOnly(focusedTabIdFor(foregroundTaskId));
    if (visible && focus && !hostSuppressed) focusActive();
    emit();
    return state(foregroundTaskId);
  }

  function closeTask(taskId) {
    const owner = cleanTaskId(taskId);
    const partition = partitionFor(owner);
    for (const [id, tab] of [...tabs]) {
      if (tab.taskId !== owner) continue;
      tabs.delete(id);
      try { tab.dispose(); } catch {}
    }
    focusedByTask.delete(owner);
    if (foregroundTaskId === owner) {
      foregroundTaskId = null;
      visible = false;
      showOnly(null);
    }
    try {
      electronSession.fromPartition(partition).clearStorageData().catch(() => {});
    } catch {}
    emit();
    return state(owner);
  }

  async function execute(input = {}) {
    const action = String(input.action || '');
    const requestedTabId = input.tabId ?? input.tab_id ?? input.tabID ?? input.tab;
    const requestedTaskId = input.taskId ?? input.task_id;
    if (action === 'tabs.list') return { status: 'ok', ...state(requestedTaskId || foregroundTaskId) };
    if (action === 'tabs.open') {
      const owner = requestedTaskId || foregroundTaskId;
      if (!owner) throw new Error('tabs.open requires a task ID.');
      const tab = createTab({ taskId: owner, url: input.url, activate: input.activate !== false });
      if (tab.taskId === foregroundTaskId && !hostSuppressed && input.activate !== false) emit({ agentActivated: true });
      await tab.ready;
      await tab.waitForLoad();
      const snapshot = await tab.snapshot();
      return { status: 'ok', ...state(owner), snapshot };
    }
    if (action === 'tabs.close') {
      if (!requestedTabId) throw new Error('tabs.close requires a tab ID.');
      return { status: 'ok', ...closeTab(requestedTabId) };
    }
    if (action === 'tabs.focus') {
      if (!requestedTabId) throw new Error('tabs.focus requires a tab ID.');
      return { status: 'ok', ...activateTab(requestedTabId) };
    }
    if (!requestedTabId) throw new Error(`${action || 'This browser action'} requires a tab ID.`);
    const tab = tabs.get(requestedTabId);
    if (!tab) throw new Error('That browser tab is not open. Use tabs.list to get a current tab ID.');
    if (requestedTaskId && tab.taskId !== requestedTaskId) throw new Error('That browser tab belongs to another task.');
    // Agent tools own their task's tab focus, but only the foreground task may
    // change the native view's focus or visibility.
    focusedByTask.set(tab.taskId, tab.id);
    if (tab.taskId === foregroundTaskId && !hostSuppressed) {
      visible = true;
      applyBounds();
      showOnly(tab.id);
      emit({ agentActivated: action === 'tabs.open' || action === 'navigate' || action === 'tabs.focus' });
    }
    if (action === 'navigate') {
      const target = normalizeBrowserUrl(input.url);
      if (tab.state().url === target) {
        const snapshot = await tab.snapshot();
        return {
          status: 'ok', action, unchanged: true,
          message: 'Already at this URL. Do not navigate again; use snapshot.fields and fill_form to fill the form.',
          ...state(tab.taskId), snapshot,
        };
      }
      const value = await tab.navigate(target);
      await tab.waitForLoad();
      const snapshot = await tab.snapshot();
      return { status: 'ok', action, tab: value, ...state(tab.taskId), snapshot };
    }
    if (action === 'back') {
      tab.back();
      await tab.waitForLoad();
      return { status: 'ok', action, ...state(tab.taskId) };
    }
    if (action === 'forward') {
      tab.forward();
      await tab.waitForLoad();
      return { status: 'ok', action, ...state(tab.taskId) };
    }
    if (action === 'reload') {
      tab.reload();
      await tab.waitForLoad();
      return { status: 'ok', action, ...state(tab.taskId) };
    }
    if (action === 'stop') return { status: 'ok', action, tab: tab.stop(), ...state(tab.taskId) };
    if (action === 'batch') {
      const steps = Array.isArray(input.actions) ? input.actions.slice(0, 12) : [];
      if (!steps.length) throw new Error('batch requires an actions array.');
      const results = [];
      let status = 'ok';
      for (let index = 0; index < steps.length; index++) {
        const step = steps[index];
        if (!step || typeof step !== 'object' || !BATCH_ACTIONS.has(String(step.action || ''))) {
          results.push({ index, action: String(step?.action || ''), status: 'failed', error: 'Unsupported batch action.' });
          status = 'failed';
          break;
        }
        try {
          const result = await tab.execute(String(step.action), { ...step, tabId: requestedTabId });
          results.push({ index, action: String(step.action), status: result.status || 'ok' });
          if (result.status && !['ok', 'dispatched'].includes(result.status)) {
            status = 'partial';
            break;
          }
        } catch (error) {
          results.push({ index, action: String(step.action), status: 'failed', error: String(error?.message || error).slice(0, 500) });
          status = 'failed';
          break;
        }
      }
      const snapshot = await tab.snapshot().catch(() => null);
      return { status, action, results, ...state(tab.taskId), ...(snapshot ? { snapshot } : {}) };
    }
    const result = await tab.execute(action, input);
    return { ...result, tab: tab.state(), taskId: tab.taskId, tabs: state(tab.taskId).tabs, focusedTabId: state(tab.taskId).focusedTabId };
  }

  function hibernateIdleTabs(maxIdleMs = IDLE_HIBERNATE_MS) {
    if (destroyed) return 0;
    const now = Date.now();
    const activeTabId = focusedTabIdFor(foregroundTaskId);
    let count = 0;
    for (const tab of tabs.values()) {
      if (tab.visible || tab.hibernated || tab.id === activeTabId) continue;
      if (tab.state().url === 'about:blank') continue;
      if (now - tab.lastActiveAt >= maxIdleMs) {
        if (tab.hibernate()) count++;
      }
    }
    return count;
  }

  const hibernateTimer = setInterval(() => hibernateIdleTabs(), HIBERNATE_CHECK_MS);
  hibernateTimer.unref?.();

  function closeAll() {
    for (const tab of [...tabs.values()]) {
      try { tab.dispose(); } catch {}
    }
    tabs.clear();
    focusedByTask.clear();
    foregroundTaskId = null;
    visible = false;
    emit();
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearInterval(hibernateTimer);
    for (const tab of [...tabs.values()]) {
      try { tab.dispose(); } catch {}
    }
    tabs.clear();
    focusedByTask.clear();
    foregroundTaskId = null;
    visible = false;
  }

  return {
    open,
    createTab,
    closeTab,
    activateTab,
    navigate,
    back,
    forward,
    reload,
    stop,
    find,
    stopFind,
    setZoom,
    pickElement,
    cancelPickElement,
    setBounds,
    setBoundsFast,
    setVisible,
    setHostSuppressed,
    setForeground,
    hibernateIdleTabs,
    execute,
    closeTask,
    closeAll,
    destroy,
    getState: state,
  };
}

module.exports = { createBrowserManager };
