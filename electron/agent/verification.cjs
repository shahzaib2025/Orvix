const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { isHiddenPath } = require('./file-policy.cjs');
const { classifyCommandFailure } = require('./error-extractor.cjs');

function shellArg(value, platform = process.platform) {
  const raw = String(value ?? '');
  return platform === 'win32'
    ? `'${raw.replaceAll("'", "''")}'`
    : `'${raw.replaceAll("'", "'\\''")}'`;
}

function resolveOxlintScript() {
  const candidates = [
    path.resolve(__dirname, '../../node_modules/oxlint/bin/oxlint'),
    path.resolve(__dirname, '../node_modules/oxlint/bin/oxlint'),
    path.resolve(process.cwd(), 'node_modules/oxlint/bin/oxlint'),
    path.join(__dirname.replace(/([\\/])app\.asar(?=[\\/]|$)/i, '$1app.asar.unpacked'), 'node_modules/oxlint/bin/oxlint')
  ];
  return candidates.find(c => fs.existsSync(c)) || null;
}

function getOxlintCommand(files, directory) {
  const script = resolveOxlintScript();
  if (!script || !files || files.length === 0) return null;
  const relFiles = files.map(file => shellArg(path.relative(directory, file)));
  return `node ${shellArg(script)} -D correctness --threads=1 ${relFiles.join(' ')}`;
}

const MAX_PROJECTS = 4;
const MAX_CHECKS = 10;
const codeExtensions = new Set([
  '.c', '.cc', '.cpp', '.cs', '.cjs', '.css', '.go', '.h', '.hpp', '.html', '.java', '.js', '.jsx', '.json', '.kt',
  '.gradle', '.kts', '.mjs', '.php', '.py', '.rb', '.rs', '.scss', '.sh', '.sql', '.swift', '.ts', '.tsx', '.vue', '.xml', '.yaml', '.yml',
]);
const projectFiles = new Set([
  'package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb', 'tsconfig.json',
  'Cargo.toml', 'Cargo.lock', 'go.mod', 'go.sum', 'pyproject.toml', 'pytest.ini', 'setup.cfg', 'requirements.txt', 'pom.xml',
  'build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts',
]);

function hasAny(directory, names) { return names.some(name => fs.existsSync(path.join(directory, name))); }
function hasDotnetProject(directory) {
  try { return fs.readdirSync(directory).some(name => /\.(?:sln|slnx|csproj)$/i.test(name)); }
  catch { return false; }
}

