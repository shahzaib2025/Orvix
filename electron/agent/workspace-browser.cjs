const fs = require('node:fs');
const path = require('node:path');
const { isHiddenPath } = require('./file-policy.cjs');
const { listWorkspaceFiles } = require('./project-map.cjs');

const MAX_LISTED_FILES = 30000;
const MAX_READ_BYTES = 2 * 1024 * 1024;
const LIST_CACHE_TTL_MS = 8000;
const MAX_LIST_CACHE_ENTRIES = 12;

function cacheKeyFor(root) {
  const normalized = path.resolve(root);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function createWorkspaceBrowser(workspaces) {
  const listCache = new Map();
  const inflightLists = new Map();
  let cacheGeneration = 0;

  function rememberList(key, entry, generation) {
    if (generation !== cacheGeneration) return;
    if (listCache.has(key)) listCache.delete(key);
    else if (listCache.size >= MAX_LIST_CACHE_ENTRIES) {
      const oldest = listCache.keys().next().value;
      if (oldest !== undefined) listCache.delete(oldest);
    }
    listCache.set(key, entry);
  }

  function invalidate(workspaceRoot) {
    cacheGeneration += 1;
    if (!workspaceRoot) {
      listCache.clear();
      inflightLists.clear();
      return;
    }
    const key = cacheKeyFor(workspaceRoot);
    listCache.delete(key);
    inflightLists.delete(key);
  }

  async function list(taskId, workspaceRoot) {
    let root;
    try {
      root = workspaces.assert(taskId, workspaceRoot);
    } catch {
      return { root: workspaceRoot ?? '', files: [], total: 0, truncated: false };
    }
    if (isHiddenPath(root)) throw new Error('System, generated and credential files are unavailable in the workspace browser.');
    let info;
    try {
      info = await fs.promises.stat(root);
    } catch {
      return { root, files: [], total: 0, truncated: false };
    }
    if (!info.isDirectory()) throw new Error('Choose an open workspace folder.');

    const key = cacheKeyFor(root);
    const now = Date.now();
    const cached = listCache.get(key);
    if (cached && cached.mtimeMs === info.mtimeMs && now - cached.at < LIST_CACHE_TTL_MS) {
      return { ...cached.result, root };
    }

    const inflight = inflightLists.get(key);
    if (inflight) {
      const shared = await inflight;
      return { ...shared, root };
    }

    const generation = cacheGeneration;
    const scanPromise = (async () => {
      try {
        const discovered = await listWorkspaceFiles(root, new AbortController().signal);
        const files = discovered.filter(file => !isHiddenPath(file));
        const result = {
          root,
          files: files.slice(0, MAX_LISTED_FILES).map(file => ({
            path: file,
            relativePath: path.relative(root, file),
          })),
          total: files.length,
          truncated: files.length > MAX_LISTED_FILES,
        };
        rememberList(key, { result, at: Date.now(), mtimeMs: info.mtimeMs }, generation);
        return result;
      } catch {
        return { root, files: [], total: 0, truncated: false };
      } finally {
        if (inflightLists.get(key) === scanPromise) {
          inflightLists.delete(key);
        }
      }
    })();

    inflightLists.set(key, scanPromise);
    return scanPromise;
  }

  async function read(taskId, requestedFile) {
    let file;
    try {
      file = workspaces.assert(taskId, requestedFile);
    } catch {
      return { path: requestedFile, content: null, binary: false, tooLarge: false, isDirectory: false, size: 0, exists: false };
    }
    if (isHiddenPath(file)) return { path: file, content: null, binary: false, tooLarge: false, isDirectory: false, size: 0, exists: false, restricted: true };
    let info;
    try {
      info = await fs.promises.stat(file);
    } catch {
      return { path: file, content: null, binary: false, tooLarge: false, isDirectory: false, size: 0, exists: false };
    }
    if (info.isDirectory()) return { path: file, content: null, binary: false, tooLarge: false, isDirectory: true, size: 0, exists: true };
    if (!info.isFile()) return { path: file, content: null, binary: false, tooLarge: false, isDirectory: false, size: 0, exists: false };
    if (info.size > MAX_READ_BYTES) return { path: file, content: null, binary: false, tooLarge: true, size: info.size, exists: true };
    try {
      const bytes = await fs.promises.readFile(file);
      if (bytes.includes(0)) return { path: file, content: null, binary: true, tooLarge: false, size: info.size, exists: true };
      const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return { path: file, content, binary: false, tooLarge: false, size: info.size, exists: true };
    } catch {
      return { path: file, content: null, binary: true, tooLarge: false, size: info.size, exists: true };
    }
  }

  return { list, read, invalidate };
}

module.exports = { createWorkspaceBrowser, MAX_LISTED_FILES, MAX_READ_BYTES };
