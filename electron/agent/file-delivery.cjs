const fs = require('node:fs');
const path = require('node:path');
const { isSensitiveFile, credentialDirectories } = require('./file-policy.cjs');
const { canonicalTarget } = require('./workspace-manager.cjs');

const imageMime = { '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp', '.gif':'image/gif', '.svg':'image/svg+xml' };
const textExtensions = new Set('.txt .md .markdown .csv .tsv .json .jsonc .yaml .yml .xml .html .htm .css .scss .js .jsx .ts .tsx .mjs .cjs .py .php .go .rs .java .c .cpp .h .sql .sh .bat .ps1 .toml .log'.split(' '));
const openExtensions = new Set('.pdf .docx .doc .xlsx .xls .pptx .ppt .odt .ods .odp .rtf .txt .md .markdown .csv .tsv .html .htm .png .jpg .jpeg .webp .gif .svg .mp3 .wav .mp4 .webm'.split(' '));
const maxBytes = 16 * 1024 * 1024;
function hidden(file) { return file.split(/[\\/]/).some(part => isSensitiveFile(part) || credentialDirectories.has(part.toLowerCase()) || ['.git','node_modules'].includes(part.toLowerCase())); }
function normalize(file) { return process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file); }
function createFileDelivery(workspaces, turnReports, options = {}) {
  const onServersChange = typeof options?.onServersChange === 'function' ? options.onServersChange : null;
  async function inspect(taskId, requested) {
    let candidate, file;
    try {
      candidate = workspaces.assert(taskId, requested);
      file = canonicalTarget(candidate);
      workspaces.assert(taskId, file);
    } catch { throw new Error('This file is outside this chat’s available folders or is protected.'); }
    if (hidden(candidate) || hidden(file)) throw new Error('This file is unavailable for delivery.');
    let stat;
    try { stat = await fs.promises.stat(file); }
    catch (error) {
      if (['ENOENT','ENOTDIR'].includes(error.code)) throw new Error('This file has moved or been removed.');
      throw new Error('Orvix cannot access this file. Check its permissions.');
    }
    if (!stat.isFile()) throw new Error('Choose an existing file.');
    const extension = path.extname(file).toLowerCase();
    return { path: candidate, name: path.basename(candidate), size: stat.size, modifiedAt: stat.mtimeMs,
      previewKind: imageMime[extension] ? 'image' : extension === '.pdf' ? 'pdf' : ['.html','.htm'].includes(extension) ? 'html' : textExtensions.has(extension) ? 'text' : 'unsupported',
      canOpen: openExtensions.has(extension), extension, canonical: file };
  }
  async function list(taskId, requestId) {
    const report = await turnReports.report(taskId, requestId);
    const result = [];
    const seen = new Set();
    for (const entry of report?.changes ?? []) {
      if (entry.directory || entry.kind === 'deleted' || seen.has(normalize(entry.path))) continue;
      seen.add(normalize(entry.path));
      try { const { canonical, extension, ...item } = await inspect(taskId, entry.path); result.push({ ...item, kind: entry.kind }); }
      catch { /* Historical outputs can disappear or leave the approved workspace. */ }
    }
    return result;
  }
  async function preview(taskId, requested) {
    const item = await inspect(taskId, requested);
    const { canonical, extension, ...metadata } = item;
    if (item.size > maxBytes) return { ...metadata, kind: 'unavailable', reason: 'This file is too large for an inline preview. Open it in its app or show its folder.' };
    if (item.previewKind === 'unsupported') return { ...metadata, kind: 'unavailable', reason: 'Inline preview is unavailable for this format. Open it in its app or show its folder.' };
    const bytes = await fs.promises.readFile(canonical);
    if (bytes.length > maxBytes) throw new Error('The file grew beyond the preview limit.');
    if (item.previewKind === 'image' || item.previewKind === 'pdf') return { ...metadata, kind: item.previewKind, data: bytes.toString('base64'), mime: imageMime[extension] ?? 'application/pdf' };
    try { return { ...metadata, kind: item.previewKind, content: new TextDecoder('utf-8', { fatal: true }).decode(bytes) }; }
    catch { return { ...metadata, kind: 'unavailable', reason: 'This file is not readable UTF-8 text. Open it in its app.' }; }
  }
  async function act(taskId, requested, action, shell) {
    if (!['open','reveal'].includes(action)) throw new Error('Unknown file action.');
    const item = await inspect(taskId, requested);
    if (action === 'reveal') { shell.showItemInFolder(item.canonical); return { ok: true }; }
    if (!item.canOpen) throw new Error('Use Preview to inspect this file without executing it.');
    const error = await shell.openPath(item.canonical);
    if (error) throw new Error(error);
    return { ok: true };
  }

  const activePreviewServers = new Map();

  async function resolveTargetDir(taskId, requestedTarget) {
    if (requestedTarget && typeof requestedTarget === 'string') {
      try {
        const candidate = workspaces.assert(taskId, requestedTarget);
        const canonical = canonicalTarget(candidate);
        const stat = await fs.promises.stat(canonical);
        return {
          dir: stat.isDirectory() ? canonical : path.dirname(canonical),
          targetFile: stat.isDirectory() ? null : path.basename(canonical)
        };
      } catch {}
    }
    const roots = typeof workspaces.list === 'function' ? workspaces.list(taskId) : [];
    for (const root of roots) {
      try {
        const canonical = canonicalTarget(root);
        const stat = await fs.promises.stat(canonical);
        if (stat.isDirectory()) {
          if (fs.existsSync(path.join(canonical, 'index.html'))) {
            return { dir: canonical, targetFile: null };
          }
          const subdirs = ['dist', 'build', 'out', 'public', 'web', 'website', 'site', 'app', 'src'];
          for (const sub of subdirs) {
            const subPath = path.join(canonical, sub);
            if (fs.existsSync(subPath) && fs.existsSync(path.join(subPath, 'index.html'))) {
              return { dir: subPath, targetFile: null };
            }
          }
          try {
            const entries = await fs.promises.readdir(canonical, { withFileTypes: true });
            for (const entry of entries) {
              if (entry.isDirectory() && !['node_modules', '.git', '.cache', 'temp', 'tmp'].includes(entry.name)) {
                const nested = path.join(canonical, entry.name);
                if (fs.existsSync(path.join(nested, 'index.html'))) {
                  return { dir: nested, targetFile: null };
                }
              }
            }
          } catch {}
          return { dir: canonical, targetFile: null };
        }
      } catch {}
    }
    throw new Error('No accessible workspace folder found for this task.');
  }

  function notifyServersChange(taskId) {
    try { onServersChange?.(taskId); } catch {}
  }

  async function startPreviewServer(taskId, requestedTarget, onFileChange) {
    const { dir: candidateDir, targetFile } = await resolveTargetDir(taskId, requestedTarget);

    const existing = activePreviewServers.get(taskId);
    if (existing && existing.directory === candidateDir && existing.server.listening) {
      const url = targetFile ? `${existing.baseUrl}${encodeURIComponent(targetFile)}` : existing.url;
      return { ok: true, url, port: existing.port, directory: existing.directory };
    }
    if (existing) {
      try { existing.server.close(); } catch {}
      if (existing.watcher) { try { existing.watcher.close(); } catch {} }
      activePreviewServers.delete(taskId);
    }

    const { createStaticPreview } = require('./static-preview.cjs');
    const server = createStaticPreview(candidateDir);
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}/`;
    const url = targetFile ? `${baseUrl}${encodeURIComponent(targetFile)}` : baseUrl;

    let debounceTimer = null;
    let watcher = null;
    try {
      watcher = fs.watch(candidateDir, { recursive: true }, (eventType, filename) => {
        if (!filename) return;
        const ext = path.extname(filename).toLowerCase();
        if (!['.html', '.htm', '.css', '.js', '.mjs', '.svg', '.json', '.png', '.jpg', '.jpeg', '.webp'].includes(ext)) return;
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          if (typeof onFileChange === 'function') {
            onFileChange({ taskId, directory: candidateDir, file: filename, eventType });
          }
        }, 200);
      });
      watcher.on('error', () => {});
    } catch {}

    const entry = { server, port, baseUrl, url, directory: candidateDir, watcher, onFileChange };
    activePreviewServers.set(taskId, entry);
    notifyServersChange(taskId);
    return { ok: true, url, port, directory: candidateDir };
  }

  function notifyFileChanged(taskId, filePath) {
    const entry = activePreviewServers.get(taskId);
    if (!entry || typeof entry.onFileChange !== 'function') return;
    const filename = filePath ? path.basename(filePath) : '';
    const ext = filename ? path.extname(filename).toLowerCase() : '';
    if (ext && !['.html', '.htm', '.css', '.js', '.mjs', '.svg', '.json', '.png', '.jpg', '.jpeg', '.webp'].includes(ext)) return;
    entry.onFileChange({ taskId, directory: entry.directory, file: filename || 'website files', eventType: 'change' });
  }

  function stopPreviewServer(target) {
    if (!target) return { ok: false };
    let existing = activePreviewServers.get(target);
    let key = target;
    if (!existing) {
      for (const [tId, entry] of activePreviewServers.entries()) {
        if (entry.url === target || entry.baseUrl === target || String(entry.port) === String(target) || (typeof target === 'string' && target.includes(`:${entry.port}`))) {
          existing = entry;
          key = tId;
          break;
        }
      }
    }
    if (existing) {
      try { existing.server.close(); } catch {}
      if (existing.watcher) { try { existing.watcher.close(); } catch {} }
      activePreviewServers.delete(key);
      notifyServersChange(key);
      return { ok: true };
    }
    return { ok: false };
  }

  function stopAllPreviewServers() {
    const taskIds = [...activePreviewServers.keys()];
    for (const [taskId, entry] of activePreviewServers.entries()) {
      try { entry.server.close(); } catch {}
      if (entry.watcher) { try { entry.watcher.close(); } catch {} }
    }
    activePreviewServers.clear();
    for (const taskId of taskIds) notifyServersChange(taskId);
  }

  function listActiveServers() {
    const list = [];
    for (const [taskId, entry] of activePreviewServers.entries()) {
      if (entry.server?.listening) {
        list.push({
          taskId,
          url: entry.url,
          baseUrl: entry.baseUrl,
          port: entry.port,
          directory: entry.directory,
          isServer: true,
          running: true,
        });
      }
    }
    return list;
  }

  return { list, preview, act, startPreviewServer, stopPreviewServer, stopAllPreviewServers, listActiveServers, notifyFileChanged };
}
function registerFileDeliveryIpc(ipcMain, { getMainWindow, delivery, shell }) {
  function sender(event) {
    const window = getMainWindow();
    if (!window || window.isDestroyed() || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('Unavailable from this window or frame.');
  }
  ipcMain.handle('orvix:agent-deliverables', (event, taskId, requestId) => { sender(event); return delivery.list(taskId, requestId); });
  ipcMain.handle('orvix:agent-file-preview', (event, taskId, file) => { sender(event); return delivery.preview(taskId, file); });
  ipcMain.handle('orvix:agent-file-action', (event, taskId, file, action) => { sender(event); return delivery.act(taskId, file, action, shell); });
  ipcMain.handle('orvix:start-workspace-preview', async (event, taskId, directory) => {
    sender(event);
    const window = getMainWindow();
    return delivery.startPreviewServer(taskId, directory, (data) => {
      if (window && !window.isDestroyed()) {
        window.webContents.send('orvix:web-preview-reload', data);
      }
    });
  });
  ipcMain.handle('orvix:stop-workspace-preview', (event, taskId, url) => {
    sender(event);
    const r1 = delivery.stopPreviewServer(taskId);
    if (!r1?.ok && url) return delivery.stopPreviewServer(url);
    return r1;
  });
  ipcMain.handle('orvix:open-external-url', (event, url) => {
    sender(event);
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      return shell.openExternal(url);
    }
    return Promise.resolve();
  });
}
module.exports = { createFileDelivery, registerFileDeliveryIpc };