function nearestProject(file, roots = []) {
  let directory = path.dirname(path.resolve(file));
  const boundary = roots.map(root => path.resolve(root)).filter(root => {
    const relative = path.relative(root, path.resolve(file));
    return relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
  }).sort((a,b) => b.length-a.length)[0];
  let standalone = null;
  for (let depth = 0; depth < 16; depth++) {
    const basename = path.basename(file).toLowerCase();
    const hasPackage = fs.existsSync(path.join(directory, 'package.json'));
    const hasGo = fs.existsSync(path.join(directory, 'go.mod'));
    const hasRust = fs.existsSync(path.join(directory, 'Cargo.toml'));
    const hasPython = hasAny(directory, ['pyproject.toml', 'pytest.ini', 'setup.cfg', 'requirements.txt']);
    const hasJava = hasAny(directory, ['pom.xml', 'build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts', 'gradlew', 'gradlew.bat']);
    const hasDotnet = hasDotnetProject(directory);
    if (hasPackage || hasGo || hasRust || hasPython || hasJava || (hasDotnet && /\.(?:cs|csproj|sln|slnx)$/i.test(file))) return directory;
    if (projectFiles.has(basename) && directory === path.dirname(path.resolve(file))) return directory;
    if (!standalone && fs.existsSync(path.join(directory, 'index.html'))) standalone = directory;
    if ((standalone && !boundary) || (boundary && path.relative(boundary, directory) === '')) break;
    const parent = path.dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  return standalone ?? (/\.(?:js|cjs|mjs)$/i.test(file) ? path.dirname(path.resolve(file)) : null);
}

function packageChecks(directory) {
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8')); }
  catch { return []; }
  const scripts = manifest?.scripts;
  if (!scripts || typeof scripts !== 'object') return [];
  let runner = typeof manifest.packageManager === 'string' ? manifest.packageManager.split('@')[0] : 'npm';
  if (!['npm', 'pnpm', 'yarn', 'bun'].includes(runner)) runner = 'npm';
  if (runner === 'npm') {
    if (fs.existsSync(path.join(directory, 'pnpm-lock.yaml'))) runner = 'pnpm';
    else if (fs.existsSync(path.join(directory, 'yarn.lock'))) runner = 'yarn';
    else if (fs.existsSync(path.join(directory, 'bun.lock')) || fs.existsSync(path.join(directory, 'bun.lockb'))) runner = 'bun';
  }
  const result = [];
  for (const script of ['typecheck', 'check', 'lint', 'test:unit', 'test', 'build']) {
    if (typeof scripts[script] !== 'string' || !scripts[script].trim()) continue;
    if (script === 'test:unit' && typeof scripts.test === 'string') continue;
    const command = script === 'test' ? (runner === 'bun' ? 'bun run test' : `${runner} test`) : `${runner} run ${script}`;
    result.push({ label: script === 'typecheck' ? 'Type check' : script[0].toUpperCase() + script.slice(1), command, directory });
  }
  return result;
}

function referencedScripts(directory, paths) {
  // HTML/CSS repairs can break a page without changing its JavaScript. Check
  // the scripts that page actually loads, without fetching URLs or executing it.
  const htmlFiles = paths.filter(file => /\.html?$/i.test(file));
  if (paths.some(file => /\.css$/i.test(file))) htmlFiles.push(path.join(directory, 'index.html'));
  const result = new Set();
  const within = (root, file) => { const relative = path.relative(root, file); return relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep); };
  for (const html of new Set(htmlFiles)) {
    try {
      if (fs.statSync(html).size > 2 * 1024 * 1024 || isHiddenPath(html)) continue;
      const realRoot = fs.realpathSync(directory);
      if (!within(realRoot, fs.realpathSync(html))) continue;
      const source = fs.readFileSync(html, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
      // A base URL changes relative resolution; leave that case to the browser.
      if (/<base\b/i.test(source)) continue;
      for (const tag of source.matchAll(/<script\b([^>]*?)>/gi)) {
        try {
          const src = /(?:^|\s)src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(tag[1]);
          if (!src) continue;
          const url = (src[1] ?? src[2] ?? src[3]).trim();
          if (!url || /^(?:[a-z][\w+.-]*:|[\\/]{2})/i.test(url)) continue;
          const pathname = decodeURIComponent(url.split(/[?#]/)[0]);
          const target = path.resolve(pathname.startsWith('/') ? directory : path.dirname(html), pathname.replace(/^\//, ''));
          if (!/\.(?:js|mjs|cjs)$/i.test(target) || !within(directory, target) || isHiddenPath(target)) continue;
          if (!within(realRoot, fs.realpathSync(target)) || !fs.statSync(target).isFile()) continue;
          result.add(target);
          if (result.size >= MAX_CHECKS) return [...result];
        } catch { /* One missing reference must not hide the remaining checks. */ }
      }
    } catch { /* Missing or unsupported HTML/script references need browser checks. */ }
  }
  return [...result];
}

function commandsFor(directory, paths) {
  const extensions = new Set(paths.map(file => path.extname(file).toLowerCase()));
  const basenames = new Set(paths.map(file => path.basename(file).toLowerCase()));
  const checks = packageChecks(directory);
  if (checks.length) return checks;
  const modifiedScripts = paths.filter(file => ['.js', '.cjs', '.mjs'].includes(path.extname(file).toLowerCase()) && fs.existsSync(file));
  // If specific scripts were modified, verify only those modified scripts.
  // If only HTML/CSS was modified, check at most 1 primary referenced script to prevent compulsive check loops.
  const syntaxFiles = [...new Set([
    ...modifiedScripts,
    ...(modifiedScripts.length === 0 ? referencedScripts(directory, paths).slice(0, 1) : [])
  ])].slice(0, MAX_CHECKS);

  const commands = [];
  if (syntaxFiles.length) {
    for (const file of syntaxFiles) {
      const rel = path.relative(directory, file);
      commands.push({
        label: `Syntax check: ${path.basename(file)}`,
        command: `node --check ${shellArg(rel)}`,
        directory
      });
    }

    const oxlintCmd = getOxlintCommand(syntaxFiles, directory);
    if (oxlintCmd) {
      commands.push({
        label: 'Fast Rust correctness check: oxlint',
        command: oxlintCmd,
        directory
      });
    }
  }

  // Automated Web Runtime & Structural Integrity Checks:
  // If an HTML entrypoint exists and frontend files were changed, verify browser execution and DOM structure
  const hasHtml = fs.existsSync(path.join(directory, 'index.html')) || paths.some(f => /\.html?$/i.test(f));
  const touchesFrontend = paths.some(f => /\.(?:html|js|mjs|cjs|css)$/i.test(f));
  if (hasHtml && touchesFrontend) {
    const structRunner = path.resolve(__dirname, 'web-structure-check.cjs');
    commands.push({
      label: 'Structural & asset integrity check',
      command: `node ${shellArg(structRunner)} --dir .`,
      directory
    });

    const smokeRunner = path.resolve(__dirname, 'web-runtime-check.cjs');
    commands.push({
      label: 'Web multi-page runtime & layout audit',
      command: `node ${shellArg(smokeRunner)} --dir .`,
      directory
    });
  }

  // Automated Unit Test Discovery (Node test harness or standalone runner):
  const testCandidates = [
    path.join(directory, 'test.js'),
    path.join(directory, 'tests', 'test.js'),
    path.join(directory, 'test', 'index.js')
  ];
  for (const candidate of testCandidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      const rel = path.relative(directory, candidate);
      commands.push({
        label: `Unit test: ${path.basename(candidate)}`,
        command: `node ${shellArg(rel)}`,
        directory
      });
      break;
    }
  }

  if (commands.length) return commands;
  if (extensions.has('.php')) {
    const phpFiles = paths.filter(file => /\.php$/i.test(file) && fs.existsSync(file)).slice(0, 3);
    if (phpFiles.length) {
      return phpFiles.map(file => {
        const rel = path.relative(directory, file);
        return {
          label: `PHP lint: ${path.basename(file)}`,
          command: `php -l ${shellArg(rel)}`,
          directory
        };
      });
    }
  }
  if ((extensions.has('.go') || basenames.has('go.mod') || basenames.has('go.sum')) && fs.existsSync(path.join(directory, 'go.mod'))) return [{ label: 'Go tests', command: 'go test ./...', directory }];
  if ((extensions.has('.rs') || basenames.has('cargo.toml') || basenames.has('cargo.lock')) && fs.existsSync(path.join(directory, 'Cargo.toml'))) return [{ label: 'Rust tests', command: 'cargo test', directory }];
  if ((extensions.has('.py') || ['pyproject.toml', 'pytest.ini', 'setup.cfg', 'requirements.txt'].some(name => basenames.has(name))) && hasAny(directory, ['pyproject.toml', 'pytest.ini', 'setup.cfg', 'requirements.txt'])) {
    const hasTests = hasAny(directory, ['tests', 'test']);
    if (hasTests) return [{ label: 'Python tests', command: 'python -m pytest -q', directory }];
    return [];
  }
  if ((extensions.has('.java') || basenames.has('pom.xml')) && fs.existsSync(path.join(directory, 'pom.xml'))) return [{ label: 'Java tests', command: 'mvn test -B', directory }];
  if ((extensions.has('.java') || [...basenames].some(name => name.startsWith('build.gradle') || name.startsWith('settings.gradle'))) && hasAny(directory, ['gradlew', 'gradlew.bat', 'build.gradle', 'build.gradle.kts'])) {
    const wrapper = process.platform === 'win32' && fs.existsSync(path.join(directory, 'gradlew.bat')) ? '.\\gradlew.bat test' : './gradlew test';
    return [{ label: 'Gradle tests', command: wrapper, directory }];
  }
  if (extensions.has('.cs') || [...basenames].some(name => /\.(?:sln|slnx|csproj)$/i.test(name))) {
    try {
      const solution = fs.readdirSync(directory).find(file => /\.(sln|slnx)$/i.test(file));
      const project = solution ?? fs.readdirSync(directory).find(file => /\.csproj$/i.test(file));
      if (project) return [{ label: '.NET tests', command: `dotnet test "${project.replaceAll('"', '\\"')}" --nologo`, directory }];
    } catch { /* inaccessible project directory */ }
  }
  return [];
}

function createVerificationPlan(changes, { roots = [] } = {}) {
  const relevant = changes.filter(change => !change.directory && (codeExtensions.has(path.extname(change.path).toLowerCase()) || projectFiles.has(path.basename(change.path).toLowerCase()) || /\.(?:csproj|sln|slnx)$/i.test(change.path)));
  if (!relevant.length) return { checks: [], reason: 'No code or project configuration files changed.' };
  const projects = new Map();
  for (const change of relevant) {
    const root = nearestProject(change.path, roots);
    if (!root) continue;
    if (!projects.has(root)) projects.set(root, []);
    projects.get(root).push(change.path);
  }
  if (projects.size > MAX_PROJECTS) return { checks: [], reason: `Changes span ${projects.size} projects; automatic checks are limited to ${MAX_PROJECTS} projects per task.` };
  const checks = [...projects].flatMap(([root, paths]) => commandsFor(root, paths));
  if (!checks.length) return { checks: [], reason: 'No recognized local verification command was found for the changed project.' };
  if (checks.length > MAX_CHECKS) return { checks: [], reason: `The project exposed more than ${MAX_CHECKS} checks; choose the checks manually with the agent.` };
  return { checks, reason: '' };
}

const fingerprintCache = new WeakMap();
function commandKey(command) {
  const normalized = String(command).trim().replace(/\s+/g, ' ');
  return /^npm(?:\.cmd)? (?:run )?test$/.test(normalized) ? 'npm run test' : normalized;
}
function isIgnoredForFingerprint(filePath) {
  if (!filePath || typeof filePath !== 'string') return false;
  const normalized = filePath.replace(/\\/g, '/');
  return /(?:^|\/)(?:\.orvix-[^/]+|\.test|\.scratch|scratch)\//i.test(normalized);
}

// A rendered-source fingerprint changes only when files that can affect the
// rendered website change. Documentation, preview launchers, screenshots and
// tool caches must not invalidate a fresh visual capture.
function renderedChanges(changes) {
  return (Array.isArray(changes) ? changes : []).filter(item => {
    const file = String(item?.path ?? '').replace(/\\/g, '/');
    if (/(?:^|\/)(?:_shots|shots|screenshots|captures|\.tmp|node_modules|\.git|scratch|\.orvix-[^/]+)(?:\/|$)/i.test(file)) return false;
    return /\.(?:html?|css|js|mjs|jsx|ts|tsx|svg|png|jpe?g|webp|gif|avif|woff2?|ttf|otf|json)$/i.test(file);
  });
}

// Preview and design freshness depend on the website's current bytes, not on
// how an edit was recorded. Hashing before+after would let a change-store
// rebase (same final file) invalidate a fresh visual capture.
function renderedContentFingerprint(changes, changeStore, taskId) {
  const rendered = renderedChanges(changes).filter(item => !isIgnoredForFingerprint(item?.path));
  const captured = changeStore.capture?.(taskId);
  const hash = crypto.createHash('sha256');
  for (const change of rendered) {
    hash.update(`${change.path}\0${change.kind}\0`);
    if (!change.directory) {
      const record = captured?.files?.[change.path];
      let after = '<deleted>';
      if (record && Object.hasOwn(record, 'afterHash')) after = record.afterHash ?? '<deleted>';
      else if (record && Object.hasOwn(record, 'after')) after = record.after
        ? crypto.createHash('sha256').update(Buffer.from(record.after, 'base64')).digest('hex') : '<deleted>';
      else {
        const diff = changeStore.diff(taskId, change.path);
        after = diff.after == null ? '<deleted>' : crypto.createHash('sha256').update(diff.after).digest('hex');
      }
      hash.update(after);
    }
    hash.update('\0');
  }
  return hash.digest('hex');
}

function fingerprint(changes, changeStore, taskId) {
  const meaningfulChanges = Array.isArray(changes) ? changes.filter(c => !isIgnoredForFingerprint(c?.path)) : [];
  const revision = changeStore.fingerprintRevision?.(taskId);
  const signature = JSON.stringify(meaningfulChanges.map(change => [change.path, change.kind, change.directory === true]));
  let cache = fingerprintCache.get(changeStore);
  if (!cache) { cache = new Map(); fingerprintCache.set(changeStore, cache); }
  const previous = cache.get(taskId);
  if (revision !== undefined && previous?.revision === revision && previous.signature === signature) return previous.value;
  const captured = changeStore.capture?.(taskId);
  const hash = crypto.createHash('sha256');
  for (const change of meaningfulChanges) {
    hash.update(`${change.path}\0${change.kind}\0`);
    if (!change.directory) {
      const record = captured?.files?.[change.path];
      if (record && Object.hasOwn(record, 'beforeHash') && Object.hasOwn(record, 'afterHash')) {
        hash.update(record.beforeHash ?? '<created>'); hash.update('\0'); hash.update(record.afterHash ?? '<deleted>'); hash.update('\0');
        continue;
      }
      const diff = record ? { before: record.before === null ? null : Buffer.from(record.before, 'base64').toString('utf8'), after: record.after === null ? null : Buffer.from(record.after, 'base64').toString('utf8') } : changeStore.diff(taskId, change.path);
      hash.update(diff.before ?? '<created>');
      hash.update('\0');
      hash.update(diff.after ?? '<deleted>');
    }
    hash.update('\0');
  }
  const value = hash.digest('hex');
  if (revision !== undefined) cache.set(taskId, { revision, signature, value });
  return value;
}

function summaryText(result) {
  const current = result.checks.filter(check => check.phase !== 'reproduce' && !check.stale && !check.superseded);
  const failures = current.filter(check => check.status === 'failed').length;
  if (result.status === 'passed') return `Verification passed (${current.length} ${current.length === 1 ? 'check' : 'checks'}).`;
  if (result.status === 'failed' && result.blocked) return `Verification blocked (${failures} check${failures === 1 ? '' : 's'} failed; no source repair was attempted).`;
  if (result.status === 'failed') return `Verification failed (${failures} check${failures === 1 ? '' : 's'} failed).`;
  if (result.status === 'not_needed') return 'Verification was not needed because no code files changed.';
  return `Automatic project verification was not run: ${result.reason}`;
}

function summarizeVerification(checks, fallbackReason, changedFiles, currentFingerprint = null) {
  const evidence = checks.map(check => check.phase !== 'reproduce' && currentFingerprint && check.stateFingerprint
    && check.stateFingerprint !== currentFingerprint ? { ...check, stale: true } : check);
  const key = check => `${check.phase}:${check.directory}:${check.command}:${check.label}`;
  const latest = new Map();
  evidence.forEach((check, index) => { if (check.phase !== 'reproduce') latest.set(key(check), index); });
  const annotated = evidence.map((check, index) => check.phase !== 'reproduce' && latest.get(key(check)) !== index
    ? { ...check, superseded: true } : check);
  // A corrected rerun often has a variant label, e.g. "... (cmd form)".
  // Supersede an earlier failed invocation when a later passed check has the
  // same base label, phase and directory but a different label.
  const baseKey = check => `${check.phase}:${check.directory}:${String(check.label ?? '').replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase()}`;
  const passedBase = new Map();
  annotated.forEach((check, index) => {
    if (check.phase === 'reproduce' || check.status !== 'passed' || check.stale || check.superseded) return;
    passedBase.set(baseKey(check), index);
  });
  const corrected = annotated.map((check, index) => {
    if (check.phase === 'reproduce' || check.status !== 'failed' || check.stale || check.superseded) return check;
    if (!['focused', 'typecheck', 'build', 'regression', 'integration', 'delivery'].includes(check.phase)) return check;
    const passedIndex = passedBase.get(baseKey(check));
    if (passedIndex === undefined || passedIndex <= index) return check;
    if (String(check.label) === String(annotated[passedIndex].label)) return check;
    return { ...check, superseded: true };
  });
  const post = corrected.filter(check => check.phase !== 'reproduce' && !check.superseded);
  // A fresh check for the current source is authoritative. Historical stale
  // checks must not turn a final passing verification into "not_run".
  const fresh = post.filter(check => !check.stale);
  const failed = fresh.filter(check => check.status === 'failed');
  if (failed.length) {
    const blocked = failed.every(check => ['environment', 'blocked', 'invocation', 'not_found', 'timeout'].includes(classifyVerificationFailure(check)));
    return {
      status: 'failed',
      reason: blocked
        ? 'Post-change verification is blocked by an invocation/environment issue; source repair is not applicable.'
        : 'At least one post-change check failed.',
      checks: corrected,
      ...(blocked ? { blocked: true } : {}),
    };
  }
  if (fresh.some(check => check.status === 'skipped')) return { status: 'not_run', reason: 'At least one post-change check was skipped.', checks: corrected };
  if (fresh.length && fresh.every(check => check.status === 'passed')) {
    return { status: 'passed', reason: fallbackReason && !corrected.some(check => check.source === 'automatic')
      ? `Agent-selected checks passed. ${fallbackReason}` : '', checks: corrected };
  }
  if (post.some(check => check.stale)) return { status: 'not_run', reason: 'One or more checks ran before the latest file changes and must be rerun.', checks: corrected };
  if (post.length && post.every(check => check.status === 'passed')) {
    return { status: 'passed', reason: fallbackReason && !corrected.some(check => check.source === 'automatic')
      ? `Agent-selected checks passed. ${fallbackReason}` : '', checks: corrected };
  }
  if (annotated.some(check => check.phase === 'reproduce')) {
    return { status: 'not_run', reason: 'A baseline was recorded, but no post-change check ran.', checks: corrected };
  }
  return changedFiles ? { status: 'not_run', reason: fallbackReason || 'No post-change check ran.', checks: corrected }
    : { status: 'not_needed', reason: 'No tracked file edits or checks were recorded.', checks: corrected };
}


let babelParser = null;
let babelAttempted = false;
function getBabelParser() {
  if (babelAttempted) return babelParser;
  babelAttempted = true;
  try { babelParser = require('@babel/parser'); } catch {}
  return babelParser;
}

function checkJsSyntax(raw, fileName = 'script.js') {
  if (typeof raw !== 'string' || !raw.trim()) return { valid: true };

  const babelParser = getBabelParser();
  if (babelParser) {
    try {
      babelParser.parse(raw, {
        sourceType: 'unambiguous',
        errorRecovery: false,
        plugins: [
          'jsx',
          'typescript',
          'decorators-legacy',
          'classProperties',
          'classPrivateProperties',
          'classPrivateMethods',
          'exportDefaultFrom',
          'dynamicImport',
          'nullishCoalescingOperator',
          'optionalChaining'
        ]
      });
      return { valid: true };
    } catch (err) {
      const loc = err.loc ? ` (line ${err.loc.line}, column ${err.loc.column})` : '';
      return { valid: false, error: `${err.message}${loc}` };
    }
  }
  return { valid: true };
}

function checkCssSyntax(raw, fileName = 'style.css') {
  if (typeof raw !== 'string' || !raw.trim()) return { valid: true, issues: [] };

  // Check for unclosed comment
  const openCommentIdx = raw.lastIndexOf('/*');
  const closeCommentIdx = raw.lastIndexOf('*/');
  if (openCommentIdx > closeCommentIdx) {
    const lines = raw.slice(0, openCommentIdx).split(/\r?\n/).length;
    const msg = `Unclosed CSS comment '/*' starting on line ${lines}`;
    return { valid: false, error: msg, issues: [{ line: lines, message: msg }] };
  }

  // Strip comments while preserving line breaks
  const withoutComments = raw.replace(/\/\*[\s\S]*?\*\//g, match => '\n'.repeat((match.match(/\n/g) || []).length));

  const stack = [];
  let line = 1;
  let inString = null;

  for (let i = 0; i < withoutComments.length; i++) {
    const char = withoutComments[i];
    if (char === '\n') { line++; continue; }

    if (inString) {
      if (char === inString && withoutComments[i - 1] !== '\\') inString = null;
      continue;
    }
    if (char === '"' || char === "'") {
      inString = char;
      continue;
    }

    if (char === '{') {
      const prevSlice = withoutComments.slice(Math.max(0, i - 120), i).trim();
      const ruleName = prevSlice.split(/[\r\n;{}]/).pop()?.trim() || 'block';
      stack.push({ rule: ruleName.slice(0, 80), line });
    } else if (char === '}') {
      if (stack.length === 0) {
        const msg = `Unexpected closing brace '}' on line ${line} with no matching opening brace.`;
        return { valid: false, error: msg, issues: [{ line, message: msg }] };
      }
      stack.pop();
    }
  }

  if (stack.length > 0) {
    const unclosed = stack.pop();
    const msg = `Unclosed CSS block '${unclosed.rule}' opened on line ${unclosed.line} was never closed with '}'. This traps all subsequent rules inside this block.`;
    return { valid: false, error: msg, issues: [{ line: unclosed.line, message: msg }] };
  }

  return { valid: true, issues: [] };
}

function checkHtmlSyntax(raw, fileName = 'index.html') {
  if (typeof raw !== 'string' || !raw.trim()) return { valid: true, issues: [] };

  const scriptOpenCount = (raw.match(/<script\b[^>]*>/gi) || []).length;
  const scriptCloseCount = (raw.match(/<\/script>/gi) || []).length;
  if (scriptOpenCount > scriptCloseCount) {
    const msg = `HTML file '${fileName}' has an unclosed <script> tag (${scriptOpenCount} opened, ${scriptCloseCount} closed).`;
    return { valid: false, error: msg, issues: [{ message: msg }] };
  }

  const styleOpenCount = (raw.match(/<style\b[^>]*>/gi) || []).length;
  const styleCloseCount = (raw.match(/<\/style>/gi) || []).length;
  if (styleOpenCount > styleCloseCount) {
    const msg = `HTML file '${fileName}' has an unclosed <style> tag (${styleOpenCount} opened, ${styleCloseCount} closed).`;
    return { valid: false, error: msg, issues: [{ message: msg }] };
  }

  // Check inline style tags
  const styleRegex = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  let styleMatch;
  while ((styleMatch = styleRegex.exec(raw)) !== null) {
    const cssCode = styleMatch[1].trim();
    if (cssCode) {
      const cssCheck = checkCssSyntax(cssCode, fileName);
      if (!cssCheck.valid) {
        return { valid: false, error: `Inline CSS syntax error in '${fileName}': ${cssCheck.error}`, issues: cssCheck.issues };
      }
    }
  }

  // Check inline script tags
  const scriptRegex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let scriptMatch;
  while ((scriptMatch = scriptRegex.exec(raw)) !== null) {
    const attrs = scriptMatch[1] || '';
    const scriptCode = scriptMatch[2].trim();
    if (!scriptCode || /(?:^|\s)src\s*=/i.test(attrs)) continue;

    const typeMatch = /(?:^|\s)type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const scriptType = (typeMatch ? (typeMatch[1] || typeMatch[2] || typeMatch[3]) : '').toLowerCase();

    if (scriptType === 'application/ld+json' || scriptType === 'importmap') {
      try {
        JSON.parse(scriptCode);
      } catch (e) {
        const msg = `Inline JSON syntax error in '${fileName}' (${scriptType}): ${e.message}`;
        return { valid: false, error: msg, issues: [{ message: msg }] };
      }
    } else if (!scriptType || scriptType === 'text/javascript' || scriptType === 'module' || scriptType === 'application/javascript') {
      const jsCheck = checkJsSyntax(scriptCode, fileName);
      if (!jsCheck.valid) {
        const msg = `Inline script syntax error in '${fileName}': ${jsCheck.error}`;
        return { valid: false, error: msg, issues: [{ message: msg }] };
      }
    }
  }

  return { valid: true, issues: [] };
}

function fastSyntaxCheck(filePath, content) {
  if (!filePath || typeof filePath !== 'string') return { valid: true };
  const ext = path.extname(filePath).toLowerCase();
  const raw = content !== undefined ? content : (fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '');
  if (!raw) return { valid: true };

  if (ext === '.json') {
    try {
      JSON.parse(raw);
      return { valid: true };
    } catch (e) {
      return { valid: false, error: e.message };
    }
  }

  if (['.css', '.scss'].includes(ext)) {
    return checkCssSyntax(raw, path.basename(filePath));
  }

  if (['.html', '.htm'].includes(ext)) {
    return checkHtmlSyntax(raw, path.basename(filePath));
  }

  if (['.js', '.cjs', '.mjs', '.jsx', '.ts', '.tsx'].includes(ext)) {
    const jsCheck = checkJsSyntax(raw, path.basename(filePath));
    if (!jsCheck.valid) return jsCheck;

    if (['.js', '.cjs', '.mjs'].includes(ext) && !getBabelParser()) {
      try {
        const { spawnSync } = require('node:child_process');
        const res = spawnSync(process.execPath || 'node', ['--check', filePath], {
          encoding: 'utf8',
          timeout: 4000,
          windowsHide: true,
        });
        if (res.status !== 0 || res.error) {
          const error = (res.stderr || res.stdout || res.error?.message || 'Syntax error detected').trim();
          return { valid: false, error };
        }
      } catch (e) {
        return { valid: false, error: e.message };
      }
    }
  }
  return { valid: true };
}

function isBenignDiscoveryCommand(cmd) {
  if (!cmd || typeof cmd !== 'string') return true;
  const trimmed = cmd.trim().toLowerCase();
  // A discovery command that is piped into a mutation is not benign.
  if (/\b(?:remove-item|stop-process|spps|taskkill|unlink|\.kill\s*\(|\brm\b|\bdel\b)\b/i.test(trimmed)) return false;
  return /^(?:which|where|type|grep|rg|findstr|head|tail|cat|echo|pwd|git\s+status|git\s+diff|git\s+branch|dir|ls|get-childitem|get-itemproperty|get-command|test-path|reg\s+query|winget\s+(?:list|search|show)|get-process|get-ciminstance)\b/i.test(trimmed);
}

function normalizeCommandFamily(cmd) {
  if (!cmd || typeof cmd !== 'string') return '';
  const trimmed = cmd.trim();

  // Match tool/linter/compiler binaries
  const toolMatch = /\b(oxlint|eslint|tsc|prettier|vitest|jest|mocha|pytest|playwright|cypress)\b/i.exec(trimmed);
  if (toolMatch) return `tool:${toolMatch[1].toLowerCase()}`;

  // Match node/runtime <script>
  const nodeMatch = /^(?:node(?:\.exe)?|npx|bun|pnpm\s+exec)\s+(?:--?\w+(?:=[^\s]+)?\s+)*(?:[^\s]*[\\/])?([a-zA-Z0-9_\-.]+\.(?:js|cjs|mjs|ts|tsx))\b/i.exec(trimmed);
  if (nodeMatch) return `script:${nodeMatch[1].toLowerCase()}`;

  // Match package script commands
  const pkgMatch = /^(?:npm|yarn|pnpm|bun)\s+(?:run\s+)?(test|build|check|lint|typecheck)\b/i.exec(trimmed);
  if (pkgMatch) return `pkg:${pkgMatch[1].toLowerCase()}`;

  return commandKey(trimmed);
}

function findUnresolvedCommandFailures(toolOutcomes) {
  if (!Array.isArray(toolOutcomes) || toolOutcomes.length === 0) return [];

  const familyOutcomes = new Map();

  for (const item of toolOutcomes) {
    if (!['shell', 'run_command', 'run_computer_command', 'verify', 'verify_work'].includes(item.name)) continue;
    if (item.cancelled || item.interrupted) continue;
    const cmd = item.command;
    if (!cmd || isBenignDiscoveryCommand(cmd)) continue;

    const family = normalizeCommandFamily(cmd);
    const isSuccess = item.status === 'completed' && (item.exitCode === 0 || item.exitCode === null);
    const kind = item.timedOut ? 'environment' : classifyCommandFailure(`${item.reason ?? ''}\n${item.observedOutput ?? ''}`, item.exitCode, item.command);

    familyOutcomes.set(family, {
      ...item,
      family,
      isSuccess,
      kind
    });
  }

  const unresolved = [];
  for (const latest of familyOutcomes.values()) {
    if (!latest.isSuccess && latest.kind !== 'not_found') {
      unresolved.push(latest);
    }
  }

  return unresolved;
}

// Classify a failed verification check by cause. Environment and blocked
// failures must not force source edits; source failures must.
function classifyVerificationFailure(check) {
  if (check?.phase === 'environment') return 'environment';
  return classifyCommandFailure(`${check?.label ?? ''}\n${check?.output ?? ''}`, check?.exitCode ?? 1, check?.command ?? '');
}

function failedChecksForDelivery(checks) {
  return (Array.isArray(checks) ? checks : [])
    .filter(check => check?.status === 'failed' && !check.stale && !check.superseded);
}

// Only source failures should force code repair. Environment, invocation and
// blocked failures are reported, not "fixed" by editing project files.
function sourceVerificationFailures(checks) {
  return failedChecksForDelivery(checks).filter(check => {
    const kind = classifyVerificationFailure(check);
    return kind !== 'environment' && kind !== 'blocked' && kind !== 'invocation' && kind !== 'not_found' && kind !== 'timeout';
  });
}

// A failed check makes "complete and verified" false. Correct the claim and
// attach the concrete failures so the turn cannot hand off a contradiction.
function correctFailedCompletionClaims(text, checks = []) {
  const failures = failedChecksForDelivery(checks);
  if (!failures.length) return { text: String(text ?? ''), corrected: false, failures: [] };
  let corrected = String(text ?? '');
  const before = corrected;
  corrected = corrected
    .replace(/\b(?:the\s+)?project is complete and verified\b/gi, match => `${/^[A-Z]/.test(match) ? 'The' : 'the'} project is complete, but verification failures remain`)
    .replace(/\b(?:the\s+)?(?:project\s+)?source\s+is\s+complete(?:\s+and\s+manually\s+reviewed)?\b/gi, 'The source is written but unverified')
    .replace(/\b(?:fully\s+)?complete(?:d)?\s+and\s+verified\b/gi, match => `${/^[A-Z]/.test(match) ? 'Complete' : 'complete'} with unresolved verification failures`)
    .replace(/\b(?:the\s+)?(?:design\s+max\s+)?gaps?\s+(?:are\s+)?(?:now\s+)?(?:closed|resolved)(?:\s+and\s+evidenced)?\b/gi, match => `${/^[A-Z]/.test(match) ? 'Verification' : 'verification'} failures remain unresolved`)
    .replace(/\bno source files? (?:need|require)s? (?:fixing|changes?)\b/gi, 'The failed source checks require fixes')
    .replace(/\ball (?:automated )?(?:checks|tests) (?:have )?pass(?:ed)?\b/gi, 'some checks did not pass');
  if (!/### Verification Notice/.test(corrected)) {
    const details = failures.map(check => `- **${check.label}**: ${String(check.output ?? '').slice(0, 300)}`).join('\n');
    corrected = `${corrected}\n\n### Verification Notice\nSome checks did not pass:\n${details}`;
  }
  return { text: corrected, corrected: corrected !== before, failures };
}

module.exports = {
  createVerificationPlan,
  fingerprint,
  summaryText,
  summarizeVerification,
  commandKey,
  fastSyntaxCheck,
  checkJsSyntax,
  checkCssSyntax,
  checkHtmlSyntax,
  isIgnoredForFingerprint,
  renderedChanges,
  renderedContentFingerprint,
  isBenignDiscoveryCommand,
  normalizeCommandFamily,
  findUnresolvedCommandFailures,
  classifyVerificationFailure,
  failedChecksForDelivery,
  sourceVerificationFailures,
  correctFailedCompletionClaims
};
