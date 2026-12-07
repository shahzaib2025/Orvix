const { Menu, WebContentsView, clipboard } = require('electron');
const { normalizeBrowserUrl } = require('./browser-policy.cjs');
const { createBrowserPageController } = require('./browser-page-controller.cjs');

const MAX_TITLE = 512;
const MAX_ERROR = 500;
const MAX_FAVICON = 2048;

function createBrowserTab({ window, id, taskId, partition, url, onState, onOpenTab }) {
  let disposed = false;
  let hibernated = false;
  let lastActiveAt = Date.now();
  let view = null;
  let contents = null;
  let page = null;
  let bounds = null;
  let visible = false;
  let pickerActive = false;
  let navigationSeq = 0;
  let failedNavigationSeq = 0;
  let error = '';
  let publishTimer = null;
  let state = {
    id,
    taskId,
    url: 'about:blank',
    title: '',
    favicon: '',
    zoomFactor: 1,
    hibernated: false,
    loading: false,
    canGoBack: false,
    canGoForward: false,
    error: '',
  };

  const touch = () => {
    lastActiveAt = Date.now();
  };

  const snapshot = () => ({
    ...state,
    hibernated,
    title: String(state.title || '').slice(0, MAX_TITLE),
    error: String(error || '').slice(0, MAX_ERROR),
  });

  const publish = () => {
    if (disposed || publishTimer) return;
    // Loading and title events arrive in bursts. Coalesce them so React does
    // not repaint the dashboard for every intermediate browser state.
    publishTimer = setTimeout(() => {
      publishTimer = null;
      if (disposed) return;
      try { onState?.(snapshot()); } catch {}
    }, 24);
  };

  const refresh = () => {
    if (disposed || !contents || contents.isDestroyed()) return;
    const history = contents.navigationHistory;
    state = {
      ...state,
      url: contents.getURL() || state.url || 'about:blank',
      title: contents.getTitle() || state.title,
      loading: contents.isLoading(),
      canGoBack: Boolean(history?.canGoBack?.()),
      canGoForward: Boolean(history?.canGoForward?.()),
      error,
    };
    publish();
  };

  const fail = message => {
    error = String(message || 'The page could not be loaded.').slice(0, MAX_ERROR);
    refresh();
  };

  function attachView() {
    if (disposed || view) return;
    const nextView = new WebContentsView({
      webPreferences: {
        partition,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        webviewTag: false,
        devTools: true,
        backgroundThrottling: true,
        // Normal browser behavior: after a navigation the page owns wheel and
        // keyboard input, so scrolling does not continue in the host panel.
        focusOnNavigation: true,
        spellcheck: false,
      },
    });
    const nextContents = nextView.webContents;
    // Sites sometimes branch on Electron in the UA string and serve a different
    // theme or interaction model. Present the same Chromium identity a normal
    // browser uses; the engine and security settings are unchanged.
    try {
      const userAgent = nextContents.getUserAgent().replace(/\s(?:Electron|Orvix)\/[\d.]+/gi, '');
      if (userAgent) nextContents.setUserAgent(userAgent);
    } catch {}
    const nextPage = createBrowserPageController({ webContents: nextContents, tabId: id });
    view = nextView;
    contents = nextContents;
    page = nextPage;
    hibernated = false;

    // Match the browser canvas, not Orvix's dark chrome. A transparent or
    // unstyled page would otherwise show the host's dark color through
    // semi-transparent surfaces and make the site look different from a
    // normal browser.
    try { nextView.setBackgroundColor('#ffffff'); } catch {}
    try { nextView.setVisible(visible); } catch {}
    try { window.contentView.addChildView(nextView); } catch {}
    if (bounds) {
      try { nextView.setBounds({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }); } catch {}
      if (typeof nextView.setBorderRadius === 'function') {
        try { nextView.setBorderRadius(bounds.borderRadius || 0); } catch {}
      }
    }
    if (state.zoomFactor && state.zoomFactor !== 1) {
      try { nextContents.setZoomFactor(state.zoomFactor); } catch {}
    }

    nextContents.on('did-start-loading', () => {
      if (disposed || contents !== nextContents) return;
      if (failedNavigationSeq === navigationSeq) return;
      error = '';
      state = { ...state, loading: true, error: '' };
      publish();
    });
    nextContents.on('did-stop-loading', () => {
      if (contents === nextContents) refresh();
    });
    nextContents.on('did-navigate', (_event, targetUrl) => {
      if (disposed || contents !== nextContents) return;
      pickerActive = false;
      nextPage.invalidate();
      if (failedNavigationSeq !== navigationSeq) {
        error = '';
      }
      state = { ...state, url: targetUrl || state.url, favicon: '', error };
      refresh();
    });
    nextContents.on('did-navigate-in-page', (_event, targetUrl, isMainFrame) => {
      if (!isMainFrame || disposed || contents !== nextContents) return;
      nextPage.invalidate();
      error = '';
      state = { ...state, url: targetUrl || state.url, error: '' };
      refresh();
    });
    nextContents.on('page-title-updated', (_event, title) => {
      if (disposed || contents !== nextContents) return;
      state = { ...state, title: String(title || '').slice(0, MAX_TITLE) };
      refresh();
    });
    nextContents.on('page-favicon-updated', (_event, favicons) => {
      if (disposed || contents !== nextContents || !Array.isArray(favicons)) return;
      const picked = favicons.find(item => typeof item === 'string' && /^(?:https?:|data:image\/)/i.test(item) && item.length <= MAX_FAVICON) || '';
      if (picked !== state.favicon) {
        state = { ...state, favicon: picked };
        publish();
      }
    });
    nextContents.on('context-menu', (_event, params) => {
      if (disposed || contents !== nextContents) return;
      const template = [
        { label: 'Back', enabled: Boolean(nextContents.navigationHistory?.canGoBack?.()), click: () => back() },
        { label: 'Forward', enabled: Boolean(nextContents.navigationHistory?.canGoForward?.()), click: () => forward() },
        { label: 'Reload', click: () => reload() },
        { type: 'separator' },
      ];
      if (params.linkURL) {
        template.push(
          {
            label: 'Open link in new tab',
            click: () => {
              try {
                const allowed = normalizeBrowserUrl(params.linkURL);
                if (allowed !== 'about:blank') onOpenTab?.(allowed);
              } catch {}
            },
          },
          {
            label: 'Copy link address',
            click: () => clipboard.writeText(params.linkURL),
          },
          { type: 'separator' },
        );
      }
      if (params.isEditable) {
        template.push(
          { role: 'cut', enabled: params.editFlags.canCut },
          { role: 'copy', enabled: params.editFlags.canCopy },
          { role: 'paste', enabled: params.editFlags.canPaste },
          { role: 'selectAll', enabled: params.editFlags.canSelectAll },
          { type: 'separator' },
        );
      } else if (params.selectionText) {
        template.push(
          { role: 'copy' },
          { type: 'separator' },
        );
      }
      template.push({
        label: 'Inspect Element',
        click: () => {
          try { nextContents.inspectElement(params.x, params.y); } catch {}
        },
      });
      try { Menu.buildFromTemplate(template).popup({ window }); } catch {}
    });
    nextContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (disposed || contents !== nextContents || !isMainFrame || errorCode === -3) return;
      fail(`${errorDescription || 'Page load failed'}${validatedURL ? ` (${validatedURL})` : ''}`);
    });
    nextContents.on('render-process-gone', () => {
      if (!disposed && contents === nextContents) fail('The page process stopped. Reopen the tab to try again.');
    });
    nextContents.on('destroyed', () => {
      if (contents === nextContents && !hibernated) disposed = true;
    });

    nextContents.setWindowOpenHandler(({ url: targetUrl }) => {
      try {
        const allowed = normalizeBrowserUrl(targetUrl);
        if (allowed !== 'about:blank') onOpenTab?.(allowed);
      } catch {}
      return { action: 'deny' };
    });

    const guardNavigation = event => {
      try {
        normalizeBrowserUrl(event.url);
      } catch (navigationError) {
        event.preventDefault();
        fail(navigationError.message);
      }
    };
    nextContents.on('will-navigate', guardNavigation);
    nextContents.on('will-redirect', guardNavigation);
    nextContents.on('will-attach-webview', event => event.preventDefault());
  }

  attachView();

  function wake(skipLoad = false) {
    touch();
    if (disposed || !hibernated) return;
    attachView();
    state = { ...state, hibernated: false };
    if (!skipLoad && state.url && state.url !== 'about:blank' && contents) {
      state = { ...state, loading: true };
      publish();
      void contents.loadURL(state.url).then(() => refresh()).catch(loadError => {
        fail(loadError?.message || 'The page could not be loaded.');
      });
    } else {
      publish();
    }
  }

  function hibernate() {
    if (disposed || hibernated || visible || !view) return false;
    hibernated = true;
    const oldView = view;
    const oldContents = contents;
    const oldPage = page;
    view = null;
    contents = null;
    page = null;
    state = { ...state, loading: false, hibernated: true };
    try { oldPage?.dispose(); } catch {}
    try { window.contentView.removeChildView(oldView); } catch {}
    try { oldContents?.close({ waitForBeforeUnload: false }); } catch {}
    publish();
    return true;
  }

  async function navigate(value) {
    if (disposed) return snapshot();
    wake(true);
    const seq = ++navigationSeq;
    let target;
    try {
      target = normalizeBrowserUrl(value);
    } catch (navigationError) {
      failedNavigationSeq = seq;
      fail(navigationError?.message || 'Only HTTP and HTTPS pages are supported.');
      return snapshot();
    }
    failedNavigationSeq = 0;
    error = '';
    state = { ...state, url: target, error: '' };
    publish();
    try {
      await contents.loadURL(target);
    } catch (loadError) {
      fail(loadError?.message || 'The page could not be loaded.');
    }
    refresh();
    return snapshot();
  }

  function back() {
    if (disposed) return snapshot();
    wake();
    if (contents?.navigationHistory?.canGoBack()) contents.navigationHistory.goBack();
    return snapshot();
  }

  function forward() {
    if (disposed) return snapshot();
    wake();
    if (contents?.navigationHistory?.canGoForward()) contents.navigationHistory.goForward();
    return snapshot();
  }

  function reload() {
    if (disposed) return snapshot();
    wake();
    if (contents && !hibernated) contents.reload();
    return snapshot();
  }

  function stop() {
    touch();
    if (!disposed && contents) contents.stop();
    return snapshot();
  }

  function find(text, options = {}) {
    touch();
    if (disposed || !contents) return snapshot();
    const query = String(text ?? '');
    if (!query) {
      try { contents.stopFindInPage('clearSelection'); } catch {}
      return snapshot();
    }
    try {
      contents.findInPage(query, {
        forward: options.forward !== false,
        findNext: Boolean(options.findNext),
        matchCase: Boolean(options.matchCase),
      });
    } catch {}
    return snapshot();
  }

  function stopFind() {
    touch();
    if (!disposed && contents) {
      try { contents.stopFindInPage('clearSelection'); } catch {}
    }
    return snapshot();
  }

  function setZoom(factor) {
    wake();
    if (disposed) return snapshot();
    const numeric = Number(factor);
    const clamped = Number.isFinite(numeric) ? Math.round(Math.max(0.5, Math.min(2.0, numeric)) * 100) / 100 : 1;
    try { contents?.setZoomFactor(clamped); } catch {}
    state = { ...state, zoomFactor: clamped };
    publish();
    return snapshot();
  }

  async function cancelPickElement() {
    pickerActive = false;
    if (disposed || !contents || contents.isDestroyed()) return { cancelled: true };
    try {
      await contents.executeJavaScript('try { window.__orvixPickerCleanup?.(true); } catch {}', true);
    } catch {}
    return { cancelled: true };
  }

  async function pickElement() {
    wake();
    if (disposed || !contents || contents.isDestroyed()) throw new Error('Browser tab is not active.');
    await cancelPickElement();
    pickerActive = true;
    try { contents.focus(); } catch {}
    const script = `(() => {
      try { window.__orvixPickerCleanup?.(true); } catch {}
      return new Promise(resolve => {
        let settled = false;
        let lockedEl = null;
        let lastEl = null;
        let mode = 'hover'; // 'hover' | 'editing'

        const host = document.createElement('div');
        host.id = '__orvix-element-picker-host';
        host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;margin:0;padding:0;';
        const shadow = host.attachShadow({ mode: 'closed' });
        const style = document.createElement('style');
        style.textContent = [
          '*, *::before, *::after { box-sizing: border-box; font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }',
          '.box { position: fixed; pointer-events: none; border: 2px solid #38bdf8; background: rgba(56, 189, 248, 0.11); border-radius: 7px; box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.4), 0 6px 22px rgba(56, 189, 248, 0.2); transition: left 45ms ease-out, top 45ms ease-out, width 45ms ease-out, height 45ms ease-out, border-color 140ms ease, background 140ms ease; display: none; }',
          '.box.is-locked { border-color: #7dd3fc; background: rgba(56, 189, 248, 0.14); box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.25), 0 8px 28px rgba(14, 165, 233, 0.28); }',
          '.badge { position: fixed; pointer-events: none; background: rgba(12, 13, 18, 0.94); color: #e0f2fe; border: 1px solid rgba(56, 189, 248, 0.45); border-radius: 999px; padding: 3px 9px; font-size: 11px; font-weight: 600; line-height: 1.3; white-space: nowrap; max-width: 340px; overflow: hidden; text-overflow: ellipsis; box-shadow: 0 6px 18px rgba(0, 0, 0, 0.38); display: none; backdrop-filter: blur(8px); }',
          '.popup { position: fixed; pointer-events: auto; width: 348px; max-width: calc(100vw - 24px); background: rgba(16, 17, 23, 0.96); backdrop-filter: blur(20px) saturate(150%); border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 16px; box-shadow: 0 22px 54px rgba(0, 0, 0, 0.62), 0 0 0 1px rgba(56, 189, 248, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.08); color: #f4f4f5; padding: 11px 12px 12px; display: none; flex-direction: column; gap: 9px; cursor: default; animation: popIn 140ms cubic-bezier(0.16, 1, 0.3, 1); }',
          '@keyframes popIn { from { opacity: 0; transform: translateY(4px) scale(0.985); } to { opacity: 1; transform: translateY(0) scale(1); } }',
          '.popup.is-shake { animation: popShake 220ms ease-in-out; }',
          '@keyframes popShake { 0%,100%{transform:translateX(0)} 25%{transform:translateX(-4px)} 75%{transform:translateX(4px)} }',
          '.pop-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; cursor: grab; user-select: none; }',
          '.pop-head:active { cursor: grabbing; }',
          '.pop-title { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1; }',
          '.pop-tag { padding: 2px 8px; border-radius: 999px; background: rgba(56, 189, 248, 0.14); border: 1px solid rgba(56, 189, 248, 0.36); color: #7dd3fc; font-size: 11px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; max-width: 195px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
          '.pop-dims { color: #71717a; font-size: 10.5px; font-variant-numeric: tabular-nums; flex: none; }',
          '.pop-head-btns { display: flex; align-items: center; gap: 4px; flex: none; }',
          '.icon-btn { width: 24px; height: 24px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid transparent; border-radius: 8px; background: rgba(255,255,255,0.04); color: #a1a1aa; cursor: pointer; padding: 0; transition: background 120ms ease, color 120ms ease, border-color 120ms ease; }',
          '.icon-btn:hover { background: rgba(255,255,255,0.1); color: #f4f4f5; border-color: rgba(255,255,255,0.1); }',
          '.chips { display: flex; flex-wrap: wrap; gap: 5px; }',
          '.chip { border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.04); color: #d4d4d8; border-radius: 999px; padding: 4px 9px; font-size: 11px; line-height: 1.25; cursor: pointer; text-align: left; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; transition: all 140ms ease; }',
          '.chip:hover { background: rgba(56,189,248,0.14); border-color: rgba(56,189,248,0.42); color: #f0f9ff; }',
          '.chip.is-active { background: rgba(56,189,248,0.22); border-color: rgba(56,189,248,0.6); color: #e0f2fe; }',
          '.pop-input { width: 100%; min-height: 58px; max-height: 132px; resize: none; padding: 9px 10px; border-radius: 11px; border: 1px solid rgba(255,255,255,0.11); background: rgba(9, 9, 11, 0.9); color: #f4f4f5; font-size: 12.5px; line-height: 1.45; outline: none; transition: border-color 140ms ease, box-shadow 140ms ease; }',
          '.pop-input::placeholder { color: #71717a; }',
          '.pop-input:focus { border-color: rgba(56, 189, 248, 0.65); box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.18); }',
          '.pop-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; }',
          '.pop-hint { color: #71717a; font-size: 10.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
          '.pop-actions { display: flex; align-items: center; gap: 6px; flex: none; }',
          '.btn-stage { height: 28px; padding: 0 10px; border-radius: 9px; border: 1px solid rgba(255,255,255,0.12); background: rgba(255,255,255,0.06); color: #e4e4e7; font-size: 11.5px; font-weight: 500; cursor: pointer; display: inline-flex; align-items: center; gap: 5px; transition: all 140ms ease; }',
          '.btn-stage:hover { background: rgba(255,255,255,0.12); border-color: rgba(255,255,255,0.22); }',
          '.btn-send { height: 28px; padding: 0 12px; border-radius: 9px; border: 1px solid rgba(56, 189, 248, 0.55); background: linear-gradient(180deg, #0ea5e9, #0284c7); color: #ffffff; font-size: 11.5px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 5px; box-shadow: 0 2px 10px rgba(14, 165, 233, 0.3); transition: all 140ms ease; }',
          '.btn-send:hover { filter: brightness(1.08); transform: translateY(-0.5px); }',
        ].join('\\n');

        const box = document.createElement('div');
        box.className = 'box';
        const badge = document.createElement('div');
        badge.className = 'badge';
        const popup = document.createElement('div');
        popup.className = 'popup';
        popup.setAttribute('role', 'dialog');
        popup.setAttribute('aria-label', 'Edit selected area with Orvix');

        const popHead = document.createElement('div');
        popHead.className = 'pop-head';
        const popTitle = document.createElement('div');
        popTitle.className = 'pop-title';
        const popTag = document.createElement('span');
        popTag.className = 'pop-tag';
        const popDims = document.createElement('span');
        popDims.className = 'pop-dims';
        popTitle.append(popTag, popDims);

        const popBtns = document.createElement('div');
        popBtns.className = 'pop-head-btns';
        const repickBtn = document.createElement('button');
        repickBtn.type = 'button';
        repickBtn.className = 'icon-btn';
        repickBtn.title = 'Pick a different area';
        repickBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="22" y1="12" x2="18" y2="12"/><line x1="6" y1="12" x2="2" y2="12"/><line x1="12" y1="6" x2="12" y2="2"/><line x1="12" y1="22" x2="12" y2="18"/></svg>';
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'icon-btn';
        closeBtn.title = 'Close (Esc)';
        closeBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
        popBtns.append(repickBtn, closeBtn);
        popHead.append(popTitle, popBtns);

        const chipsWrap = document.createElement('div');
        chipsWrap.className = 'chips';

        const textarea = document.createElement('textarea');
        textarea.className = 'pop-input';
        textarea.placeholder = 'Tell Orvix what to change here, or click a suggestion…';

        const popFoot = document.createElement('div');
        popFoot.className = 'pop-foot';
        const popHint = document.createElement('span');
        popHint.className = 'pop-hint';
        popHint.textContent = 'Enter to send · Esc to cancel';
        const popActions = document.createElement('div');
        popActions.className = 'pop-actions';
        const stageBtn = document.createElement('button');
        stageBtn.type = 'button';
        stageBtn.className = 'btn-stage';
        stageBtn.title = 'Place this area in the chat input box';
        stageBtn.textContent = 'Add to box';
        const sendBtn = document.createElement('button');
        sendBtn.type = 'button';
        sendBtn.className = 'btn-send';
        sendBtn.textContent = 'Send';
        popActions.append(stageBtn, sendBtn);
        popFoot.append(popHint, popActions);

        popup.append(popHead, chipsWrap, textarea, popFoot);
        shadow.append(style, box, badge, popup);
        (document.documentElement || document.body).appendChild(host);

        const cursorStyle = document.createElement('style');
        cursorStyle.id = '__orvix-picker-cursor';
        cursorStyle.textContent = 'html, body, * { cursor: crosshair !important; }';
        (document.head || document.documentElement).appendChild(cursorStyle);

        const setCrosshair = enabled => {
          cursorStyle.disabled = !enabled;
        };

        const uniqueSelector = el => {
          if (!el || el.nodeType !== 1) return '';
          if (el.id) {
            const byId = '#' + CSS.escape(el.id);
            try { if (document.querySelectorAll(byId).length === 1) return byId; } catch {}
          }
          const parts = [];
          let cur = el;
          while (cur && cur.nodeType === 1 && cur !== document.documentElement) {
            let part = cur.tagName.toLowerCase();
            if (cur.id) {
              part += '#' + CSS.escape(cur.id);
              parts.unshift(part);
              const candidate = parts.join(' > ');
              try { if (document.querySelectorAll(candidate).length === 1) return candidate; } catch {}
              break;
            }
            const classes = typeof cur.className === 'string'
              ? cur.className.trim().split(/\\s+/).filter(c => c && !/^__orvix/.test(c) && c.length <= 36).slice(0, 2)
              : [];
            if (classes.length) {
              part += classes.map(c => '.' + CSS.escape(c)).join('');
            }
            const parent = cur.parentElement;
            if (parent) {
              const sameTag = Array.from(parent.children).filter(child => child.tagName === cur.tagName);
              if (sameTag.length > 1) {
                part += ':nth-of-type(' + (sameTag.indexOf(cur) + 1) + ')';
              }
            }
            parts.unshift(part);
            const candidate = parts.join(' > ');
            try { if (document.querySelectorAll(candidate).length === 1) return candidate; } catch {}
            cur = parent;
          }
          return parts.join(' > ') || el.tagName.toLowerCase();
        };

        const elementLabel = el => {
          if (!el) return '';
          let label = el.tagName.toLowerCase();
          if (el.id) label += '#' + el.id;
          const classes = typeof el.className === 'string'
            ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2)
            : [];
          if (classes.length) label += '.' + classes.join('.');
          return label;
        };

        const suggestionsFor = el => {
          const tag = (el.tagName || '').toLowerCase();
          const role = (el.getAttribute('role') || '').toLowerCase();
          if (tag === 'img' || el.hasAttribute('src')) {
            return [
              'Replace with a sharper product photo',
              'Fix image framing & rounded corners',
              'Add a subtle overlay badge here',
            ];
          }
          if (tag === 'button' || tag === 'a' || role === 'button') {
            return [
              'Upgrade button styling & hover state',
              'Improve label & CTA contrast',
              'Adjust padding and alignment',
            ];
          }
          if (['h1', 'h2', 'h3', 'h4', 'p', 'span', 'strong', 'label'].includes(tag)) {
            return [
              'Rewrite text to be clearer',
              'Improve font size & contrast',
              'Adjust spacing around this copy',
            ];
          }
          if (['form', 'input', 'textarea', 'select'].includes(tag)) {
            return [
              'Clean up form spacing & borders',
              'Improve input focus & labels',
              'Polish submit layout here',
            ];
          }
          if (['nav', 'header', 'footer'].includes(tag)) {
            return [
              'Refine layout & mobile spacing',
              'Add subtle glass backdrop & border',
              'Polish link spacing & hierarchy',
            ];
          }
          return [
            'Redesign layout & visual hierarchy',
            'Fix grid alignment & spacing',
            'Upgrade cards & product visuals here',
          ];
        };

        const serializeElement = el => {
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          const attrs = {};
          for (const attr of ['href', 'src', 'alt', 'role', 'type', 'name', 'placeholder', 'aria-label', 'data-testid']) {
            const val = el.getAttribute(attr);
            if (val) attrs[attr] = val.slice(0, 200);
          }
          const rawHtml = (el.outerHTML || '').replace(/\\s+/g, ' ').trim();
          const html = rawHtml.length <= 700 ? rawHtml : rawHtml.slice(0, 500) + ' … ' + rawHtml.slice(-160);
          return {
            selector: uniqueSelector(el),
            tagName: el.tagName.toLowerCase(),
            id: el.id || '',
            className: typeof el.className === 'string' ? el.className.trim().slice(0, 200) : '',
            label: elementLabel(el),
            text: (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 280),
            html,
            attributes: attrs,
            styles: {
              display: cs.display,
              color: cs.color,
              backgroundColor: cs.backgroundColor,
              fontSize: cs.fontSize,
              fontFamily: cs.fontFamily.slice(0, 80),
              padding: cs.padding,
              borderRadius: cs.borderRadius,
            },
            rect: {
              x: Math.round(r.left),
              y: Math.round(r.top),
              width: Math.round(r.width),
              height: Math.round(r.height),
            },
            viewport: {
              width: window.innerWidth,
              height: window.innerHeight,
              scrollX: Math.round(window.scrollX),
              scrollY: Math.round(window.scrollY),
            },
            url: location.href,
            title: document.title || '',
          };
        };

        const syncBoxToEl = el => {
          if (!el || !el.isConnected) return;
          const r = el.getBoundingClientRect();
          box.style.display = 'block';
          box.style.left = r.left + 'px';
          box.style.top = r.top + 'px';
          box.style.width = Math.max(2, r.width) + 'px';
          box.style.height = Math.max(2, r.height) + 'px';
          if (mode === 'hover') {
            badge.style.display = 'block';
            badge.textContent = elementLabel(el) + ' · ' + Math.round(r.width) + '×' + Math.round(r.height);
            const badgeTop = r.top >= 28 ? r.top - 24 : Math.min(window.innerHeight - 24, r.top + 4);
            const badgeLeft = Math.max(4, Math.min(window.innerWidth - 220, r.left));
            badge.style.top = badgeTop + 'px';
            badge.style.left = badgeLeft + 'px';
          } else {
            badge.style.display = 'none';
          }
        };

        const highlight = el => {
          if (!el || el === document.documentElement) {
            box.style.display = 'none';
            badge.style.display = 'none';
            lastEl = null;
            return;
          }
          lastEl = el;
          syncBoxToEl(el);
        };

        const positionPopupNear = (clickX, clickY, el) => {
          popup.style.display = 'flex';
          const popRect = popup.getBoundingClientRect();
          const pw = popRect.width || 348;
          const ph = popRect.height || 230;
          const vw = window.innerWidth;
          const vh = window.innerHeight;
          const elRect = el.getBoundingClientRect();
          let left = Math.max(12, Math.min(vw - pw - 12, clickX - pw * 0.35));
          let top = clickY + 16;
          if (top + ph > vh - 12) {
            const above = Math.min(clickY, elRect.top) - ph - 12;
            top = above >= 12 ? above : Math.max(12, vh - ph - 12);
          }
          popup.style.left = Math.round(left) + 'px';
          popup.style.top = Math.round(top) + 'px';
        };

        const openPopupFor = (el, clickX, clickY) => {
          lockedEl = el;
          mode = 'editing';
          setCrosshair(false);
          box.classList.add('is-locked');
          syncBoxToEl(el);
          const r = el.getBoundingClientRect();
          popTag.textContent = '<' + elementLabel(el) + '>';
          popDims.textContent = Math.round(r.width) + '×' + Math.round(r.height);
          chipsWrap.innerHTML = '';
          const suggestions = suggestionsFor(el);
          for (const text of suggestions) {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'chip';
            chip.textContent = text;
            chip.addEventListener('click', ev => {
              ev.stopPropagation();
              textarea.value = text;
              for (const child of chipsWrap.children) child.classList.remove('is-active');
              chip.classList.add('is-active');
              textarea.focus();
              textarea.setSelectionRange(textarea.value.length, textarea.value.length);
            });
            chipsWrap.appendChild(chip);
          }
          textarea.value = '';
          positionPopupNear(clickX, clickY, el);
          requestAnimationFrame(() => textarea.focus());
        };

        const enterHoverMode = () => {
          lockedEl = null;
          mode = 'hover';
          box.classList.remove('is-locked');
          popup.style.display = 'none';
          setCrosshair(true);
        };

        const cleanup = (cancelled = false) => {
          if (settled) return;
          settled = true;
          document.removeEventListener('mousemove', onMove, true);
          document.removeEventListener('pointerdown', onBlock, true);
          document.removeEventListener('mousedown', onBlock, true);
          document.removeEventListener('click', onClick, true);
          document.removeEventListener('keydown', onKey, true);
          window.removeEventListener('scroll', onViewportChange, true);
          window.removeEventListener('resize', onViewportChange, true);
          try { host.remove(); } catch {}
          try { cursorStyle.remove(); } catch {}
          if (window.__orvixPickerCleanup === cleanup) delete window.__orvixPickerCleanup;
          if (cancelled) resolve({ cancelled: true });
        };
        window.__orvixPickerCleanup = cleanup;

        const submitChoice = action => {
          const targetEl = lockedEl || lastEl;
          if (!targetEl) return cleanup(true);
          const payload = serializeElement(targetEl);
          const instruction = textarea.value.trim() || (action === 'send' ? suggestionsFor(targetEl)[0] : '');
          cleanup(false);
          // Wait one animation frame after removing overlay so capturePage captures clean UI.
          requestAnimationFrame(() => setTimeout(() => {
            resolve({ picked: true, action, instruction, element: payload });
          }, 24));
        };

        // Dragging support on popup header
        let dragState = null;
        popHead.addEventListener('mousedown', ev => {
          if (ev.target.closest('button')) return;
          ev.preventDefault();
          const pr = popup.getBoundingClientRect();
          dragState = { dx: ev.clientX - pr.left, dy: ev.clientY - pr.top, pw: pr.width, ph: pr.height };
          const onDragMove = me => {
            if (!dragState) return;
            const nx = Math.max(8, Math.min(window.innerWidth - dragState.pw - 8, me.clientX - dragState.dx));
            const ny = Math.max(8, Math.min(window.innerHeight - dragState.ph - 8, me.clientY - dragState.dy));
            popup.style.left = Math.round(nx) + 'px';
            popup.style.top = Math.round(ny) + 'px';
          };
          const onDragUp = () => {
            dragState = null;
            window.removeEventListener('mousemove', onDragMove, true);
            window.removeEventListener('mouseup', onDragUp, true);
          };
          window.addEventListener('mousemove', onDragMove, true);
          window.addEventListener('mouseup', onDragUp, true);
        });

        repickBtn.addEventListener('click', ev => {
          ev.stopPropagation();
          enterHoverMode();
        });
        closeBtn.addEventListener('click', ev => {
          ev.stopPropagation();
          cleanup(true);
        });
        stageBtn.addEventListener('click', ev => {
          ev.stopPropagation();
          submitChoice('attach');
        });
        sendBtn.addEventListener('click', ev => {
          ev.stopPropagation();
          submitChoice('send');
        });
        textarea.addEventListener('keydown', ev => {
          if (ev.key === 'Escape') {
            ev.preventDefault();
            ev.stopPropagation();
            cleanup(true);
            return;
          }
          if (ev.key === 'Enter' && !ev.shiftKey) {
            ev.preventDefault();
            ev.stopPropagation();
            submitChoice('send');
          }
        });
        textarea.addEventListener('input', () => {
          textarea.style.height = 'auto';
          textarea.style.height = Math.min(132, Math.max(58, textarea.scrollHeight)) + 'px';
        });

        const isInsideHost = e => {
          if (e.target === host) return true;
          if (typeof e.composedPath === 'function') {
            const path = e.composedPath();
            if (path.includes(popup) || path.includes(host)) return true;
          }
          return false;
        };

        const targetAt = (x, y) => {
          const stack = document.elementsFromPoint(x, y);
          return stack.find(el => el && el !== host && !host.contains(el) && el.id !== '__orvix-element-picker-host') || null;
        };

        const onMove = e => {
          if (mode !== 'hover') return;
          highlight(targetAt(e.clientX, e.clientY));
        };

        const onBlock = e => {
          if (isInsideHost(e)) return;
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
        };

        const onClick = e => {
          if (isInsideHost(e)) return;
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          if (mode === 'editing') {
            // If user hasn't typed anything yet, clicking elsewhere moves selection seamlessly.
            if (!textarea.value.trim()) {
              const nextEl = targetAt(e.clientX, e.clientY);
              if (nextEl && nextEl !== document.documentElement) openPopupFor(nextEl, e.clientX, e.clientY);
            } else {
              popup.classList.remove('is-shake');
              void popup.offsetWidth;
              popup.classList.add('is-shake');
              textarea.focus();
            }
            return;
          }
          const el = targetAt(e.clientX, e.clientY) || lastEl;
          if (!el) return cleanup(true);
          openPopupFor(el, e.clientX, e.clientY);
        };

        const onKey = e => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            cleanup(true);
          }
        };

        const onViewportChange = () => {
          if (mode === 'editing' && lockedEl) syncBoxToEl(lockedEl);
        };

        document.addEventListener('mousemove', onMove, true);
        document.addEventListener('pointerdown', onBlock, true);
        document.addEventListener('mousedown', onBlock, true);
        document.addEventListener('click', onClick, true);
        document.addEventListener('keydown', onKey, true);
        window.addEventListener('scroll', onViewportChange, true);
        window.addEventListener('resize', onViewportChange, true);
      });
    })()`;

    try {
      const result = await contents.executeJavaScript(script, true);
      pickerActive = false;
      if (!result?.picked || !result.element) return { cancelled: true };
      const el = result.element;
      if (!disposed && contents && !contents.isDestroyed() && el.rect.width >= 4 && el.rect.height >= 4 && el.viewport?.width > 0 && el.viewport?.height > 0) {
        try {
          const pad = 8;
          const rx = Math.max(0, el.rect.x - pad);
          const ry = Math.max(0, el.rect.y - pad);
          const rw = Math.max(1, Math.min(el.viewport.width - rx, el.rect.width + pad * 2));
          const rh = Math.max(1, Math.min(el.viewport.height - ry, el.rect.height + pad * 2));
          const shot = await contents.capturePage({ x: Math.round(rx), y: Math.round(ry), width: Math.round(rw), height: Math.round(rh) });
          if (shot && !shot.isEmpty()) {
            const size = shot.getSize();
            const scaled = size.width > 560 ? shot.resize({ width: 560 }) : shot;
            el.previewDataUrl = scaled.toDataURL();
            el.imageBase64 = scaled.toJPEG(85).toString('base64');
            el.imageMime = 'image/jpeg';
          }
        } catch {}
      }
      return {
        picked: true,
        action: result.action === 'attach' ? 'attach' : 'send',
        instruction: typeof result.instruction === 'string' ? result.instruction : '',
        element: el,
      };
    } catch (err) {
      pickerActive = false;
      throw err;
    }
  }

  function waitForLoad(timeoutMs = 15_000) {
    if (disposed || !contents || !contents.isLoading()) return Promise.resolve(snapshot());
    return new Promise(resolve => {
      let timer;
      const targetContents = contents;
      const finish = () => {
        clearTimeout(timer);
        targetContents.off('did-stop-loading', finish);
        targetContents.off('did-fail-load', finish);
        resolve(snapshot());
      };
      timer = setTimeout(finish, timeoutMs);
      targetContents.once('did-stop-loading', finish);
      targetContents.once('did-fail-load', finish);
    });
  }

  function setBounds(next) {
    if (disposed || !next) return;
    const rawRadius = Number(next.borderRadius);
    const normalized = {
      x: Math.max(0, Math.round(Number(next.x) || 0)),
      y: Math.max(0, Math.round(Number(next.y) || 0)),
      width: Math.max(0, Math.round(Number(next.width) || 0)),
      height: Math.max(0, Math.round(Number(next.height) || 0)),
      borderRadius: Number.isFinite(rawRadius) ? Math.max(0, Math.min(64, Math.round(rawRadius))) : 0,
    };
    if (bounds
      && bounds.x === normalized.x
      && bounds.y === normalized.y
      && bounds.width === normalized.width
      && bounds.height === normalized.height
      && bounds.borderRadius === normalized.borderRadius) return;
    bounds = normalized;
    if (view) {
      try { view.setBounds({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }); } catch {}
      if (typeof view.setBorderRadius === 'function') {
        try { view.setBorderRadius(bounds.borderRadius); } catch {}
      }
    }
  }

  function setVisible(value) {
    visible = Boolean(value);
    if (visible) wake();
    if (view) {
      try { view.setVisible(visible); } catch {}
    }
  }

  function focus() {
    if (disposed) return;
    wake();
    try { contents?.focus(); } catch {}
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (publishTimer) clearTimeout(publishTimer);
    publishTimer = null;
    try { page?.dispose(); } catch {}
    if (view) {
      try { window.contentView.removeChildView(view); } catch {}
    }
    if (contents) {
      try { contents.close({ waitForBeforeUnload: false }); } catch {}
    }
    view = null;
    contents = null;
    page = null;
  }

  return {
    id,
    taskId,
    get view() { return view; },
    state: snapshot,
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
    waitForLoad,
    setBounds,
    setVisible,
    focus,
    hibernate,
    wake,
    execute: (action, input) => { wake(); return page.execute(action, input); },
    snapshot: () => { wake(); return page.snapshot(); },
    dispose,
    disposeView: dispose,
    get visible() { return visible; },
    get hibernated() { return hibernated; },
    get lastActiveAt() { return lastActiveAt; },
    get bounds() { return bounds; },
  };
}

module.exports = { createBrowserTab };
