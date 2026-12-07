const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const markers = ['.git', 'package.json', 'pyproject.toml', 'go.mod', 'Cargo.toml', 'pom.xml', 'build.gradle', 'build.gradle.kts', '*.sln'];
const forbiddenParts = new Set(['appdata', '.ssh', '.aws', '.gnupg', '.config', 'windows', 'program files', 'program files (x86)', 'programdata']);
function protectedComponent(target) {
  const normalized = process.platform === 'win32'
    ? path.win32.normalize(String(target).replace(/\//g, '\\')).replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '')
    : path.posix.normalize(String(target));
  return normalized.split(/[\\/]+/).find(part => forbiddenParts.has(part.toLowerCase())) ?? null;
}
function protectedWorkspaceError(message, target) {
  const error = new Error(message);
  error.code = 'ERR_PROTECTED_WORKSPACE';
  error.protectedComponent = protectedComponent(target);
  return error;
}

function absolute(value) {
  const api = process.platform === 'win32' ? path.win32 : path;
  if (typeof value !== 'string' || !api.isAbsolute(value)) throw new Error('Use an absolute local path.');
  return api.resolve(value);
}

function normalizeForComparison(value) {
  if (process.platform !== 'win32') return path.resolve(value);
  let normalized = path.win32.normalize(String(value).replace(/\//g, '\\'));
  normalized = normalized.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '');
  return normalized.toLowerCase();
}
function comparison(value) { return normalizeForComparison(value); }
function contains(root, target) {
  const api = process.platform === 'win32' ? path.win32 : path;
  const relative = api.relative(comparison(root), comparison(target));
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${api.sep}`) && !api.isAbsolute(relative));
}
function protectedPath(target) {
  return protectedComponent(target) !== null;
}
function canonicalTarget(value) {
  const requested = absolute(value);
  let ancestor = requested;
  while (!fs.existsSync(ancestor)) {
    const parent = (process.platform === 'win32' ? path.win32 : path).dirname(ancestor);
    if (parent === ancestor) throw new Error('The target drive does not exist.');
    ancestor = parent;
  }
  const real = fs.realpathSync.native(ancestor);
  const api = process.platform === 'win32' ? path.win32 : path;
  return api.resolve(real, api.relative(ancestor, requested));
}
function markerPresent(directory) {
  return markers.some(marker => marker === '*.sln'
    ? fs.readdirSync(directory).some(name => name.toLowerCase().endsWith('.sln'))
    : fs.existsSync(path.join(directory, marker)));
}
function getBroadContainers(targetPath) {
  const api = process.platform === 'win32' ? path.win32 : path;
  const home = os.homedir();
  const driveRoot = targetPath ? api.parse(api.resolve(targetPath)).root : (process.platform === 'win32' ? 'C:\\' : '/');
  const userContainers = ['Desktop', 'Documents', 'Downloads', 'Videos', 'Music', 'Pictures'].map(name => path.join(home, name));
  const ancestors = [];
  let cur = home;
  while (cur) {
    ancestors.push(cur);
    const parent = path.dirname(cur);
    if (!parent || parent === cur) break;
    cur = parent;
  }
  return [driveRoot, ...ancestors, ...userContainers];
}

function isBroadContainer(target) {
  if (!target || typeof target !== 'string') return true;
  const api = process.platform === 'win32' ? path.win32 : path;
  let normalized;
  try {
    normalized = canonicalTarget(target);
  } catch {
    try { normalized = api.resolve(target); } catch { return true; }
  }
  const comp = comparison(normalized);
  const broad = getBroadContainers(normalized);
  return broad.some(item => comparison(api.resolve(item)) === comp);
}

function projectRoot(directory) {
  const requested = absolute(directory);
  const start = fs.realpathSync.native(requested);
  if (!fs.statSync(start).isDirectory()) throw new Error('Choose a project folder.');
  if (protectedPath(requested)) throw protectedWorkspaceError('System and credential folders cannot be opened as agent workspaces.', requested);
  if (protectedPath(start)) throw protectedWorkspaceError('System and credential folders cannot be opened as agent workspaces.', start);
  if (isBroadContainer(requested) || isBroadContainer(start)) {
    throw new Error('System and broad personal folders (like Desktop or home directory) cannot be opened as agent workspaces. Choose a project folder inside it.');
  }
  let current = start;
  while (true) {
    if (markerPresent(current) && !isBroadContainer(current)) return current;
    const parent = path.dirname(current);
    if (parent === current || comparison(current) === comparison(os.homedir()) || isBroadContainer(parent)) break;
    current = parent;
  }
  if (isBroadContainer(start)) throw new Error('Choose a project folder inside this location.');
  return start;
}

function createWorkspaceManager(app) {
  const base = path.join(app.getPath('userData'), 'agent-workspaces');
  fs.mkdirSync(base, { recursive: true });
  function manifestPath(taskId) {
    if (typeof taskId !== 'string' || !/^[\w-]{1,100}$/.test(taskId)) throw new Error('Invalid task ID.');
    return path.join(base, `${taskId}.json`);
  }
  function list(taskId) {
    try {
      const value = JSON.parse(fs.readFileSync(manifestPath(taskId), 'utf8'));
      const existing = Array.isArray(value)
        ? value.filter(item => typeof item === 'string' && fs.existsSync(item) && !protectedPath(item) && !isBroadContainer(item))
        : [];
      if (existing.length) return existing;
    } catch { }
    return [];
  }
  function save(taskId, roots) {
    const target = manifestPath(taskId);
    const temporary = `${target}.tmp`;
    const cleanRoots = [...new Set((Array.isArray(roots) ? roots : []).filter(item => typeof item === 'string' && !protectedPath(item) && !isBroadContainer(item)))];
    fs.writeFileSync(temporary, JSON.stringify(cleanRoots));
    fs.renameSync(temporary, target);
  }
  async function open(taskId, directory, approve) {
    const requested = absolute(directory);
    const real = canonicalTarget(requested);
    if (protectedPath(requested)) throw protectedWorkspaceError('System and credential folders cannot be opened as agent workspaces.', requested);
    if (protectedPath(real)) throw protectedWorkspaceError('System and credential folders cannot be opened as agent workspaces.', real);
    if (isBroadContainer(requested) || isBroadContainer(real)) {
      throw new Error('System and broad personal folders (like Desktop or home directory) cannot be opened as agent workspaces. Choose a project folder inside it.');
    }
    // A project may already be approved through a different spelling or a
    // directory junction. Reuse it by its real target instead of reopening it
    // and rerunning project discovery on every native file permission event.
    for (const existing of list(taskId)) {
      let existingReal;
      try { existingReal = canonicalTarget(existing); } catch { continue; }
      if (protectedPath(existing) || protectedPath(existingReal) || isBroadContainer(existing) || isBroadContainer(existingReal)) continue;
      if (contains(existingReal, real)) return { root: existing, alreadyOpen: true };
    }
    const root = projectRoot(directory);
    if (isBroadContainer(root)) {
      throw new Error('System and broad personal folders (like Desktop or home directory) cannot be opened as agent workspaces. Choose a project folder inside it.');
    }
    if (!await approve(root)) return { root, declined: true };
    save(taskId, [...list(taskId), root]);
    return { root, alreadyOpen: false };
  }
  function assert(taskId, value) {
    const requested = absolute(value);
    const real = canonicalTarget(requested);
    if (protectedPath(requested)) throw protectedWorkspaceError('System and credential folders are unavailable to the agent.', requested);
    if (protectedPath(real)) throw protectedWorkspaceError('System and credential folders are unavailable to the agent.', real);
    const openRoots = list(taskId);
    if (openRoots.some(root => {
      try {
        const realRoot = canonicalTarget(root);
        return !protectedPath(root) && !protectedPath(realRoot) && !isBroadContainer(root) && !isBroadContainer(realRoot) && contains(realRoot, real);
      } catch { return false; }
    })) {
      return requested;
    }
    // Only auto-open if the task has NO open workspaces yet
    if (openRoots.length === 0) {
      const home = os.homedir();
      const safeContainers = [
        path.join(home, 'Desktop'),
        path.join(home, 'Documents'),
        path.join(home, 'Downloads')
      ];
      let matchedContainer = null;
      for (const container of safeContainers) {
        try {
          const realContainer = canonicalTarget(container);
          if (contains(realContainer, real)) {
            matchedContainer = realContainer;
            break;
          }
        } catch { }
      }
      if (matchedContainer && !protectedPath(real) && !isBroadContainer(real)) {
        const api = process.platform === 'win32' ? path.win32 : path;
        const relative = api.relative(comparison(matchedContainer), comparison(real));
        const segments = relative.split(/[\\/]+/).filter(Boolean);
        if (segments.length >= 1) {
          const firstDir = api.join(matchedContainer, segments[0]);
          const isDirectFile = segments.length === 1 && (fs.existsSync(real) ? !fs.statSync(real).isDirectory() : path.extname(real) !== '');
          if (isDirectFile) {
            throw new Error('Path is outside this task’s open workspaces. Files cannot be written directly to the root Desktop or personal folder; create and open a project subfolder instead.');
          }
          const isOrvixRepo = comparison(canonicalTarget(firstDir)) === comparison(canonicalTarget(process.cwd()));
          if (!isOrvixRepo && !protectedPath(firstDir) && !isBroadContainer(firstDir)) {
            if (!fs.existsSync(firstDir)) {
              try { fs.mkdirSync(firstDir, { recursive: true }); } catch {}
            }
            save(taskId, [firstDir]);
            return requested;
          }
        }
      }
    }
    throw new Error('Path is outside this task’s open workspaces. Call open_workspace for its project folder first.');
  }
  function discovery(value) {
    const requested = absolute(value);
    const real = canonicalTarget(requested);
    if (protectedPath(requested)) throw protectedWorkspaceError('System and credential folders are unavailable to the agent.', requested);
    if (protectedPath(real)) throw protectedWorkspaceError('System and credential folders are unavailable to the agent.', real);
    return requested;
  }
  function forget(taskId) { try { fs.unlinkSync(manifestPath(taskId)); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
  return { list, open, assert, discovery, forget };
}

module.exports = {
  createWorkspaceManager,
  canonicalTarget,
  protectedPath,
  protectedComponent,
  isBroadContainer,
  markerPresent,
  projectRoot
};
