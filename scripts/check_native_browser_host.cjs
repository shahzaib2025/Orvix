const { app, BrowserWindow } = require('electron');
const http = require('node:http');
const { createBrowserTab } = require('../electron/browser/browser-tab.cjs');
const { createBrowserManager } = require('../electron/browser/browser-manager.cjs');
const { normalizeBrowserUrl } = require('../electron/browser/browser-policy.cjs');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(check, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await wait(50);
  }
  throw new Error(`Timed out waiting for ${label}.`);
}

app.whenReady().then(async () => {
  const server = http.createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    const covered = request.url === '/covered' ? '<div id="overlay" style="position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.01)"></div>' : '';
    const transparent = request.url === '/transparent';
    const style = transparent
      ? 'html,body{background:transparent;color:#111} #panel{background:rgba(255,255,255,.85);padding:12px}'
      : 'body{min-height:3000px}';
    response.end(`<!doctype html><html><head><title>Orvix native browser test ${request.url}</title><style>${style}</style></head><body><h1>native view ok</h1><h2><a href="/full-title" title="A Full Title That Is Too Long for the Card">A Full Title ...</a></h2><label>Name <input id="name" aria-label="Name"></label><input type="reset" value="Reset"><button id="go" onclick="document.getElementById('out').textContent='clicked ' + document.getElementById('name').value">Go</button><button id="alert" onclick="alert('dialog ok')">Alert</button><button>Duplicate</button><button>Duplicate</button><p id="out">idle</p><div id="cookie"><span>Cookies help this test</span><div onclick="document.getElementById('cookie').remove()">Got it</div></div>${transparent ? '<div id="panel">transparent page</div>' : ''}${covered}</body></html>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const window = new BrowserWindow({
    show: false,
    width: 1000,
    height: 700,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });

  const states = [];
  const tab = createBrowserTab({
    window,
    id: 'tab_00000000-0000-4000-8000-000000000001',
    taskId: 'native-browser-test',
    partition: 'orvix-browser-native-test',
    url: `${base}/one`,
    onState: state => states.push(state),
  });
  tab.setBounds({ x: 0, y: 0, width: 900, height: 600 });
  tab.setVisible(true);
  await tab.navigate(`${base}/one`);
  const first = await waitFor(() => states.find(state => state.url === `${base}/one` && !state.loading), 20000, 'first page load');
  if (!first.id) throw new Error('Native browser tab did not publish its identity.');
  window.show();
  window.focus();
  tab.focus();
  await wait(400);

  const browserUserAgent = await tab.view.webContents.executeJavaScript('navigator.userAgent');
  if (/\b(?:Electron|Orvix)\//i.test(browserUserAgent)) throw new Error(`Native browser leaked its Electron UA: ${browserUserAgent}`);
  const snapshot = await tab.snapshot();
  if (!snapshot.content.includes('[button] "Go"')) throw new Error(`Button missing from accessibility snapshot: ${snapshot.content}`);
  if (!snapshot.actions?.some(action => action.label === 'Got it')) throw new Error('Snapshot action inventory did not include the plain-text consent control.');
  if (snapshot.content.includes('[InlineTextBox]')) throw new Error('Compact snapshot leaked InlineTextBox duplicates.');
  if (!snapshot.text.includes('native view ok')) throw new Error('Snapshot visible text is missing.');
  if (!snapshot.headings.some(heading => heading.text === 'native view ok')) throw new Error('Snapshot headings are missing.');
  const fullTitle = 'A Full Title That Is Too Long for the Card';
  const truncatedHeading = snapshot.headings?.find(heading => heading.visibleText === 'A Full Title ...');
  if (truncatedHeading?.text !== fullTitle || truncatedHeading?.title !== fullTitle) throw new Error('Snapshot heading did not expose the full link title.');
  const truncatedLink = snapshot.links?.find(link => link.href.endsWith('/full-title'));
  if (truncatedLink?.text !== fullTitle || truncatedLink?.visibleText !== 'A Full Title ...' || truncatedLink?.title !== fullTitle) throw new Error('Snapshot link did not expose the full title attribute.');
  const truncatedAction = snapshot.actions?.find(action => action.label === 'A Full Title ...');
  if (truncatedAction?.title !== fullTitle) throw new Error('Snapshot action did not expose the full title attribute.');
  const cachedSnapshot = await tab.snapshot();
  if (!cachedSnapshot.cached) throw new Error('Repeated snapshot was not served from cache.');
  const scrollBefore = await tab.view.webContents.executeJavaScript('scrollY');
  const scrollResult = await tab.execute('scroll', { delta_y: 600 });
  const scrollAfter = await tab.view.webContents.executeJavaScript('scrollY');
  if (!scrollResult.changed || scrollAfter <= scrollBefore) throw new Error(`Browser scroll did not move the page: ${JSON.stringify(scrollResult)} (${scrollBefore} -> ${scrollAfter})`);
  await tab.view.webContents.executeJavaScript('scrollTo(0,0)');
  const inputRef = /(@e\d+)\s+\[textbox\]\s+"Name"/.exec(snapshot.content)?.[1];
  const buttonRef = /(@e\d+)\s+\[button\]\s+"Go"/.exec(snapshot.content)?.[1];
  if (!inputRef || !buttonRef) throw new Error(`Could not find input/button refs: ${snapshot.content}`);
  if (!snapshot.fields?.some(field => field.label === 'Name' && /^@e\d+$/.test(field.ref || ''))) throw new Error('Snapshot fields did not map the Name input.');
  if (snapshot.fields.some(field => ['reset', 'button', 'submit'].includes(String(field.type || '').toLowerCase()))) throw new Error('Snapshot fields included a push/reset button.');
  const fieldRef = snapshot.fields.find(field => field.label === 'Name')?.ref;
  const alertActionRef = snapshot.actions.find(action => action.label === 'Alert')?.ref;
  if (!fieldRef || !alertActionRef) throw new Error('Snapshot did not expose lazy field/action refs.');
  const refScroll = await tab.execute('scroll', { ref: fieldRef, delta_y: 300 });
  if (!refScroll.scroll?.changed) throw new Error(`Ref scroll did not find a scrollable container or page: ${JSON.stringify(refScroll)}`);
  await tab.view.webContents.executeJavaScript('scrollTo(0,0)');
  const filled = await tab.execute('fill', { ref: fieldRef, text: 'Orvix' });
  if (!filled.verified) throw new Error('Browser fill was not verified.');
  const formFilled = await tab.execute('fill_form', { fields: [{ ref: fieldRef, type: 'text', value: 'Orvix' }] });
  if (!formFilled.verified) throw new Error(`Browser fill_form was not verified: ${JSON.stringify(formFilled)}`);
  const alertClicked = await tab.execute('click', { ref: alertActionRef });
  if (!alertClicked.verified && alertClicked.action !== 'click') throw new Error('Dialog trigger click was not observed.');
  await wait(150);
  const dialogSnapshot = await tab.snapshot();
  if (dialogSnapshot.dialog?.message !== 'dialog ok' || dialogSnapshot.dialog?.action !== 'accepted') throw new Error('Browser dialog was not handled and recorded.');
  if (!dialogSnapshot.diff?.fields?.some(field => field.label === 'Name' && field.after === 'Orvix')) throw new Error('Snapshot diff did not report the changed form field.');
  await tab.execute('click', { ref: buttonRef });
  const waited = await tab.execute('wait', { condition: 'text', text: 'clicked Orvix', timeout_ms: 5000 });
  if (!waited.verified) throw new Error('Browser click result was not observed.');
  const after = await tab.snapshot();
  if (!after.content.includes('"clicked Orvix"')) throw new Error('Browser snapshot did not include the clicked result.');
  let ambiguousTextRejected = false;
  try { await tab.execute('click', { text: 'Duplicate' }); }
  catch (error) { ambiguousTextRejected = /Multiple visible controls/i.test(error.message); }
  if (!ambiguousTextRejected) throw new Error('Browser text click did not reject ambiguous labels.');
  const textClicked = await tab.execute('click', { text: 'Got it' });
  if (textClicked.method !== 'text') throw new Error('Browser click-by-text did not use the text fallback.');
  const afterTextClick = await tab.snapshot();
  if (afterTextClick.content.includes('Got it')) throw new Error('Browser click-by-text did not dismiss the target.');
  const shot = await tab.execute('screenshot', { format: 'jpeg', quality: 60 });
  if (!shot.data || shot.bytes < 1) throw new Error('Browser screenshot was empty.');

  await tab.navigate(`${base}/two`);
  await waitFor(() => states.find(state => state.url === `${base}/two` && !state.loading), 20000, 'second page load');
  tab.back();
  await waitFor(() => states.find(state => state.url === `${base}/one` && !state.loading), 20000, 'back navigation');

  await tab.navigate(`${base}/covered`);
  await waitFor(() => states.find(state => state.url === `${base}/covered` && !state.loading), 20000, 'covered page load');
  const coveredSnapshot = await tab.snapshot();
  const coveredButtonRef = /(@e\d+)\s+\[button\]\s+"Go"/.exec(coveredSnapshot.content)?.[1];
  let coveredRejected = false;
  try { await tab.execute('click', { ref: coveredButtonRef }); }
  catch (error) { coveredRejected = /covered by/i.test(error.message); }
  if (!coveredRejected) throw new Error('Browser actionability check did not reject a covered control.');

  let rejectedFile = false;
  try { normalizeBrowserUrl('C:\\Windows\\win.ini'); } catch { rejectedFile = true; }
  if (!rejectedFile) throw new Error('Local file path was accepted as a browser URL.');
  let rejectedCredentials = false;
  try { normalizeBrowserUrl('https://user:pass@example.com'); } catch { rejectedCredentials = true; }
  if (!rejectedCredentials) throw new Error('Credential URL was accepted as a browser URL.');
  if (normalizeBrowserUrl('localhost:3000') !== 'http://localhost:3000/') throw new Error('Localhost URL was not normalized.');

  const managerStates = [];
  const manager = createBrowserManager({ window, onState: state => managerStates.push(state) });
  const managerFirst = await manager.execute({ action: 'tabs.open', taskId: 'native-browser-manager', url: `${base}/one` });
  if (managerFirst.tabs.length !== 1 || managerFirst.tabs[0].loading) throw new Error('Manager tabs.open did not wait for the first page.');
  if (!managerFirst.snapshot?.text?.includes('native view ok')) throw new Error('Manager tabs.open did not include the initial snapshot.');
  const unchanged = await manager.execute({ action: 'navigate', tabId: managerFirst.tabs[0].id, url: `${base}/one` });
  if (!unchanged.unchanged || !/Already at this URL/i.test(unchanged.message)) throw new Error('Manager did not guard a repeated same-URL navigate.');
  if (unchanged.snapshot?.generation !== managerFirst.snapshot.generation) throw new Error('Same-URL navigate reloaded the page.');
  const managerInputRef = /(@e\d+)\s+\[textbox\]\s+"Name"/.exec(managerFirst.snapshot.content)?.[1];
  const managerButtonRef = /(@e\d+)\s+\[button\]\s+"Go"/.exec(managerFirst.snapshot.content)?.[1];
  const batched = await manager.execute({
    action: 'batch', tabId: managerFirst.tabs[0].id,
    actions: [
      { action: 'fill_form', fields: [{ ref: managerInputRef, type: 'text', value: 'Batch' }] },
      { action: 'click', ref: managerButtonRef },
    ],
  });
  if (batched.status !== 'ok' || !batched.snapshot?.text?.includes('clicked Batch')) throw new Error(`Batch actions did not complete: ${JSON.stringify(batched)}`);
  const managerSecond = await manager.execute({ action: 'tabs.open', taskId: 'native-browser-manager', url: `${base}/two` });
  if (managerSecond.tabs.length !== 2 || managerSecond.tabs.some(tab => tab.loading)) throw new Error('Manager tabs.open did not wait for the second page.');
  const activated = manager.activateTab(managerFirst.tabs[0].id);
  if (activated.focusedTabId !== managerFirst.tabs[0].id) throw new Error('Manager did not activate the first tab.');
  const closed = manager.closeTab(managerSecond.focusedTabId);
  if (closed.tabs.length !== 1) throw new Error('Manager did not close the second tab.');
  const invalidTab = manager.createTab({ taskId: 'native-browser-invalid', url: 'about:blank' });
  manager.navigate(invalidTab.id, 'javascript:alert(1)');
  await wait(100);
  const invalidState = manager.getState('native-browser-invalid').tabs.find(item => item.id === invalidTab.id);
  if (!invalidState?.error || !/HTTP/i.test(invalidState.error)) throw new Error(`Invalid browser URL did not produce a handled error: ${JSON.stringify(invalidState)}`);
  manager.closeTask('native-browser-invalid');

  // Task A owns the visible browser. Task B is a background agent session and
  // must be able to prepare and navigate tabs without taking over A's view.
  manager.closeTask('native-browser-manager');
  manager.setBounds({ x: 0, y: 0, width: 800, height: 520 });
  const scopeATab = manager.createTab({ taskId: 'native-browser-scope-a', url: `${base}/one` });
  await scopeATab.waitForLoad();
  const scopeBTab = manager.createTab({ taskId: 'native-browser-scope-b', url: `${base}/two` });
  await scopeBTab.waitForLoad();
  if (!scopeATab.visible || scopeBTab.visible) throw new Error('A background task stole the native browser visibility.');
  if (manager.getState('native-browser-scope-a').focusedTabId !== scopeATab.id) throw new Error('Task A lost its own focused tab.');
  if (manager.getState('native-browser-scope-b').focusedTabId !== scopeBTab.id) throw new Error('Task B did not keep its own focused tab.');
  if (manager.getState('native-browser-scope-b').visible) throw new Error('Background task state reported itself visible.');

  manager.setForeground('native-browser-scope-b');
  if (scopeATab.visible || scopeBTab.visible) throw new Error('Switching foreground did not hide the previous task view.');
  manager.setBounds({ taskId: 'native-browser-scope-b', x: 0, y: 0, width: 640, height: 420 });
  manager.setVisible({ taskId: 'native-browser-scope-b', visible: true });
  if (!scopeBTab.visible || scopeATab.visible) throw new Error('Task B did not become visible after foreground activation.');

  manager.setVisible({ taskId: 'native-browser-scope-a', visible: true });
  manager.setBounds({ taskId: 'native-browser-scope-a', x: 10, y: 10, width: 500, height: 300 });
  if (!scopeBTab.visible || scopeATab.visible) throw new Error('A stale task request changed the foreground browser.');
  managerStates.length = 0;
  const backgroundNavigation = await manager.execute({
    action: 'navigate', taskId: 'native-browser-scope-a', tabId: scopeATab.id, url: `${base}/two`,
  });
  await wait(100);
  if (backgroundNavigation.visible) throw new Error('Background navigation exposed task A.');
  if (!scopeBTab.visible || scopeATab.visible) throw new Error('Background navigation changed the foreground task view.');
  if (!managerStates.length || managerStates.some(state => state.taskId !== 'native-browser-scope-b')) {
    throw new Error(`Background navigation published another task's state: ${JSON.stringify(managerStates.map(state => state.taskId))}`);
  }
  if (manager.getState('native-browser-scope-a').tabs.length !== 1) throw new Error('Background navigation discarded task A tabs.');

  manager.setForeground('native-browser-scope-a');
  manager.setVisible({ taskId: 'native-browser-scope-a', visible: true });
  if (!scopeATab.visible || scopeBTab.visible) throw new Error('Returning to task A did not restore its own visible tab.');
  manager.setHostSuppressed(true);
  if (scopeATab.visible || manager.getState('native-browser-scope-a').visible) throw new Error('Host suppression did not hide visible browser tab on close/hide.');
  manager.setVisible({ taskId: 'native-browser-scope-a', visible: true });
  manager.open({ taskId: 'native-browser-scope-a', url: `${base}/one` });
  if (scopeATab.visible) throw new Error('Suppressed host allowed browser view to reappear during closing animation.');
  manager.setHostSuppressed(false);
  manager.setVisible({ taskId: 'native-browser-scope-a', visible: true });
  if (!scopeATab.visible) throw new Error('Unsuppressing host did not allow browser visibility again.');
  manager.closeTask('native-browser-scope-b');
  manager.closeTask('native-browser-scope-a');
  manager.closeAll();
  manager.destroy();

  await tab.navigate(`${base}/transparent`);
  await waitFor(() => states.find(state => state.url === `${base}/transparent` && !state.loading), 20000, 'transparent page load');
  const transparentImage = await tab.view.webContents.capturePage();
  const transparentSize = transparentImage.getSize();
  const transparentBitmap = transparentImage.toBitmap();
  const pixel = (x, y) => {
    const offset = (y * transparentSize.width + x) * 4;
    return [transparentBitmap[offset], transparentBitmap[offset + 1], transparentBitmap[offset + 2]];
  };
  const transparentPixel = pixel(Math.max(1, transparentSize.width - 10), Math.max(1, transparentSize.height - 10));
  if (transparentPixel.some(value => value < 240)) throw new Error(`Transparent page inherited a dark host background: ${transparentPixel.join(',')}`);

  // Interactive element picker + floating Shadow DOM popup test via real Chromium input events
  await tab.navigate(`${base}/one`);
  await waitFor(() => states.find(state => state.url === `${base}/one` && !state.loading), 20000, 'picker page load');
  const goRect = await tab.view.webContents.executeJavaScript("(() => { const r = document.getElementById('go').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()");
  const pickPromise = tab.pickElement();
  await waitFor(() => tab.view.webContents.executeJavaScript("Boolean(document.getElementById('__orvix-element-picker-host'))"), 5000, 'picker host mount');
  tab.view.webContents.sendInputEvent({ type: 'mouseMove', x: goRect.x, y: goRect.y });
  await wait(40);
  tab.view.webContents.sendInputEvent({ type: 'mouseDown', x: goRect.x, y: goRect.y, button: 'left', clickCount: 1 });
  tab.view.webContents.sendInputEvent({ type: 'mouseUp', x: goRect.x, y: goRect.y, button: 'left', clickCount: 1 });
  await wait(120);
  tab.view.webContents.insertText('Make this Go button pill shaped');
  await wait(40);
  tab.view.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
  tab.view.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
  const pickedResult = await Promise.race([pickPromise, wait(5000).then(() => { throw new Error('Timed out waiting for floating element popup submission.'); })]);
  if (!pickedResult?.picked || pickedResult.action !== 'send' || pickedResult.instruction !== 'Make this Go button pill shaped' || pickedResult.element?.selector !== '#go' || !pickedResult.element?.previewDataUrl?.startsWith('data:image/')) {
    throw new Error(`Unexpected element picker result: ${JSON.stringify(pickedResult)}`);
  }

  tab.dispose();
  window.destroy();
  server.close();
  console.log(JSON.stringify({
    status: 'passed',
    checks: ['native view navigation', 'tab identity', 'chromium user agent', 'compact accessibility snapshot', 'snapshot text and headings', 'full link title extraction', 'snapshot fields', 'snapshot actions', 'snapshot diff', 'snapshot cache', 'browser scroll', 'ref scroll fallback', 'ref fill', 'fill_form', 'ref click', 'text click', 'ambiguous text guard', 'dialog handling', 'actionability', 'observed result', 'screenshot', 'transparent page colors', 'back navigation', 'URL policy', 'same-URL navigate guard', 'batch actions', 'tab create', 'tab activate', 'tab close', 'task foreground isolation', 'background tab isolation', 'foreground state publishing', 'manager cleanup'],
  }, null, 2));
  app.quit();
}).catch(error => {
  console.error(error?.stack || error);
  app.exit(1);
});
