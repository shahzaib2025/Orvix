const MAX_SNAPSHOT_LINES = 300;
const MAX_SNAPSHOT_TEXT = 100_000;
const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;

const ACTIONABLE_ROLES = new Set([
  'button', 'link', 'textbox', 'searchbox', 'combobox', 'listbox', 'checkbox',
  'radio', 'switch', 'slider', 'spinbutton', 'menuitem', 'menuitemcheckbox',
  'menuitemradio', 'option', 'tab', 'treeitem',
]);

const KEY_CODES = {
  Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46,
  ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
  PageUp: 33, PageDown: 34, Home: 36, End: 35, Space: 32,
};

const MODIFIERS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };

function createBrowserPageController({ webContents, tabId }) {
  let attached = false;
  let disposed = false;
  let generation = 0;
  let refs = new Map();
  let nextRef = 1;
  let cachedSnapshot = null;
  let previousSnapshot = null;
  let lastDialog = null;

  const state = () => ({
    tabId,
    url: webContents.getURL() || 'about:blank',
    title: webContents.getTitle() || '',
    generation,
  });

  const invalidate = () => {
    generation++;
    refs = new Map();
    nextRef = 1;
    cachedSnapshot = null;
    lastDialog = null;
  };

  const dropSnapshotCache = () => {
    cachedSnapshot = null;
  };

  const onDebuggerMessage = (_event, method, params) => {
    if (disposed) return;
    if (method === 'Page.javascriptDialogOpening') {
      const type = String(params?.type || 'alert');
      const accepted = type === 'alert' || type === 'beforeunload';
      lastDialog = {
        type,
        message: String(params?.message || '').slice(0, 1000),
        action: accepted ? 'accepted' : 'dismissed',
        at: Date.now(),
      };
      cachedSnapshot = null;
      void send('Page.handleJavaScriptDialog', { accept: accepted, ...(type === 'prompt' ? { promptText: '' } : {}) }).catch(() => {});
      return;
    }
    if (method === 'Page.frameNavigated' && !params?.frame?.parentId) invalidate();
    if (method === 'Runtime.executionContextsCleared') invalidate();
  };
  const onDetach = () => {
    attached = false;
    refs = new Map();
    nextRef = 1;
  };
  webContents.debugger.on('message', onDebuggerMessage);
  webContents.debugger.on('detach', onDetach);

  async function ensure() {
    if (disposed) throw new Error('This browser tab is closed.');
    if (webContents.isDestroyed()) throw new Error('The browser page is no longer available.');
    if (attached && webContents.debugger.isAttached()) return;
    try {
      await webContents.debugger.attach('1.3');
    } catch (error) {
      throw new Error(`Browser debugging is unavailable: ${error?.message || error}`);
    }
    attached = true;
    await webContents.debugger.sendCommand('Page.enable');
    await webContents.debugger.sendCommand('DOM.enable');
    await webContents.debugger.sendCommand('Runtime.enable');
    await webContents.debugger.sendCommand('Accessibility.enable');
  }

  async function send(method, params = {}) {
    await ensure();
    if (disposed) throw new Error('This browser tab is closed.');
    return webContents.debugger.sendCommand(method, params);
  }

  function refEntry(input) {
    const key = String(input ?? '').trim().replace(/^@/, '');
    const value = refs.get(key);
    if (!value || value.generation !== generation) {
      throw new Error('Element ref is stale or belongs to another page state. Run browser snapshot again and use a fresh ref.');
    }
    return value;
  }

  async function resolveObject(ref) {
    const entry = refEntry(ref);
    if (!entry.backendNodeId && entry.selector) {
      // Snapshot-generated refs are resolved lazily by selector. This keeps
      // snapshots cheap: one DOM evaluation instead of one CDP round trip per
      // field and action.
      const selected = await send('Runtime.evaluate', {
        expression: `document.querySelector(${JSON.stringify(entry.selector)})`,
        returnByValue: false,
      });
      const objectId = selected?.result?.objectId;
      if (!objectId) throw new Error('The element is no longer present. Run browser snapshot again and use a fresh ref.');
      return { ...entry, objectId };
    }
    const resolved = await send('DOM.resolveNode', { backendNodeId: entry.backendNodeId });
    const objectId = resolved?.object?.objectId;
    if (!objectId) throw new Error('The element is no longer present. Run browser snapshot again and use a fresh ref.');
    return { ...entry, objectId };
  }

  async function backendNodeIdFor(entry) {
    if (Number.isInteger(entry.backendNodeId)) return entry.backendNodeId;
    if (!entry.objectId) throw new Error('The element is no longer present. Run browser snapshot again and use a fresh ref.');
    const described = await send('DOM.describeNode', { objectId: entry.objectId });
    const backendNodeId = described?.node?.backendNodeId;
    if (!Number.isInteger(backendNodeId)) throw new Error('The element is no longer present. Run browser snapshot again and use a fresh ref.');
    entry.backendNodeId = backendNodeId;
    return backendNodeId;
  }

  async function callFunction(objectId, functionDeclaration, args = []) {
    const result = await send('Runtime.callFunctionOn', {
      objectId,
      functionDeclaration,
      arguments: args.map(value => ({ value })),
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'The page JavaScript failed.');
    }
    return result.result?.value;
  }

  async function releaseObject(objectId) {
    await send('Runtime.releaseObject', { objectId }).catch(() => {});
  }

  async function boxCenter(backendNodeId) {
    await send('DOM.scrollIntoViewIfNeeded', { backendNodeId });
    const box = await send('DOM.getBoxModel', { backendNodeId });
    const quad = box?.model?.content;
    if (!quad || quad.length !== 8) throw new Error('The element has no visible clickable area.');
    return {
      x: (quad[0] + quad[2] + quad[4] + quad[6]) / 4,
      y: (quad[1] + quad[3] + quad[5] + quad[7]) / 4,
    };
  }

  function modifierMask(modifiers) {
    return (Array.isArray(modifiers) ? modifiers : []).reduce((mask, key) => mask | (MODIFIERS[key] || 0), 0);
  }

  async function inspectTarget(entry) {
    const result = await callFunction(
      entry.objectId,
      `function(){
        if (!this.isConnected) return { ok: false, reason: 'The element is no longer attached to the page.' };
        if (this.disabled || this.getAttribute('aria-disabled') === 'true') return { ok: false, reason: 'The element is disabled.' };
        const initial = this.getBoundingClientRect();
        if (!initial.width || !initial.height) return { ok: false, reason: 'The element has no visible clickable area.' };
        const style = getComputedStyle(this);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return { ok: false, reason: 'The element is hidden.' };
        this.scrollIntoView({ block: 'center', inline: 'center' });
        const rect = this.getBoundingClientRect();
        const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
        const hit = document.elementFromPoint(x, y);
        if (hit && hit !== this && !this.contains(hit)) {
          const label = String(hit.innerText || hit.getAttribute?.('aria-label') || hit.tagName || '').replace(/\\s+/g, ' ').trim().slice(0, 100);
          return { ok: false, reason: 'The element is covered by ' + (label || 'another element') + '.', x, y };
        }
        return { ok: true, x, y };
      }`,
    );
    if (!result?.ok) throw new Error(result?.reason || 'The element is not actionable.');
    return result;
  }

  async function clickRef(ref, { button = 'left', count = 1, modifiers = [] } = {}) {
    const entry = await resolveObject(ref);
    const simple = button === 'left' && count !== 2 && (!modifiers || !modifiers.length);
    try {
      const point = await inspectTarget(entry);
      if (simple) {
        // DOM click is reliable for links, buttons, form controls and labels.
        // Native mouse input remains available for right/double/modified clicks.
        await callFunction(entry.objectId, 'function(){ this.focus?.({preventScroll:true}); this.click(); }');
        return { status: 'ok', action: 'click', ref: String(ref), ...point };
      }
      const flags = modifierMask(modifiers);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point, modifiers: flags });
      for (let clickCount = 1; clickCount <= (count === 2 ? 2 : 1); clickCount++) {
        await send('Input.dispatchMouseEvent', {
          type: 'mousePressed', ...point, button, buttons: 1, clickCount, modifiers: flags,
        });
        await send('Input.dispatchMouseEvent', {
          type: 'mouseReleased', ...point, button, buttons: 0, clickCount, modifiers: flags,
        });
      }
      return { status: 'ok', action: 'click', ref: String(ref), ...point };
    } finally {
      await releaseObject(entry.objectId);
    }
  }

  async function clickText(text) {
    const label = String(text ?? '').trim();
    if (!label) throw new Error('Click requires a ref or an exact visible text label.');
    const expression = `(() => {
      const target = ${JSON.stringify(label.toLowerCase())};
      const labelOf = el => String(el.innerText || el.value || el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim();
      const visible = el => {
        const rect = el.getBoundingClientRect();
        if (!rect.width || !rect.height) return false;
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
        if (el.closest('[aria-hidden="true"]')) return false;
        return !el.disabled;
      };
      const rank = el => el.matches('button,input,[role="button"]') ? 0 : el.matches('a') ? 1 : el.matches('label') ? 2 : 3;
      const matches = [...document.querySelectorAll('button,a,[role="button"],input[type="button"],input[type="submit"],input[type="reset"],label,span,div')]
        .filter(el => visible(el) && labelOf(el).toLowerCase() === target);
      if (!matches.length) return { found: false };
      matches.sort((a, b) => {
        const ar = a.getBoundingClientRect(), br = b.getBoundingClientRect();
        return rank(a) - rank(b) || ar.width * ar.height - br.width * br.height;
      });
      const el = matches[0];
      const area = item => { const rect = item.getBoundingClientRect(); return rect.width * rect.height; };
      const tied = matches.filter(item => item !== el && rank(item) === rank(el) && Math.abs(area(item) - area(el)) <= 1);
      if (tied.length) return { found: true, ambiguous: true, candidates: matches.slice(0, 5).map(item => labelOf(item)) };
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const rect = el.getBoundingClientRect();
      const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
      const hit = document.elementFromPoint(x, y);
      if (hit && hit !== el && !el.contains(hit)) return { found: true, covered: true, covering: String(hit.innerText || hit.getAttribute?.('aria-label') || hit.tagName || '').replace(/\\s+/g, ' ').trim().slice(0, 100), tag: el.tagName };
      el.click();
      return { found: true, clicked: true, x, y, tag: el.tagName, label: labelOf(el) };
    })()`;
    const evaluated = await send('Runtime.evaluate', { expression, returnByValue: true, userGesture: true });
    if (evaluated.exceptionDetails) throw new Error(evaluated.exceptionDetails.exception?.description || evaluated.exceptionDetails.text || 'Could not resolve the text target.');
    const target = evaluated.result?.value;
    if (!target?.found) throw new Error(`No visible element with the exact text "${label}" was found. Run snapshot again or use a fresh ref.`);
    if (target.ambiguous) throw new Error(`Multiple visible controls match "${label}". Use a fresh snapshot ref instead of text.`);
    if (target.covered) throw new Error(`The control "${label}" is covered by ${target.covering || 'another element'}.`);
    // Consent banners and similar widgets often animate out after the click.
    await new Promise(resolve => setTimeout(resolve, 250));
    return { status: 'ok', action: 'click', text: label, method: 'text', element: target.tag, x: target.x, y: target.y, verified: target.clicked === true };
  }

  async function fillRef(ref, text) {
    const entry = await resolveObject(ref);
    await inspectTarget(entry);
    const editable = await callFunction(
      entry.objectId,
      "function(){ if (this.disabled || this.readOnly) return false; if (this.isContentEditable || this instanceof HTMLTextAreaElement) return true; return this instanceof HTMLInputElement && !['file','checkbox','radio','button','submit','reset','image','hidden','range','color'].includes(this.type); }",
    );
    if (!editable) {
      await releaseObject(entry.objectId);
      throw new Error('The selected element is not an editable text field. Use select, check, or a fresh snapshot.');
    }
    await callFunction(
      entry.objectId,
      "function(){ this.focus(); if (this.isContentEditable) { const range=document.createRange(); range.selectNodeContents(this); const selection=getSelection(); selection.removeAllRanges(); selection.addRange(range); } else if (this.select) this.select(); }",
    );
    await send('Input.insertText', { text: String(text ?? '') });
    const observed = await callFunction(entry.objectId, 'function(){ return this.isContentEditable ? this.innerText : this.value; }');
    await releaseObject(entry.objectId);
    return { status: observed === String(text ?? '') ? 'ok' : 'dispatched', action: 'fill', ref: String(ref), value: observed, verified: observed === String(text ?? '') };
  }

  async function selectRef(ref, values) {
    const list = Array.isArray(values) ? values.map(String) : [];
    if (!list.length) throw new Error('Select requires at least one option value.');
    const entry = await resolveObject(ref);
    try {
      const selected = await callFunction(
        entry.objectId,
        "function(values){ if (!(this instanceof HTMLSelectElement) || this.disabled) throw new Error('Select requires an enabled HTML select.'); const options=[...this.options]; for (const value of values) if (!options.some(option => option.value===value && !option.disabled)) throw new Error('Option value was not found or is disabled.'); for (const option of options) option.selected=values.includes(option.value); this.dispatchEvent(new Event('input',{bubbles:true})); this.dispatchEvent(new Event('change',{bubbles:true})); return [...this.selectedOptions].map(option=>option.value); }",
        [list],
      );
      return { status: 'ok', action: 'select', ref: String(ref), values: selected, verified: true };
    } finally {
      await releaseObject(entry.objectId);
    }
  }

  async function checkRef(ref, checked) {
    if (typeof checked !== 'boolean') throw new Error('Check requires checked true or false.');
    const entry = await resolveObject(ref);
    try {
      const before = await callFunction(entry.objectId, "function(){ if (!(this instanceof HTMLInputElement) || !['checkbox','radio'].includes(this.type) || this.disabled) throw new Error('Check requires an enabled checkbox or radio.'); return this.checked; }");
      if (before !== checked) await clickRef(ref);
      const after = await callFunction(entry.objectId, 'function(){ return this.checked; }');
      return { status: after === checked ? 'ok' : 'dispatched', action: 'check', ref: String(ref), checked: after, verified: after === checked };
    } finally {
      await releaseObject(entry.objectId);
    }
  }

  async function pressKey(key, modifiers = []) {
    const chord = String(key ?? '').trim();
    if (!chord) throw new Error('Press requires a key.');
    const parts = chord.split('+');
    const name = parts.pop();
    let flags = modifierMask(modifiers);
    for (const part of parts) {
      if (!Object.hasOwn(MODIFIERS, part)) throw new Error(`Unsupported key modifier: ${part}`);
      flags |= MODIFIERS[part];
    }
    const code = KEY_CODES[name] ?? (name.length === 1 ? name.toUpperCase().charCodeAt(0) : undefined);
    if (code === undefined) throw new Error(`Unsupported key: ${name}`);
    const text = name === 'Enter' ? '\r' : name === 'Space' ? ' ' : name.length === 1 ? name : undefined;
    const base = { key: name === 'Space' ? ' ' : name, windowsVirtualKeyCode: code, modifiers: flags, ...(text !== undefined && !(flags & 6) ? { text } : {}) };
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    return { status: 'ok', action: 'press', key: chord };
  }

  async function waitForCondition(condition, text, timeoutMs) {
    const limit = Math.min(30_000, Math.max(100, Number(timeoutMs) || 10_000));
    const deadline = Date.now() + limit;
    const wanted = String(text ?? '');
    while (Date.now() < deadline) {
      if (disposed) throw new Error('This browser tab is closed.');
      if (condition === 'load') {
        if (!webContents.isLoading()) return { status: 'ok', condition, verified: true };
      } else {
        const result = await send('Runtime.evaluate', { expression: 'document.body ? document.body.innerText : ""', returnByValue: true });
        const found = String(result?.result?.value ?? '').includes(wanted);
        if (condition === 'text' ? found : !found) return { status: 'ok', condition, text: wanted, verified: true };
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    return { status: 'timeout', condition, text: wanted, verified: false };
  }

  async function screenshot({ fullPage = false, format = 'png', quality } = {}) {
    await ensure();
    const metrics = await send('Page.getLayoutMetrics');
    const viewport = metrics.cssVisualViewport || metrics.visualViewport;
    const content = metrics.cssContentSize;
    const width = Math.max(1, Math.round(fullPage ? content.width : viewport.clientWidth));
    const height = Math.max(1, Math.round(fullPage ? content.height : viewport.clientHeight));
    const shaped = {
      format: ['png', 'jpeg', 'webp'].includes(format) ? format : 'png',
      captureBeyondViewport: true,
      fromSurface: true,
      clip: { x: 0, y: 0, width, height, scale: 1 },
    };
    if (shaped.format !== 'png' && Number.isFinite(quality)) shaped.quality = Math.max(1, Math.min(100, Math.round(quality)));
    let data = '';
    try {
      const result = await Promise.race([
        send('Page.captureScreenshot', shaped),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Browser screenshot timed out.')), 12_000)),
      ]);
      data = String(result?.data || '');
    } catch (error) {
      if (fullPage) throw error;
      // Electron can capture the visible native surface even when the CDP
      // compositor is occluded or has no available presentation surface.
      const image = await webContents.capturePage().catch(captureError => {
        throw new Error(`Browser screenshot failed: ${captureError?.message || error?.message || captureError}`);
      });
      const buffer = shaped.format === 'png' ? image.toPNG() : image.toJPEG(Number.isFinite(quality) ? Math.max(1, Math.min(100, Math.round(quality))) : 80);
      data = buffer.toString('base64');
    }
    if (!data) throw new Error('The browser did not return a screenshot.');
    const bytes = Buffer.byteLength(data, 'base64');
    if (bytes > MAX_SCREENSHOT_BYTES) throw new Error('Screenshot exceeds the 5 MB limit. Capture a smaller viewport.');
    return { status: 'ok', action: 'screenshot', tabId, mime: `image/${shaped.format}`, width, height, bytes, data, ...state() };
  }

  async function collectFormFields() {
    let inventory;
    try {
      inventory = await send('Runtime.evaluate', {
        expression: `(() => {
          const nodes = [...document.querySelectorAll('input:not([type="hidden"]),select,textarea')].filter(el => !['button', 'submit', 'reset', 'image'].includes((el.type || '').toLowerCase()));
          return nodes.map((el, index) => {
            const key = 'f' + index;
            el.setAttribute('data-orvix-field', key);
            const row = el.closest('tr');
            const siblingLabel = el.parentElement?.previousElementSibling?.innerText;
            const rowLabel = row ? [...(row.cells || [])].find(cell => !cell.contains(el))?.innerText : '';
            const label = (
              el.labels?.[0]?.innerText ||
              el.getAttribute('aria-label') ||
              (el.getAttribute('aria-labelledby') ? document.getElementById(el.getAttribute('aria-labelledby'))?.innerText : '') ||
              siblingLabel ||
              rowLabel ||
              el.getAttribute('placeholder') ||
              el.getAttribute('title') ||
              el.name ||
              el.id ||
              ''
            ).replace(/\\s+/g, ' ').trim().slice(0, 180);
            const type = el.tagName === 'SELECT' ? 'select' : el.tagName === 'TEXTAREA' ? 'textarea' : (el.type || 'text');
            return {
              key,
              label,
              type,
              name: String(el.name || '').slice(0, 120),
              placeholder: String(el.getAttribute('placeholder') || '').slice(0, 120),
              disabled: !!el.disabled,
              checked: typeof el.checked === 'boolean' ? el.checked : undefined,
              value: ['password', 'file'].includes(type) ? undefined : String(el.value || '').slice(0, 200),
              options: el.tagName === 'SELECT' ? [...el.options].slice(0, 100).map(option => ({ value: option.value, label: option.text, selected: option.selected, disabled: option.disabled })) : undefined,
            };
          });
        })()`,
        returnByValue: true,
      });
    } catch {
      return [];
    }
    const fields = [];
    for (const item of inventory?.result?.value || []) {
      const { key, ...field } = item;
      const ref = `e${nextRef++}`;
      refs.set(ref, { selector: `[data-orvix-field="${key}"]`, generation });
      fields.push({ ref: `@${ref}`, ...field });
      if (fields.length >= 100) break;
    }
    return fields;
  }

  async function collectActions() {
    let inventory;
    try {
      inventory = await send('Runtime.evaluate', {
        expression: `(() => {
          const selector = 'button,a[href],summary,input[type="button"],input[type="submit"],input[type="reset"],[role="button"],[role="link"],[role="menuitem"],[role="tab"],[role="checkbox"],[role="radio"],[data-action],[onclick]';
          const visible = el => {
            const rect = el.getBoundingClientRect();
            if (!rect.width || !rect.height) return false;
            const style = getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
            if (el.closest('[aria-hidden="true"]')) return false;
            return true;
          };
          const priority = el => el.matches('button,input,[role="button"],[role="menuitem"],[role="tab"],[data-action],[onclick],summary') ? 0 : 1;
          const nodes = [...document.querySelectorAll(selector)]
            .filter(visible)
            .sort((a, b) => priority(a) - priority(b))
            .slice(0, 80);
          return nodes.map((el, index) => {
            const key = 'a' + index;
            el.setAttribute('data-orvix-action', key);
            const label = String(el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('alt') || '').replace(/\\s+/g, ' ').trim().slice(0, 180);
            const title = String(el.getAttribute('title') || el.querySelector?.('img[alt]')?.getAttribute('alt') || '').replace(/\\s+/g, ' ').trim().slice(0, 180);
            const role = String(el.getAttribute('role') || (el.tagName === 'A' ? 'link' : el.tagName === 'BUTTON' ? 'button' : el.tagName === 'SUMMARY' ? 'button' : 'button')).toLowerCase();
            return {
              key,
              label,
              title,
              role,
              tag: el.tagName.toLowerCase(),
              disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
            };
          }).filter(item => item.label);
        })()`,
        returnByValue: true,
      });
    } catch {
      return [];
    }
    const actions = [];
    for (const item of inventory?.result?.value || []) {
      const { key, ...action } = item;
      const ref = `e${nextRef++}`;
      refs.set(ref, { selector: `[data-orvix-action="${key}"]`, generation });
      actions.push({ ref: `@${ref}`, ...action });
      if (actions.length >= 80) break;
    }
    return actions;
  }

  async function fillForm(fields) {
    if (!Array.isArray(fields) || !fields.length) throw new Error('fill_form requires at least one field.');
    const results = [];
    for (const field of fields.slice(0, 100)) {
      if (!field?.ref) throw new Error('Every fill_form field needs a ref from snapshot.fields.');
      const type = String(field.type || 'text').toLowerCase();
      let result;
      if (type === 'select' || (Array.isArray(field.values) && field.values.length)) {
        result = await selectRef(field.ref, field.values ?? (field.value !== undefined ? [field.value] : []));
      } else if (['check', 'checkbox', 'radio'].includes(type)) {
        result = await checkRef(field.ref, field.checked);
      } else {
        result = await fillRef(field.ref, field.text ?? field.value ?? '');
      }
      results.push(result);
      if (!['ok', 'dispatched'].includes(result.status)) break;
    }
    return {
      status: results.every(result => ['ok', 'dispatched'].includes(result.status)) ? 'ok' : 'partial',
      action: 'fill_form',
      fields: results,
      verified: results.every(result => result.verified === true),
      ...state(),
    };
  }

  async function snapshot() {
    await ensure();
    if (cachedSnapshot && cachedSnapshot.generation === generation && Date.now() - cachedSnapshot.at < 1200) {
      return { ...cachedSnapshot.value, cached: true };
    }
    const ax = await send('Accessibility.getFullAXTree', { depth: 8 });
    const nodes = new Map((ax.nodes || []).map(node => [node.nodeId, node]));
    const root = (ax.nodes || [])[0];
    if (!root) throw new Error('The page returned no accessibility tree.');
    refs = new Map();
    nextRef = 1;
    const lines = [];
    let truncated = false;

    async function walk(node, level) {
      if (!node || level > 12 || lines.length >= MAX_SNAPSHOT_LINES) {
        truncated = true;
        return;
      }
      const role = String(node.role?.value || 'node').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
      const name = String(node.name?.value || '').replace(/\s+/g, ' ').trim().slice(0, 300);
      const properties = new Map((node.properties || []).map(property => [property.name, property.value?.value]));
      const actionable = role !== 'RootWebArea' && (ACTIONABLE_ROLES.has(role) || properties.get('focusable') === true);
      let ref = '';
      if (!node.ignored && actionable && Number.isInteger(node.backendDOMNodeId)) {
        ref = `@e${nextRef++}`;
        refs.set(ref.slice(1), { backendNodeId: node.backendDOMNodeId, generation });
      }
      // InlineTextBox duplicates StaticText and burns context without adding
      // any actionable information. Keep one concise structural line per node.
      if (!node.ignored && role !== 'InlineTextBox' && (name || ref)) {
        const flags = ['checked', 'disabled', 'expanded', 'selected']
          .filter(key => properties.has(key))
          .map(key => `${key}=${properties.get(key)}`);
        lines.push(`${'  '.repeat(level)}${ref ? `${ref} ` : ''}[${role}] ${JSON.stringify(name)}${flags.length ? ` ${flags.join(' ')}` : ''}`);
      }
      if (role === 'textbox' || role === 'searchbox' || properties.get('editable') === true) return;
      for (const childId of node.childIds || []) await walk(nodes.get(childId), level + 1);
    }

    await walk(root, 0);
    let page = null;
    try {
      const summary = await send('Runtime.evaluate', {
        expression: `(() => {
          const clean = value => String(value || '').replace(/\\s+/g, ' ').trim();
          const truncated = value => /(?:\\.\\.\\.|…)\\s*$/.test(value);
          const headings = [...document.querySelectorAll('h1,h2,h3')];
          const links = [...document.querySelectorAll('a[href]')];
          const inContent = el => Boolean(el.closest('article,main,[role="main"]'));
          return {
            title: document.title || '',
            text: (document.body?.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 8000),
            headings: headings.slice(0, 30).map(el => {
              const visibleText = clean(el.textContent).slice(0, 240);
              const linkedTitle = clean(el.querySelector('a[title]')?.getAttribute('title') || '').slice(0, 240);
              return {
                level: el.tagName.toLowerCase(),
                text: linkedTitle && truncated(visibleText) ? linkedTitle : visibleText,
                visibleText,
                title: linkedTitle,
              };
            }),
            links: [...links.filter(inContent), ...links.filter(el => !inContent(el))].slice(0, 60).map(el => {
              const visibleText = clean(el.textContent).slice(0, 180);
              const linkedTitle = clean(el.getAttribute('title') || el.querySelector('img[alt]')?.getAttribute('alt') || '').slice(0, 180);
              return {
                text: linkedTitle && (!visibleText || truncated(visibleText)) ? linkedTitle : visibleText,
                visibleText,
                title: linkedTitle,
                href: el.href,
              };
            }),
          };
        })()`,
        returnByValue: true,
      });
      page = summary?.result?.value ?? null;
    } catch {
      page = null;
    }
    const fields = await collectFormFields();
    const actions = await collectActions();
    const value = {
      status: 'ok',
      action: 'snapshot',
      ...state(),
      title: page?.title || webContents.getTitle() || '',
      content: lines.join('\n').slice(0, MAX_SNAPSHOT_TEXT),
      text: page?.text || '',
      headings: page?.headings || [],
      links: page?.links || [],
      fields,
      actions,
      dialog: lastDialog,
      refs: Array.from(refs.keys()).map(key => `@${key}`),
      truncated: truncated || lines.length >= MAX_SNAPSHOT_LINES,
    };
    if (previousSnapshot) {
      const fieldKey = item => item.label || item.name || item.ref;
      const actionKey = item => `${item.role || ''}|${item.label || ''}`;
      const previousFields = new Map((previousSnapshot.fields || []).map(item => [fieldKey(item), item]));
      const previousActions = new Map((previousSnapshot.actions || []).map(item => [actionKey(item), item]));
      value.diff = {
        urlChanged: previousSnapshot.url !== value.url,
        titleChanged: previousSnapshot.title !== value.title,
        textChanged: previousSnapshot.text !== value.text,
        fields: fields.flatMap(item => {
          const before = previousFields.get(fieldKey(item));
          if (!before || (before.value === item.value && before.checked === item.checked)) return [];
          return [{ ref: item.ref, label: fieldKey(item), before: before.value ?? before.checked, after: item.value ?? item.checked }];
        }).slice(0, 20),
        actionsAdded: actions.filter(item => !previousActions.has(actionKey(item))).map(item => item.label).slice(0, 20),
        actionsRemoved: (previousSnapshot.actions || []).filter(item => !actions.some(current => actionKey(current) === actionKey(item))).map(item => item.label).slice(0, 20),
      };
    }
    previousSnapshot = { url: value.url, title: value.title, text: value.text, fields, actions };
    cachedSnapshot = { generation, at: Date.now(), value };
    return value;
  }

  async function execute(action, input = {}) {
    if (disposed) throw new Error('This browser tab is closed.');
    if (['click', 'fill', 'select', 'check', 'press', 'drag', 'scroll', 'wait', 'fill_form'].includes(action)) dropSnapshotCache();
    if (action === 'snapshot') return snapshot();
    if (action === 'fill_form') return fillForm(input.fields);
    if (action === 'click') {
      if (input.ref) return clickRef(input.ref, input);
      if (input.text) return clickText(input.text);
      throw new Error('Click requires a ref from snapshot, or an exact visible text label.');
    }
    if (action === 'hover') {
      const entry = await resolveObject(input.ref);
      try {
        const point = await inspectTarget(entry);
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
        return { status: 'ok', action, ref: input.ref, ...point };
      } finally {
        await releaseObject(entry.objectId);
      }
    }
    if (action === 'fill') return fillRef(input.ref, input.text);
    if (action === 'select') return selectRef(input.ref, input.values);
    if (action === 'check') return checkRef(input.ref, input.checked);
    if (action === 'press') return pressKey(input.key, input.modifiers);
    if (action === 'scroll') {
      const deltaX = Number(input.delta_x) || 0, deltaY = Number(input.delta_y) || 0;
      if (input.ref) {
        const entry = await resolveObject(input.ref);
        try {
          const result = await callFunction(entry.objectId, `function(dx,dy){
            const scrollable = node => {
              if (!node || node === document.documentElement || node === document.body) return false;
              const style = getComputedStyle(node);
              return /(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1;
            };
            let target = this;
            while (target && target !== document.documentElement && target !== document.body && !scrollable(target)) target = target.parentElement;
            const element = scrollable(target) ? target : (document.scrollingElement || document.documentElement);
            const before = { x: element.scrollLeft, y: element.scrollTop };
            element.scrollBy({ left: dx, top: dy, behavior: 'instant' });
            return { before, x: element.scrollLeft, y: element.scrollTop, changed: element.scrollLeft !== before.x || element.scrollTop !== before.y };
          }`, [deltaX, deltaY]);
          return { status: 'ok', action, ref: input.ref, scroll: result };
        } finally { await releaseObject(entry.objectId); }
      }
      const before = await send('Runtime.evaluate', { expression: '({ x: scrollX, y: scrollY })', returnByValue: true });
      const metrics = await send('Page.getLayoutMetrics');
      const view = metrics.cssVisualViewport || metrics.visualViewport;
      await send('Input.dispatchMouseEvent', {
        type: 'mouseWheel', x: view.clientWidth / 2, y: view.clientHeight / 2,
        deltaX, deltaY,
      });
      await new Promise(resolve => setTimeout(resolve, 40));
      const after = await send('Runtime.evaluate', { expression: '({ x: scrollX, y: scrollY })', returnByValue: true });
      return {
        status: 'ok', action, deltaX, deltaY,
        scroll: { before: before?.result?.value ?? null, after: after?.result?.value ?? null },
        changed: JSON.stringify(before?.result?.value) !== JSON.stringify(after?.result?.value),
      };
    }
    if (action === 'drag') {
      const from = await resolveObject(input.from);
      const to = await resolveObject(input.to);
      try {
        const start = await boxCenter(await backendNodeIdFor(from));
        const end = await boxCenter(await backendNodeIdFor(to));
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...start });
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...start, button: 'left', buttons: 1, clickCount: 1 });
        for (let index = 1; index <= 8; index++) {
          await send('Input.dispatchMouseEvent', {
            type: 'mouseMoved', x: start.x + (end.x - start.x) * index / 8, y: start.y + (end.y - start.y) * index / 8, button: 'left', buttons: 1,
          });
        }
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...end, button: 'left', buttons: 0, clickCount: 1 });
        return { status: 'ok', action, from: input.from, to: input.to };
      } finally {
        await releaseObject(from.objectId);
        await releaseObject(to.objectId);
      }
    }
    if (action === 'wait') return waitForCondition(input.condition || 'load', input.text, input.timeout_ms);
    if (action === 'screenshot') return screenshot(input);
    throw new Error(`Unsupported browser action: ${action}`);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    webContents.debugger.off('message', onDebuggerMessage);
    webContents.debugger.off('detach', onDetach);
    refs.clear();
    if (attached && !webContents.isDestroyed()) {
      try { webContents.debugger.detach(); } catch {}
    }
    attached = false;
  }

  return { state, snapshot, execute, invalidate, dispose, get generation() { return generation; } };
}

module.exports = { createBrowserPageController };
