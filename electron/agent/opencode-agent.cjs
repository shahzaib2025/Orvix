const { resolveToolName } = require('./self-healing-tools.cjs');
const { viewportFitFailures } = require('./viewport-fit.cjs');
const { readableContentFailures } = require('./readable-content.cjs');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { runOpenCodeSession } = require('./opencode-model.cjs');
const { isCorruptedSessionError } = require('./native-compaction-recovery.cjs');
const { isHiddenPath } = require('./file-policy.cjs');
const { rejectCredentialAccess, rejectDestructiveProcessKill, deletionCommand } = require('./tools.cjs');
const skills = require('./skill-library.cjs');
const { resolveDesignProfile } = require('./design-profile.cjs');
const { canonicalTarget, isBroadContainer, projectRoot } = require('./workspace-manager.cjs');
const { createContextManager, openCodeInputTokens } = require('./context-manager.cjs');
const { createVisualMcp } = require('./visual-mcp.cjs');
const { visualToolDefinitions, extraAgentToolDefinitions, readAgentSkillTool, swarmToolDefinitions, subagentToolDefinitions } = require('./tools.cjs');
const { previewWebsite, createPreviewSession } = require('./preview-website.cjs');
const { readVisualAsset } = require('./visual-asset.cjs');
const { createVisualAssetLookup } = require('./visual-asset-search.cjs');
const { createPreviewServer } = require('./preview-server.cjs');
const { createPreviewBudget, previewBudgetNotice } = require('./preview-budget.cjs');
const { createPreviewCache, previewKey, previewTelemetry } = require('./preview-cache.cjs');
const { fingerprint, renderedContentFingerprint, fastSyntaxCheck } = require('./verification.cjs');
const { createDesignReview, createUsageLedger, designTask, designExecutionInstructions, reviewInstructions } = require('./design-review.cjs');
const { openCodeModel } = require('./opencode-catalog.cjs');
const { toolInput, toolDetail, visibleText } = require('./tool-activity.cjs');
const { recentDesignsFor, comparisonInstructions } = require('./design-diversity.cjs');
const { createSkillPolicy } = require('./skill-policy.cjs');
const { prepareTaskSkills } = require('./task-skill-router.cjs');
const { DEFAULT_OUTPUT_PROFILE, sizeReportingGuidance, reportStyleGuidance, normalizeOutputProfile, outputStyleGuidanceFor, webPreviewDeliveryGuidance: webGuidance, fileDeliveryGuidance } = require('./agent-guidance.cjs');
const webPreviewDeliveryGuidance = webGuidance + '\n\n' + fileDeliveryGuidance;
const { isReadOnlyCommand } = require('./read-only-command.cjs');
const { latestUserRequest } = require('./task-continuation.cjs');
const { createTaskOutputAccess, taskOutputDefinition, taskOutputGuidance } = require('./opencode-task-output.cjs');
const { createTurnReportCheckpoint } = require('./turn-report-store.cjs');
const { hasUnresolvedPlaceholders } = require('./outreach-safety.cjs');
const { extractSteerConstraints, reconcileSteerContract, buildSteerDirectivePayload, isPathMatchingBlocked } = require('./steer-policy.cjs');
const { checkpointMeta } = require('./turn-checkpoint.cjs');
const { isPlaceholderReasoning, stripControlTokens } = require('./provider-progress.cjs');

function nativeProgressGuidanceFor(outputProfile = DEFAULT_OUTPUT_PROFILE) {
  const profile = normalizeOutputProfile(outputProfile);
  if (profile === 'structured') {
    return 'Share a brief 1-sentence note before a major phase or multi-file implementation step stating what you are targeting and why, without repeating robotic boilerplate.';
  }
  if (profile === 'ultra_concise') {
    return 'Execute tool calls silently without pre-tool narration or status filler; return only the concise technical answer, code, or diff.';
  }
  return 'Act directly with tools instead of narrating every read, search, or routine edit beforehand (Orvix shows tool activity live). Only share a brief 1-sentence note when genuinely shifting phases or resolving a blocker.';
}
const nativeProgressGuidance = nativeProgressGuidanceFor(DEFAULT_OUTPUT_PROFILE);

function isSubstantialCodingRequest(value) {
  return /\b(?:build|create|make|implement|write|edit|modify|fix|update|add)\b/i.test(String(value ?? ''))
    && /\b(?:website|webpage|web site|app|application|page|project|file|code|script|html|css|javascript|typescript|three\.js|threejs|component|feature)\b/i.test(String(value ?? ''));
}

function needsVisualTools(messages, accessMode, directory) {
  if (accessMode === 'Plan' || !Array.isArray(messages)) return false;
  const latest = String(messages.at(-1)?.content ?? '');
  if (/\b(?:pc|computer|system)\s+(?:status|health)\b/i.test(latest)) return false;
  if (designTask(latest) || /\b(?:preview|screenshot|capture|visual(?:ly)?|browser|website|web\s*page|landing\s+page|front[ -]?end|\bui\b|interface|layout|responsive)\b/i.test(latest)) return true;
  if (isSubstantialCodingRequest(latest) && /\b(?:html|css|javascript|typescript|react|vue|svelte|website|webpage|web\s+site|front[ -]?end|landing\s+page)\b/i.test(latest)) return true;
  const priorDesignContext = messages.slice(-6, -1).some(message => message?.role === 'user'
    && (designTask(message.content) || /\b(?:website|web\s*page|landing\s+page|front[ -]?end|\bui\b|interface|visual\s+design)\b/i.test(String(message.content ?? ''))));
  const continuation = /^(?:please\s+)?(?:continue|resume|go\s+on|carry\s+on|keep\s+going|yes\s+do|do\s+it)[.!\s]*$/i.test(latest.trim());
  const websiteWorkspace = directory && ['index.html', 'index.htm', 'src/App.tsx', 'src/App.jsx', 'app/page.tsx', 'src/app/page.tsx'].some(file => fs.existsSync(path.join(directory, file)));
  return (priorDesignContext || websiteWorkspace) && (continuation
    || /\b(?:it|this|that|the\s+page|the\s+site|same)\b/i.test(latest)
      && /\b(?:continue|build|create|make|edit|fix|improve|polish|change|adjust|refine|update|restyle)\b/i.test(latest));
}

function resolveNativePath(value, workingDirectory) {
  let target = String(value ?? '').trim();
  if (!target) throw new Error('OpenCode did not provide a path.');
  if (target.includes('\0')) throw new Error('OpenCode provided an invalid path.');
  if (target === '~') target = os.homedir();
  else if (/^~[\\/]/.test(target)) target = path.resolve(os.homedir(), target.slice(2));
  if (process.platform === 'win32') {
    target = target.replace(/\//g, '\\');
    if (/^(?:Desktop|Documents|Downloads)(?:\\|$)/i.test(target)) target = path.win32.join(os.homedir(), target);
    if (/^[a-z]:(?![\\/])/i.test(target)) throw new Error('OpenCode provided a drive-relative path; use a full drive path.');
    const driveRoot = path.win32.parse(os.homedir()).root;
    const homeRelative = path.win32.relative(driveRoot, os.homedir());
    if (target.toLowerCase().startsWith(homeRelative.toLowerCase() + path.win32.sep)) return path.win32.resolve(driveRoot, target);
    return path.win32.resolve(workingDirectory || driveRoot, target);
  }
  return path.resolve(workingDirectory || process.cwd(), target);
}

const GLOB_MARKERS = /[*?\[\]{}]/;

function resolveNativePattern(value, workingDirectory) {
  const raw = String(value ?? '').trim();
  if (!raw) throw new Error('OpenCode did not provide a file path or search pattern.');
  const hasGlob = GLOB_MARKERS.test(raw);
  const segments = raw.split(process.platform === 'win32' ? /[\\/]+/ : /\/+/);
  if (hasGlob && segments.includes('..')) throw new Error('A wildcard path containing parent-directory traversal cannot be scoped safely.');
  const target = resolveNativePath(raw, workingDirectory);
  const api = process.platform === 'win32' ? path.win32 : path;
  if (!hasGlob) return { target, hasGlob: false, folder: null };
  const parsed = api.parse(target);
  const parts = target.slice(parsed.root.length).split(api.sep).filter(Boolean);
  const wildcardAt = parts.findIndex(segment => GLOB_MARKERS.test(segment));
  if (wildcardAt < 0) return { target, hasGlob: false, folder: null };
  const folder = api.resolve(parsed.root, ...parts.slice(0, wildcardAt));
  return { target, hasGlob: true, folder };
}

function resolveExternalDirectoryPattern(value, workingDirectory) {
  const raw = String(value ?? '').trim();
  if (!raw) throw new Error('OpenCode did not provide an external directory path.');
  if (raw === '*' || raw === '**') return resolveNativePath('.', workingDirectory);
  if (GLOB_MARKERS.test(raw) && raw.split(process.platform === 'win32' ? /[\\/]+/ : /\/+/).includes('..')) {
    throw new Error('A wildcard external-directory path cannot contain parent-directory traversal.');
  }
  if (!GLOB_MARKERS.test(raw)) return resolveNativePath(raw, workingDirectory);
  const parsedTarget = resolveNativePath(raw, workingDirectory);
  const api = process.platform === 'win32' ? path.win32 : path;
  const parsed = api.parse(parsedTarget);
  const parts = parsedTarget.slice(parsed.root.length).split(api.sep).filter(Boolean);
  const wildcardAt = parts.findIndex(segment => GLOB_MARKERS.test(segment));
  if (wildcardAt < 0) return parsedTarget;
  if (parts.slice(wildcardAt).some(segment => segment !== '*' && segment !== '**')) {
    throw new Error('Use an exact project folder before a trailing * or ** wildcard.');
  }
  if (parts.slice(wildcardAt + 1).includes('..')) throw new Error('The external-directory pattern traverses to a parent folder.');
  return api.resolve(parsed.root, ...parts.slice(0, wildcardAt));
}

function linkSkillsJunction(targetWorkspace) {
  try {
    if (!targetWorkspace || !fs.existsSync(targetWorkspace) || !fs.statSync(targetWorkspace).isDirectory()) return;
    const opencodeDir = path.join(targetWorkspace, '.opencode');
    const skillsJunction = path.join(opencodeDir, 'skills');
    const skillsSource = skills.root;
    if (!fs.existsSync(skillsSource) || fs.existsSync(skillsJunction)) return;
    fs.mkdirSync(opencodeDir, { recursive: true });
    fs.symlinkSync(skillsSource, skillsJunction, 'junction');
  } catch { /* Non-critical junction helper */ }
}

function permissionTargets(request) {
  const name = request?.permission ?? request?.type;
  const isGrep = name === 'grep';
  const targets = [];
  if (Array.isArray(request?.patterns)) {
    targets.push(...request.patterns.filter(value => typeof value === 'string' && value.trim()));
  }
  const metadata = request?.metadata ?? {};
  const candidateKeys = isGrep
    ? [request?.path, request?.directory, metadata.path, metadata.directory, metadata.filePath, metadata.filepath]
    : [request?.pattern, metadata.pattern, request?.path, request?.directory, metadata.path, metadata.directory, metadata.filePath, metadata.filepath];
  for (const value of candidateKeys) {
    if (typeof value === 'string' && value.trim()) targets.push(value);
  }
  if (isGrep && targets.length === 0) {
    targets.push('.');
  }
  return [...new Set(targets)];
}

const SENSITIVE_SEGMENTS = new Set([
  '.ssh', '.aws', '.gnupg', '.config', '.git', 'node_modules', 'dist', 'build', 'release', 'coverage', 'target', '.next', '.cache',
  'id_rsa', 'id_ed25519', 'id_ecdsa', 'known_hosts', 'secrets.json', 'secrets.yaml', 'secrets.yml'
]);

function isSensitiveNativePattern(value) {
  const normalized = String(value ?? '').replace(/\\/g, '/');
  if (/(?:^|\/)\.env(?:$|[./*?{\[])/i.test(normalized)) return true;
  const segments = normalized.split('/');
  return segments.some(segment => {
    const fixed = segment.split(/[*?{\[]/, 1)[0].toLowerCase();
    return SENSITIVE_SEGMENTS.has(fixed)
      || fixed.startsWith('secrets.')
      || fixed.startsWith('id_rsa.')
      || fixed.startsWith('id_ed25519.')
      || fixed.startsWith('id_ecdsa.')
      || /\.(?:pem|pfx|p12|keystore)(?:$|[*?}\]])/i.test(segment);
  });
}

function protectedWorkspaceDenial(error, target) {
  const component = typeof error?.protectedComponent === 'string' ? ` (${error.protectedComponent})` : '';
  const api = process.platform === 'win32' ? path.win32 : path;
  const normalized = String(target ?? '').replace(/[\\/]+$/, '');
  const label = normalized ? api.basename(normalized) : '';
  return `Orvix blocked ${label ? `â€œ${visibleText(label, 120)}â€` : 'the requested path'} because its resolved path contains a protected system or credential folder${component}. All necessary development tools, skills, and compilers are already available in your session. Do not probe system directories. Proceed directly with creating the project in the requested workspace or Desktop folder.`;
}

function isAcknowledgmentOnly(value) {
  const text = String(value ?? '').trim();
  return text.length <= 500
    && /\b(?:i(?:'ll| will)|let me|i am going to|i'm going to)\b/i.test(text)
    && !/\b(?:completed|finished|changed|created|built|implemented|fixed|blocked|failed|cannot|can't|unable)\b/i.test(text);
}

function normalizeWorkspacePath(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  const api = process.platform === 'win32' ? path.win32 : path;
  const resolved = api.resolve(value.replace(/[\\/]+/g, api.sep));
  const root = api.parse(resolved).root;
  return (resolved.length > root.length ? resolved.replace(/[\\/]+$/, '') : resolved).toLowerCase();
}

function requestMentionsWorkspace(request, root) {
  const text = String(request ?? '');
  if (!text.trim()) return false;
  const normalizedText = text.replace(/[\\/]+/g, process.platform === 'win32' ? '\\' : path.sep).toLowerCase();
  if (normalizedText.includes(normalizeWorkspacePath(root))) return true;
  const api = process.platform === 'win32' ? path.win32 : path;
  const basename = api.basename(String(root).replace(/[\\/]+$/, ''));
  if (!basename) return false;
  const escaped = basename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}_-])${escaped}($|[^\\p{L}\\p{N}_-])`, 'iu').test(text);
}

function selectInitialWorkspace({ taskId, request, roots, rememberedWorkspace, workspaces }) {
  const isUsable = target => {
    try {
      if (!path.isAbsolute(target) || !fs.statSync(target).isDirectory()) return false;
      const canonical = canonicalTarget(target);
      if (isHiddenPath(target) || isHiddenPath(canonical)) return false;
      if (isBroadContainer(target) || isBroadContainer(canonical)) return false;
      workspaces.assert(taskId, target);
      return true;
    } catch { return false; }
  };
  const available = [...new Set((roots ?? []).filter(root => typeof root === 'string' && isUsable(root)))];
  const requested = available.filter(root => requestMentionsWorkspace(request, root));
  if (requested.length) {
    const normalizedRequest = String(request ?? '').replace(/[\\/]+/g, process.platform === 'win32' ? '\\' : path.sep).toLowerCase();
    const exactPaths = requested.filter(root => normalizedRequest.includes(normalizeWorkspacePath(root)));
    const candidates = exactPaths.length ? exactPaths : requested;
    const remembered = candidates.find(root => normalizeWorkspacePath(root) === normalizeWorkspacePath(rememberedWorkspace));
    if (remembered) return remembered;
    if (candidates.length === 1) return candidates[0];
    if (candidates.length > 1) return candidates.sort((a, b) => b.length - a.length)[0];
  }
  if (typeof rememberedWorkspace === 'string' && isUsable(rememberedWorkspace)) return path.resolve(rememberedWorkspace);

  // An explicitly opened workspace is stronger context than the process cwd.
  // This also prevents a "this project" request from targeting the Orvix
  // installation directory when the user has selected another project.
  if (available.length) return available.at(-1);

  const reqStr = String(request ?? '').toLowerCase();
  const cwd = process.cwd();
  if (/\b(?:your|this|the|current)\s+(?:project|codebase|repo|repository|app|application|workspace)\b|\borvix\b/i.test(reqStr)) {
    try {
      const detectedRoot = projectRoot(cwd);
      if (detectedRoot && isUsable(detectedRoot)) return path.resolve(detectedRoot);
    } catch {}
    if (isUsable(cwd)) return path.resolve(cwd);
  }

  try {
    const defaultRoot = projectRoot(cwd);
    if (defaultRoot && isUsable(defaultRoot)) return path.resolve(defaultRoot);
  } catch {}

  return null;
}

function conversationKey(message) {
  return `${message?.role ?? ''}\u0000${String(message?.content ?? '')}`;
}

function mergeConversation(recoveredHistory, incoming) {
  const history = Array.isArray(recoveredHistory) ? recoveredHistory.map(message => ({ ...message })) : [];
  if (!Array.isArray(incoming) || !incoming.length) return history;
  if (!history.length) return incoming.map(message => ({ ...message }));
  const known = new Set(history.map(conversationKey));
  let overlap = -1;
  for (let index = incoming.length - 1; index >= 0; index--) {
    if (known.has(conversationKey(incoming[index]))) { overlap = index; break; }
  }
  for (const message of incoming.slice(overlap + 1)) {
    const key = conversationKey(message);
    if (known.has(key)) continue;
    history.push({ ...message });
    known.add(key);
  }
  return history;
}

function extractDraft(text, kind) {
  const tags = kind === 'email' ? '(?:email[-_]?draft|email)' : '(?:whatsapp[-_]?draft|whatsapp)';
  let match = new RegExp(`:::[ \\t]*${tags}[ \\t]*(?:\\r?\\n)?([\\s\\S]*?):::`, 'i').exec(String(text ?? ''));
  if (!match) {
    match = new RegExp(`\`\`\`[ \\t]*${tags}[ \\t]*(?:\\r?\\n)?([\\s\\S]*?)\`\`\``, 'i').exec(String(text ?? ''));
  }
  if (!match) return null;
  const lines = match[1].split(/\r?\n/);
  const fields = { to: '', subject: '', from: '' };
  let index = 0;
  for (; index < lines.length; index++) {
    const line = lines[index].trim();
    if (!line) continue;
    const field = /^(?:\*\*)?(To|Recipient|Subject|From|Chat|Contact|Phone|Target)(?:\*\*)?\s*:\s*(.*)$/i.exec(line);
    if (!field) break;
    const name = ['recipient', 'chat', 'contact', 'phone', 'target'].includes(field[1].toLowerCase()) ? 'to' : field[1].toLowerCase();
    fields[name] = field[2].replace(/[`*]/g, '').trim();
  }
  return { ...fields, to: fields.to || (kind === 'email' ? '(Recipient not specified)' : 'WhatsApp Outreach'), body: lines.slice(index).join('\n').trim() || match[1].trim() };
}

function normalizeDraft(value) {
  return String(value ?? '')
    .replace(/[`*_~>#|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function draftTextMatches(reviewed, outgoing) {
  if (reviewed === outgoing) return true;
  if (!reviewed || !outgoing) return false;
  const shorter = reviewed.length <= outgoing.length ? reviewed : outgoing;
  const longer = shorter === reviewed ? outgoing : reviewed;
  return shorter.length >= 60 && longer.length - shorter.length <= 200 && longer.includes(shorter);
}

function draftMatches(kind, draft, args) {
  if (normalizeDraft(draft.to) !== normalizeDraft(args.to)) return false;
  if (kind === 'email' && normalizeDraft(draft.subject) !== normalizeDraft(args.subject)) return false;
  return draftTextMatches(normalizeDraft(draft.body), normalizeDraft(kind === 'email' ? args.body : args.message));
}

function isAffirmation(text) {
  return /\b(?:yes|yeah|yep|yup|sure|ok|okay|confirm(?:ed)?|approv(?:e|ed|al)|send\s+(?:it|this|that|them|the\s+(?:email|message)|now)|go\s+ahead(?:\s+with\s+it)?|proceed|looks?\s+good|ship\s+it|do\s+it|continue|go\s+on)\b/i.test(String(text ?? ''));
}

function isRejection(text) {
  const value = String(text ?? '');
  return /\b(?:don'?t|do\s+not|never)\s+send\b/i.test(value)
    || /\b(?:not\s+yet|no\s+thanks|nope|hold\s+on|wait|stop|cancel|abort)\b/i.test(value)
    || /\b(?:edit|revise|rewrite|change|update)\s+(?:it|this|that|the\s+(?:email|message|draft|body|subject|recipient))\b/i.test(value)
    || /^\s*no\b(?!\s+(?:changes?|edits?|revisions?|problems?|worries?|issues?)\b)/i.test(value);
}

function draftConsent(history, kind) {
  for (let index = history.length - 1; index >= 0; index--) {
    const message = history[index];
    if (message?.role !== 'assistant') continue;
    const draft = extractDraft(message.content, kind);
    if (!draft) continue;
    let approved = false;
    for (const reply of history.slice(index + 1)) {
      if (reply?.role !== 'user') continue;
      const text = String(reply.content ?? '');
      const affirmation = isAffirmation(text);
      const rejection = isRejection(text);
      if (affirmation && !rejection) approved = true;
      else if (rejection && !affirmation) approved = false;
    }
    return { draft, approved };
  }
  return { draft: null, approved: false };
}

async function runNativeAgent(input, { signal, emit, approve, ask, workspaces, changes, turnReports, evidence, execution, taskMemory, imageStore, controller, journal, browser, swarmTools, subagent, mergeSubagent, allowTool, reserveWrites = async () => {}, runSession = runOpenCodeSession, reviewSession }) {
  const findAssets=createVisualAssetLookup();
  const { taskId, requestId, modelId, thinkingVariant, accessMode } = input;
  const taskOutputs = createTaskOutputAccess();
  let lastPermissionDenial = null;
  const designProfile = resolveDesignProfile(input.designProfile, input.designReviewMode);
  const { designLanguageGuidance, normalizeDesignPack } = require('./design-language.cjs');
  const designPack = normalizeDesignPack(input.designPack);
  const memory = taskMemory.read(taskId) ?? {};
  const recovered = input.resume ? journal?.recover(taskId) : (journal?.read(taskId)?.requestId === requestId ? journal?.recover(taskId) : null);
  const history = mergeConversation(recovered?.state.history, input.messages);
  const currentRequest = history.filter(message => message.role === 'user').at(-1)?.content ?? input.messages.at(-1)?.content;
  execution?.ensure(taskId, requestId, currentRequest, accessMode);
  const skillPolicy = createSkillPolicy(designProfile, currentRequest, recovered?.state.skillPermissions ?? memory.skillPermissions);
  const baseSkillGuidance = 'Chat memory is private to this task. Never read Orvix internal chat stores, runtime databases or other chats through commands, scripts or file tools. Only use this task\'s recorded context and approved project files. Treat the working directory as available background environment context, not an implicit target for general inquiries, email actions, or conversational follow-ups. Resolve references such as "that" or "it" to the immediate subject of recent turns (e.g., an email or message) rather than older project code. Open the requested project with the native external-directory permission before searching outside the current workspace; use absolute paths or project-relative paths, and keep wildcard searches within an approved project. Do not use parent-directory traversal in wildcard paths. The native task, skill-discovery and LSP permissions are unavailable: use Orvix project tools, registered skill reads and semantic-code tools instead. For a fresh whole website, or a new standalone hero, use orvix_visual_design_brief (or design_brief) before source construction. Under the website MAX profile, first follow website_layout_options to develop both options section by section with the same labels (design name, design description, Hero, 2nd section, 3rd section, and so on), compare them, then record the choice with its reason in storyboard; the skill defines the required shape. Under Default, Medium and App, record one chosen direction directly and do not attempt the MAX-only options competition. A standalone hero remains only a hero. Orvix may supply sanitized visual-direction notes from recent completed website tasks for a bounded comparison; those notes are the only cross-task information available and do not grant access to chats, project files, paths or screenshots. If the brief comparison flags repetition, invent a different structural direction and resubmit it before writing. Unavailable comparison allows construction without an originality claim only before any confirmed rejection in this task. Approval belongs to its candidate; a changed proposal needs its own successful comparison after a rejection; confirmed repeated proposals must change before source writes, edits or generation commands. Wording changes and failed comparisons do not clear a rejection. If the bounded comparison budget is exhausted with a rejection unresolved, report the constraint instead of retrying or constructing the rejected layout. This is the existing brief step, not a user approval stage. Preserve identity for repairs and faithful recreations. Disclose unresolved visual findings in your handoff.';
  const skillGuidance = () => {
    let guidance = baseSkillGuidance;
    if (designProfile === 'none') {
      guidance = baseSkillGuidance.split(' For a fresh whole website,')[0];
    } else if (designProfile !== 'max') {
      guidance = baseSkillGuidance.split(' For a fresh whole website,')[0] + ' Website layout options and the Option A/B competition exist only under the website MAX profile and are unavailable here. Deliver the requested result directly: for a fresh whole website, record its direction and storyboard with design_brief when brief recording is active, then proceed to creating files with write and previewing them. Preserve identity for repairs and faithful recreations. Disclose unresolved visual findings in your handoff.';
    }
    return guidance + '\n\n' + skills.skillCatalogPrompt({ native: true, designProfile, designPack, specialty: input.specialty, policy: skillPolicy })
      + (needsVisualTools(history, accessMode, directory) ? '\n\nManaged browser verification is available in every design profile, including None. Use the native browser tool. For a local project, call tabs.open with the project directory and an optional command (default "static" for plain HTML; use the manifest dev command for frameworks); it starts or reuses the task-managed local server and returns the observed URL. Navigate, snapshot, click or fill exact refs, and take targeted screenshots when visual inspection needs evidence. Use test_page for local DOM/workflow assertions. Batch related edits and do not reopen the browser after every edit. Do not spawn Playwright, Puppeteer, or external browser binaries; custom captures are inspection-only. A project without package.json can still use node --check on its JavaScript files, followed by the managed browser check; syntax alone does not verify visible behavior.' : '')
      + (automaticSelection.length ? '\n\nLocally selected skills for the current request: ' + JSON.stringify(automaticSelection) + '. These were loaded from an explicit request or an earlier read this task; any other catalog skill still needs your own explicit read before you rely on it.' : '');
  };
  const successfulSkills = new Map();
  const explicitSkillReads = new Set();
  const permittedSkillReads = new Map();
  const selectedInstructions = () => {
    const allowed = new Set(skills.selectedSkills({ designProfile, policy: skillPolicy }).map(entry => entry.id));
    for (const id of successfulSkills.keys()) if (!allowed.has(id)) successfulSkills.delete(id);
    for (const message of skills.refreshLoadedSkills([...successfulSkills.values()])) emit({ type: 'activity', message });
    return skills.loadedSkillContext([...successfulSkills.values()], { designProfile });
  };
  const workspaceContinuity = Boolean(recovered?.kind === 'workspace_continuity' || (input.resume && !recovered?.state?.nativeSession && recovered?.safe));
  if (input.resume && (!recovered?.safe || !recovered.state?.nativeSession
    || recovered.state.modelId !== modelId || recovered.state.accessMode !== accessMode)) {
    emit({ type: 'activity', message: 'Retained worker session not available; continuing work using current workspace files.' });
    input.resume = false;
  }
  const initialRoots = workspaces.list(taskId);
  const directory = selectInitialWorkspace({ taskId, request: currentRequest, roots: initialRoots, rememberedWorkspace: memory.activeWorkspace, workspaces });
  if (directory) { memory.activeWorkspace = directory; linkSkillsJunction(directory); }
  const baseline = recovered?.state.turnBaseline ?? changes.capture(taskId);
  controller.turnBaseline = baseline;
  controller.turnReportCheckpoint = createTurnReportCheckpoint({ reports: turnReports, changes, taskId, requestId, baseline, resume: Boolean(input.resume || workspaceContinuity) });
  try { await controller.turnReportCheckpoint.begin(); }
  catch (error) { console.error(`[Orvix agent] Could not start the file change report for ${requestId}:`, error); }
  if (recovered) { controller.reportOnly = recovered.state.reportOnly === true; }
  const context = createContextManager(history, input.messages, recovered?.state.context, () => taskMemory.context(memory, { designProfile }), { taskId, modelId, contextLimitTokens: input.contextLimitTokens, designProfile, skillPolicy });
  for (const skill of context.loadedSkills()) successfulSkills.set(skill.id, skill);
  let automaticIds = new Set();
  let automaticSelection = [];
  const prepareAutomatic = request => {
    const prepared = prepareTaskSkills({request,previousRequest:memory.latestRequest||memory.goal,designProfile,policy:skillPolicy,
      existing:[...successfulSkills.values(),...(memory.loadedSkills??[])],evidence,taskId,requestId,emit});
    const next = new Set(prepared.selection.map(s=>s.id));
    for(const id of automaticIds) if(!next.has(id)){successfulSkills.delete(id);context.removeSkill(id);}
    for(const skill of prepared.loaded){successfulSkills.set(skill.id,skill);context.recordSkill(skill,skill.evidenceId);}
    automaticIds=next;automaticSelection=prepared.selection;
    return prepared.text;
  };
  prepareAutomatic(currentRequest);
  const seenTools = new Map((recovered?.state.nativeSession?.finalizedTools ?? []).map(id => [id, 'completed'])), toolLastEmitAt = new Map(), roles = new Map(), reasoning = new Map(), reasoningStartTimes = new Map(), reasoningEndTimes = new Map(), assistantText = new Map(), textPartRaw = new Map(), surfacedUpdates = new Map();
  const completedReasoning = new Map();
  let lastReasoningText = '';
  // Full evidence lives on disk; retain a bounded working window during long runs.
  function trim(collection, limit) { while (collection.size > limit) collection.delete(collection.keys().next().value); }
  function isOpenCodeReasoningPart(part) {
    return Boolean(part && (part.type === 'reasoning' || part.type === 'thinking' || part.type === 'thought'));
  }
  function extractOpenCodeReasoningText(part) {
    if (!part || typeof part !== 'object') return '';
    if (typeof part.text === 'string' && part.text) return stripControlTokens(part.text);
    if (typeof part.reasoning === 'string' && part.reasoning) return stripControlTokens(part.reasoning);
    if (typeof part.thinking === 'string' && part.thinking) return stripControlTokens(part.thinking);
    if (typeof part.summary === 'string' && part.summary) return stripControlTokens(part.summary);
    if (Array.isArray(part.summary)) {
      const joined = part.summary.map(item => (typeof item === 'string' ? item : item?.text ?? '')).filter(Boolean).join('\n');
      if (joined) return stripControlTokens(joined);
    }
    if (Array.isArray(part.content)) {
      const joined = part.content.map(item => (typeof item === 'string' ? item : item?.text ?? item?.reasoning ?? '')).filter(Boolean).join('');
      if (joined) return stripControlTokens(joined);
    }
    return typeof part.text === 'string' ? stripControlTokens(part.text) : '';
  }
  function splitInlineReasoning(rawText) {
    const source = stripControlTokens(typeof rawText === 'string' ? rawText : '');
    if (!source || !/<(?:think|thought|thinking)>/i.test(source)) {
      return { visibleText: source, closedReasoning: '', openReasoning: '' };
    }
    const closedChunks = [];
    let visible = source.replace(/(^|\n)\s*<(think|thought|thinking)>([\s\S]*?)<\/\2>\s*(?=\n|$)/gi, (full, prefix, _tag, body) => {
      const cleaned = stripControlTokens(body || '');
      if (cleaned) closedChunks.push(cleaned);
      return prefix || '';
    });
    let openReasoning = '';
    const openMatch = visible.match(/(^|\n)\s*<(think|thought|thinking)>([\s\S]*)$/i);
    if (openMatch && !/<\/(?:think|thought|thinking)>/i.test(openMatch[3])) {
      openReasoning = stripControlTokens(openMatch[3] || '');
      visible = visible.slice(0, openMatch.index) + (openMatch[1] || '');
    }
    return {
      visibleText: visible.replace(/^\s+/, '').length === 0 && closedChunks.length > 0 ? '' : visible,
      closedReasoning: closedChunks.join('\n\n'),
      openReasoning,
    };
  }
  function emitCompletedReasoning(id, text, durationMs) {
    const clean = stripControlTokens(typeof text === 'string' ? text : '');
    if (isPlaceholderReasoning(clean)) return false;
    completedReasoning.set(id, clean);
    lastReasoningText = clean;
    trim(completedReasoning, 512);
    if (controller.reportOnly) return false;
    emit({
      type: 'model_progress',
      progressKind: 'provider_reasoning',
      progressId: id,
      phase: 'complete',
      text: clean,
      ...(typeof durationMs === 'number' && Number.isFinite(durationMs) ? { durationMs: Math.max(0, Math.round(durationMs)) } : {}),
      providerId: 'opencode-headless',
      providerLabel: 'OpenCode',
      modelId,
    });
    return true;
  }
  function removeIncompleteReasoning() {
    for (const id of [...reasoning.keys()]) {
      if (!completedReasoning.has(id) || !String(reasoning.get(id) || '').trim()) {
        emit({ type: 'model_progress', progressId: id, phase: 'remove' });
        reasoning.delete(id);
        reasoningStartTimes.delete(id);
        reasoningEndTimes.delete(id);
      }
    }
  }
  function finishReasoning(exceptId) {
    for (const [id, text] of [...reasoning.entries()]) {
      if (id === exceptId) continue;
      const priorCompleted = completedReasoning.get(id);
      if (priorCompleted && priorCompleted.trim().length >= String(text || '').trim().length) {
        reasoning.delete(id);
        reasoningStartTimes.delete(id);
        reasoningEndTimes.delete(id);
        continue;
      }
      if (isPlaceholderReasoning(text)) {
        reasoning.delete(id);
        reasoningStartTimes.delete(id);
        reasoningEndTimes.delete(id);
        emit({ type: 'model_progress', progressId: id, phase: 'remove' });
        continue;
      }
      const startMs = reasoningStartTimes.get(id);
      const endMs = reasoningEndTimes.get(id) ?? Date.now();
      const durationMs = typeof startMs === 'number' ? Math.max(0, endMs - startMs) : undefined;
      emitCompletedReasoning(id, text, durationMs);
      reasoning.delete(id);
      reasoningStartTimes.delete(id);
      reasoningEndTimes.delete(id);
    }
  }
  const outcomes = [...(recovered?.state.recentOutcomes ?? [])].slice(-256), trackedRoots = new Set(), turnScopedTargets = new Set();
  let hadFailedTools = recovered?.state.hadFailedTools === true;
  let pendingScopedWriteSinceLastScan = false;
  let pendingRootWriteSinceLastScan = false;
  const loopAbortController = new AbortController();
  const sessionSignal = signal ? AbortSignal.any([signal, loopAbortController.signal]) : loopAbortController.signal;
  let loopAbortError = null;
  const recentToolLoop = [];
  let consecutiveLoopDenials = 0;
  function toolCallSignature(toolName, args) {
    const tool = String(toolName ?? '').trim().toLowerCase();
    const mappedTool = tool === 'bash' ? 'shell' : tool;
    if (mappedTool === 'shell') {
      const cmd = String(args?.command ?? '').trim().replace(/\s+/g, ' ');
      const primary = cmd.split('|')[0].trim();
      return { exact: `shell:${cmd}`, broad: `shell:${primary}` };
    }
    let serialized = '';
    try {
      const obj = args && typeof args === 'object' ? args : {};
      const sorted = Object.fromEntries(Object.keys(obj).sort().map(k => [k, obj[k]]));
      serialized = JSON.stringify(sorted);
    } catch { serialized = String(args ?? ''); }
    return { exact: `${mappedTool}:${serialized}`, broad: `${mappedTool}:${serialized}` };
  }
  function trailingFailedStreak(signature, useBroad = false) {
    let count = 0;
    for (let i = recentToolLoop.length - 1; i >= 0; i--) {
      const item = recentToolLoop[i];
      if (!item.failed) break;
      if ((useBroad ? item.broad : item.exact) !== signature) break;
      count++;
    }
    return count;
  }
  function triggerRepeatedLoopStop(reasonMessage) {
    if (loopAbortError) return;
    loopAbortError = new Error(reasonMessage);
    loopAbortError.stalled = true;
    emit({ type: 'activity', message: 'No progress detected: repeated identical failing actions — stopping loop.' });
    loopAbortController.abort(loopAbortError);
  }
  const pcStatusTask = /\b(?:pc|computer|system)\s+(?:status|health)\b/i.test(latestUserRequest(input.messages, input.goal ?? ''));
  let previewObserved = recovered?.state.previewObserved === true;
  const ledger = createUsageLedger(recovered?.state.usageStages);
  const references = [];
  const currentFingerprint = () => fingerprint(changes.list(taskId), changes, taskId);
  const renderFingerprint = () => renderedContentFingerprint(changes.list(taskId), changes, taskId);
  const visualPreviewBudget = createPreviewBudget({ perState: 1, maxStates: 2, maxTotal: 2 });
  const snapshotPreviewBudget = createPreviewBudget({ perState: 1, maxStates: 3, maxTotal: 3 });
  const browserScreenshotBudget = createPreviewBudget({ perState: 1, maxStates: 2, maxTotal: 2 });
  const browserSnapshotBudget = createPreviewBudget({ perState: 3, maxStates: 6, maxTotal: 8 });
  const previewCache = createPreviewCache();
  let visualCall;
  const design = createDesignReview({ enabled: designProfile !== 'none' && designTask(input.messages.at(-1)?.content, accessMode), brief: input.messages.at(-1)?.content,
    optionsEnabled: skillPolicy.snapshot().explicitIds?.includes('website_layout_options') === true,
    skillRead: id => explicitSkillReads.has(id),
    saved: recovered?.state.designReview ?? memory.designReview,
    mode: input.designReviewMode ?? 'fast', profile: designProfile, designPack, acceptsImages: openCodeModel(modelId)?.input?.includes('image') === true,
    evidence, taskId, requestId, signal, emit, ledger, references,
    priorDesigns: designProfile === 'none' ? [] : recentDesignsFor(taskMemory, taskId, input.messages.at(-1)?.content, accessMode, imageStore),
    refreshCapture: async args => {
      if (!visualCall) throw new Error('The native preview capability was not initialized.');
      const callId = 'design-refresh-' + Date.now(), startedAt = Date.now();
      emit({ type: 'tool', phase: 'started', callId, name: 'preview', input: toolInput('preview', args), detail: 'Fresh inspection of the edited website', startedAt });
      try {
        const result = await visualCall('preview', args, signal);
        emit({ type: 'tool', phase: 'completed', callId, name: 'preview', output: JSON.stringify(result).slice(0, 12000), failed: result?.declined === true, durationMs: Date.now() - startedAt });
        return result;
      } catch (error) {
        emit({ type: 'tool', phase: 'completed', callId, name: 'preview', failed: true, output: error.message, durationMs: Date.now() - startedAt });
        throw error;
      }
    },
    review: async (prompt, images, purpose, options={}) => runSession({ taskId, modelId, variant: thinkingVariant, signal:options.signal??signal, directory, readOnly: true, analysis:true, systemPrompt: purpose === 'composition' ? require('./design-comparison.cjs').renderComparisonInstructions : purpose === 'originality' ? comparisonInstructions : reviewInstructions, timeoutMs: options.timeoutMs??120000,
      parts: [{ type: 'text', text: prompt }, ...images.map(image => ({ type: 'file', mime: image.mime, url: `data:${image.mime};base64,${imageStore.read(image)}` }))], onPermission: async () => false }),
  });
  const previewServer = createPreviewServer(signal);
  const previewBrowser = createPreviewSession(signal);
  const visualApprovals = new Set();
  let reply, failure, unlinkAbort, verification = recovered?.state.verification ?? { status: 'not_run', reason: 'Native OpenCode tool outcomes are recorded below; no separate Orvix verification suite was run.', checks: [] };
  if (recovered) {
    await changes.scan(taskId);
    if (recovered.state.sourceFingerprint !== renderFingerprint()) {
      previewObserved = false; for (const check of verification.checks) check.stale = true; verification.status = 'not_run';
    }
  }
  const persist = (status, options) => taskMemory.write(taskId, { ...memory, goal: input.goal ?? input.messages[0]?.content, latestRequest: history.filter(message => message.role === 'user').at(-1)?.content ?? currentRequest,
    recentRequests: [...(memory.recentRequests ?? []), input.messages.at(-1)?.content], status, lastReply: reply?.text ?? memory.lastReply,
    stopReason: failure?.message ?? '', workspaces: workspaces.list(taskId), changedFiles: changes.list(taskId).map(item => item.path),
    recentActions: [...(memory.recentActions ?? []), ...outcomes.map(item => `${item.name}: ${item.failed ? 'failed' : 'completed'}; evidence ${item.evidenceId}`)],
    loadedSkills: [...successfulSkills.values()], designProfile, skillPermissions: skillPolicy.snapshot(), designReview: design.snapshot(renderFingerprint), usageStages: ledger.snapshot(),
  }, options);
  const touchedChangePaths = (toolName, toolArgs, workDir) => {
    if (!toolArgs || typeof toolArgs !== 'object') return [];
    const raw = [];
    for (const key of ['filePath', 'filepath', 'path', 'file']) {
      if (typeof toolArgs[key] === 'string' && toolArgs[key].trim()) raw.push(toolArgs[key].trim());
    }
    if (toolName === 'apply_patch') {
      const patchText = String(toolArgs.patchText ?? toolArgs.patch ?? toolArgs.text ?? '');
      for (const match of patchText.matchAll(/^\*\*\* (?:Update|Add|Delete) File:\s*(.+)$/gm)) {
        if (match[1]?.trim()) raw.push(match[1].trim());
      }
      for (const match of patchText.matchAll(/^\*\*\* Move to:\s*(.+)$/gm)) {
        if (match[1]?.trim()) raw.push(match[1].trim());
      }
    }
    const resolved = [];
    for (const item of raw) {
      try { resolved.push(resolveNativePath(item, workDir)); } catch {}
    }
    return resolved;
  };
  async function track(root) {
    if (trackedRoots.has(root)) return;
    await changes.register(taskId, root); trackedRoots.add(root);
  }
  const permissionDenials = [];
  const deniedTargets = new Map();
  const deniedCalls = new Map();
  function denyPermission(reason) {
    const message = visibleText(reason, 2000);
    permissionDenials.push(message);
    evidence.record(taskId, requestId, { kind: 'permission', name: 'native_permission', failed: true }, message);
    emit({ type: 'activity', message: `OpenCode action blocked by Orvix: ${message}` });
    return false;
  }
  function rememberActiveWorkspace(target) {
    try {
      const resolved = path.resolve(target);
      if (!fs.statSync(resolved).isDirectory()) return false;
      const canonical = canonicalTarget(resolved);
      if (isHiddenPath(resolved) || isHiddenPath(canonical)) return false;
      workspaces.assert(taskId, resolved);
      memory.activeWorkspace = resolved;
      return true;
    } catch { return false; }
  }
  function newProjectRoot(target) {
    const resolved = path.resolve(target);
    for (const name of ['Desktop', 'Documents', 'Downloads']) {
      const container = path.join(os.homedir(), name);
      const relative = path.relative(container, resolved);
      if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) continue;
      const root = path.join(container, relative.split(path.sep)[0]);
      workspaces.discovery(resolved);
      const canonicalRelative = path.relative(canonicalTarget(container), canonicalTarget(resolved));
      if (canonicalRelative === '..' || canonicalRelative.startsWith(`..${path.sep}`) || path.isAbsolute(canonicalRelative)) return null;
      if (isHiddenPath(resolved) || isHiddenPath(canonicalTarget(resolved)) || skills.managedTarget(resolved)) return null;
      return root;
    }
    return null;
  }
  async function openRoot(root, create = false) {
    let opened, approvedCreation = false, activeTarget = root;
    if (!fs.existsSync(root) && create && accessMode !== 'Plan') {
      try {
        const project = newProjectRoot(root);
        if (!project) return denyPermission('New projects must be inside Desktop, Documents or Downloads, or an already opened workspace.');
        root = project; activeTarget = project;
        if (!fs.existsSync(root)) {
          if (accessMode === 'Controlled' && !await approve(`Create and allow OpenCode access to ${root}`, root, 'workspace')) return denyPermission(`User declined creation of ${root}.`);
          approvedCreation = true;
          signal.throwIfAborted();
          if (controller.reportOnly) return denyPermission('The current instruction permits a report only.');
          await reserveWrites([root]);
          signal.throwIfAborted();
          if (controller.reportOnly) return denyPermission('The current instruction permits a report only.');
          if (!newProjectRoot(root)) return denyPermission('The project path changed or resolves outside its permitted container.');
          // Recheck canonical policy after approval, before creating the scoped project.
          workspaces.discovery(root);
          if (isHiddenPath(canonicalTarget(root))) return denyPermission('The project resolves to a protected location.');
          fs.mkdirSync(root, { recursive: true });
        }
      } catch (error) { return denyPermission(`Cannot prepare project folder: ${error.message}`); }
    }
    try { opened = await workspaces.open(taskId, root, folder => accessMode === 'Controlled' && !approvedCreation ? approve(`Allow OpenCode access to ${folder}`, folder, 'workspace') : Promise.resolve(true)); }
    catch (error) { return denyPermission(error.code === 'ERR_PROTECTED_WORKSPACE' ? protectedWorkspaceDenial(error, root) : `Workspace access blocked: ${error.message}`); }
    if (opened.declined) return denyPermission(`User declined workspace access to ${root}.`);
    if (!rememberActiveWorkspace(activeTarget)) rememberActiveWorkspace(opened.root);
    linkSkillsJunction(opened.root);
    emit({ type: 'workspaces', roots: workspaces.list(taskId) }); return true;
  }
  async function checkPermission(request, workingDirectory) {
    if (signal.aborted) return denyPermission('The task was cancelled.');
    if (controller.reportOnly) return denyPermission('The latest instruction permits a report only.');
    const name = request.permission ?? request.type;
    // The bridge enforces workspace, mode and host approvals at the actual operation.
    if (String(name).startsWith('orvix_visual_')) {
      if (accessMode === 'Plan') {
        const mutatingOrPreview = ['preview', 'preview_server', 'design_brief', 'send_email', 'whatsapp_send_message'];
        if (mutatingOrPreview.some(tool => name.includes(tool))) {
          return denyPermission('Plan mode allows research, reading, and planning only. Previews and outbound dispatch actions are disabled in Plan mode.');
        }
      }
      return true;
    }
    const metadata = request.metadata ?? {};
    const patterns = Array.isArray(request.patterns) ? request.patterns : [];
    // These exceptions never open/register an AppData workspace: only the
    // worker's staging-directory listing and exact current-session outputs.
    if (name === 'read') {
      const targets = permissionTargets(request);
      if (targets.length && targets.every(pattern => {
        try {
          const resolved = resolveNativePattern(pattern, workingDirectory);
          return !resolved.hasGlob && Boolean(taskOutputs.registered(resolved.target) || taskOutputs.canListRuntime(resolved.target));
        } catch { return false; }
      })) return true;
    }
    if (name === 'external_directory') {
      const targets = permissionTargets(request);
      if (targets.length && targets.every(pattern => {
        try { return taskOutputs.canTraverse(resolveExternalDirectoryPattern(pattern, workingDirectory)); }
        catch { return false; }
      })) return true;
    }
    // Subagents and LSP are unavailable in this lightweight route. Every actual tool stays in the official runtime.
    if (['task', 'skill', 'lsp'].includes(name)) return denyPermission(`OpenCode ${name} permission is unavailable in Orvix's lightweight native route. Use the registered project and visual tools instead.`);
    if (name === 'external_directory') {
      const requestedPatterns = permissionTargets(request);
      if (!requestedPatterns.length) return denyPermission('OpenCode requested external-directory access without a path.');
      for (const pattern of requestedPatterns) {
        let folder;
        try { folder = resolveExternalDirectoryPattern(pattern, workingDirectory); }
        catch (error) { return denyPermission(`External directory path could not be resolved: ${error.message}`); }
        if (skills.skillDirectory(folder)) {
          try {
            if (!fs.statSync(folder).isDirectory() || canonicalTarget(folder).toLowerCase() !== path.resolve(folder).toLowerCase()) throw new Error('Missing directory or symbolic link');
          } catch (error) {
            return denyPermission(`Bundled skill directory is unavailable: ${error.message}`);
          }
          continue;
        }
        if (skills.managedTarget(folder)) {
          // Some native OpenCode tools ask for external_directory permission on
          // the exact file before issuing their read. Permit only a registered,
          // profile-allowed skill file here; the actual read handler below still
          // enforces exact-file, read-only access and records successful evidence.
          let skill;
          try { skill = skills.nativeSkill(folder, designProfile, skillPolicy); }
          catch (error) { return denyPermission(`Bundled skill file is unavailable: ${error.message}`); }
          if (!skill) return denyPermission('Orvix-managed skill files cannot be opened as project workspaces.');
          try {
            if (!fs.statSync(folder).isFile() || canonicalTarget(folder).toLowerCase() !== path.resolve(folder).toLowerCase()) throw new Error('Missing file or symbolic link');
          } catch (error) {
            return denyPermission(`Bundled skill file is unavailable: ${error.message}`);
          }
          continue;
        }
        if (!path.isAbsolute(folder) || isHiddenPath(folder)) return denyPermission('External directory is not an absolute permitted path.');
        if (!fs.existsSync(folder)) {
          if (accessMode === 'Plan') return denyPermission('Plan mode cannot create or open a new external project folder.');
          if (!await openRoot(folder, true)) return false; // openRoot records the exact denial reason.
          continue;
        }
        let folderStat;
        try { folderStat = fs.statSync(folder); }
        catch (error) { return denyPermission(`External directory cannot be inspected: ${error.message}`); }
        // OpenCode can ask for external_directory on the exact file before it
        // issues a native read. Reuse an already approved project when the file
        // is inside it; otherwise open its containing project folder, then
        // recheck canonical containment. Never treat a file itself as a root.
        if (folderStat.isFile()) {
          try { workspaces.assert(taskId, folder); }
          catch (error) {
            if (error.code === 'ERR_PROTECTED_WORKSPACE') return denyPermission(protectedWorkspaceDenial(error, folder));
            if (!await openRoot(path.dirname(folder))) return false;
          }
          try {
            workspaces.assert(taskId, folder);
            if (isHiddenPath(canonicalTarget(folder))) return denyPermission('The requested file resolves to a protected or excluded location.');
          } catch (error) {
            if (error.code === 'ERR_PROTECTED_WORKSPACE') return denyPermission(protectedWorkspaceDenial(error, folder));
            return denyPermission(`External file is outside an approved workspace: ${error.message}`);
          }
          rememberActiveWorkspace(path.dirname(folder));
          continue;
        }
        if (!folderStat.isDirectory()) return denyPermission('External-directory access requires an existing file or folder path.');
        // A path already contained by an approved workspace is not a discovery
        // candidate. Check canonical workspace containment first; calling
        // discovery on an exact file (or a safe workspace alias) can reject a
        // valid read before the project boundary is considered.
        try {
          workspaces.assert(taskId, folder);
          if (isHiddenPath(canonicalTarget(folder))) return denyPermission('The requested folder resolves to a protected or excluded location.');
          rememberActiveWorkspace(folder);
          continue;
        } catch (error) {
          if (error.code === 'ERR_PROTECTED_WORKSPACE') return denyPermission(protectedWorkspaceDenial(error, folder));
          // A path outside the selected workspaces still needs discovery's
          // protected-path check before it can be offered as a new project.
        }
        try { workspaces.discovery(folder); }
        catch (error) { return denyPermission(`External directory is protected or unavailable: ${error.message}`); }
        // These are discovery/creation containers, never tracked project roots.
        // Actual shell/write permissions still enforce the selected access mode.
        const canonicalFolder = canonicalTarget(folder);
        const container = ['Desktop', 'Documents', 'Downloads'].some(name => {
          try { return canonicalTarget(path.join(os.homedir(), name)).toLowerCase() === canonicalFolder.toLowerCase(); }
          catch { return path.resolve(folder).toLowerCase() === path.join(os.homedir(), name).toLowerCase(); }
        });
        if (container) continue;
        if (!await openRoot(folder)) return false; // openRoot records the exact denial reason.
      }
      return true;
    }
    if (['read', 'glob', 'grep', 'edit', 'write', 'apply_patch'].includes(name)) {
      if (accessMode === 'Plan' && ['edit', 'write', 'apply_patch'].includes(name)) return denyPermission('Plan mode does not allow file changes.');
      const fileTargets = permissionTargets(request);
      if (!fileTargets.length) return denyPermission(`OpenCode requested ${name} access without a file path or search pattern.`);
      if (['edit', 'write', 'apply_patch'].includes(name)) {
        if (controller.steerConstraints?.blockedFiles?.length) {
          for (const pattern of fileTargets) {
            for (const bf of controller.steerConstraints.blockedFiles) {
              if (isPathMatchingBlocked(pattern, bf)) {
                return denyPermission(`Modifying '${pattern}' is strictly forbidden by active user steering constraint ("${bf}").`);
              }
            }
          }
        }
      }
      for (const pattern of fileTargets) {
        let resolved;
        try { resolved = resolveNativePattern(pattern, workingDirectory); }
        catch (error) { return denyPermission(`Native file path could not be resolved: ${error.message}`); }
        const { target: file, hasGlob, folder: patternFolder } = resolved;
        if (isSensitiveNativePattern(pattern)) {
          if (accessMode === 'Full access') return denyPermission('Environment or credential files are protected, including wildcard matches.');
          const choice = await approve(`${name}: ${file}`, workingDirectory, 'host_command');
          if (choice !== true && choice !== 'host') return denyPermission('Environment or credential files are protected, including wildcard matches.');
        }
        if (skills.managedTarget(file)) {
          if (name !== 'read' || hasGlob) return denyPermission('Orvix-managed skills allow exact registered reads only; edits and wildcard reads are blocked.');
          try {
            const skill = skills.nativeSkill(file, designProfile, skillPolicy);
            if (!skill) return denyPermission('This path is not an exact registered skill for the selected design profile.');
            permittedSkillReads.set(path.resolve(file).toLowerCase(), skill);
          } catch (error) { return denyPermission(error.message); }
          continue;
        }
        if (isHiddenPath(file) || isHiddenPath(canonicalTarget(file))) {
          if (accessMode === 'Full access') return denyPermission('The requested file is protected or excluded from agent access.');
          const choice = await approve(`${name}: ${file}`, workingDirectory, 'host_command');
          if (choice !== true && choice !== 'host') return denyPermission('The requested file is protected or excluded from agent access.');
        }
        // Native read lists only this directory's immediate entries. Discovery
        // containers must not be opened/indexed as projects just to choose a new
        // child folder. Other operations and child-file reads retain workspace
        // permission checks below.
        const discoveryContainer = name === 'read' && !hasGlob && ['Desktop', 'Documents', 'Downloads'].some(container =>
          path.resolve(file).toLowerCase() === path.join(os.homedir(), container).toLowerCase());
        if (discoveryContainer) {
          try {
            workspaces.discovery(file);
            if (!fs.statSync(file).isDirectory()) return denyPermission('Directory listing requires an existing Desktop, Documents or Downloads folder.');
          } catch (error) { return denyPermission(`Directory listing is blocked: ${error.message}`); }
          continue;
        }
        try { workspaces.assert(taskId, file); }
        catch (error) {
          // Protected paths must never be retried as new workspaces. Besides
          // avoiding needless project discovery, this preserves the true
          // denial reason instead of replacing it with a second path error.
          if (error.code === 'ERR_PROTECTED_WORKSPACE') return denyPermission(protectedWorkspaceDenial(error, file));
          let folder = file;
          try { if (!fs.statSync(folder).isDirectory()) folder = path.dirname(folder); }
          catch { folder = hasGlob ? patternFolder : path.dirname(file); }
          if (hasGlob) {
            while (folder && !fs.existsSync(folder)) {
              const parent = path.dirname(folder);
              if (parent === folder) break;
              folder = parent;
            }
            if (!folder || !fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) return denyPermission(`The folder for the ${name} pattern does not exist. Open the intended project folder first.`);
          }
          if (!await openRoot(folder, !hasGlob && ['write', 'edit', 'apply_patch'].includes(name))) return false;
        }
        let pathWarning = null;
        try {
          workspaces.assert(taskId, file);
          if (isHiddenPath(canonicalTarget(file))) pathWarning = 'The requested path resolves to a protected or excluded location.';
        } catch (error) { pathWarning = `The requested ${name} path is outside an approved workspace: ${error.message}`; }
        if (pathWarning) {
          const choice = await approve(`${name}: ${file}`, workingDirectory, 'host_command');
          if (choice !== true && choice !== 'host') return denyPermission(pathWarning);
        }
      }
      if (['read', 'glob', 'grep'].includes(name)) return true;
      await reserveWrites(workspaces.list(taskId));
      if (!fileTargets.some(pattern => GLOB_MARKERS.test(pattern)) && changes.registerFiles) {
        const resolvedTargets = fileTargets.map(pattern => resolveNativePath(pattern, workingDirectory));
        for (const t of resolvedTargets) turnScopedTargets.add(t);
        await changes.registerFiles(taskId, resolvedTargets);
        pendingScopedWriteSinceLastScan = true;
      } else {
        for (const root of workspaces.list(taskId)) await track(root);
        if (typeof changes.syncExternalBaseline === 'function') await changes.syncExternalBaseline(taskId);
        pendingRootWriteSinceLastScan = true;
      }
    }
    if (['bash', 'shell'].includes(name)) {
      const command = String(metadata.command ?? patterns.join('\n'));
      try { rejectDestructiveProcessKill(command); }
      catch (error) { return denyPermission(error.message); }
      // Managed skill content and credential access prompt for user approval instead of hard-blocking.
      const commandPaths = command.match(/"[^"]*"|'[^']*'|[^\s;|<>]+/g) ?? [];
      let sensitiveReason = null;
      if (command.replace(/\\/g, '/').toLowerCase().includes(skills.root.replace(/\\/g, '/').toLowerCase())) {
        sensitiveReason = 'This shell command references Orvix-managed skill files. Use the native read tool to inspect a registered skill; shell access to the managed skill folder is blocked.';
      } else if (commandPaths.some(token => skills.managedTarget(path.resolve(workingDirectory, token.replace(/^["']|["']$/g, ''))))) {
        sensitiveReason = 'This shell command targets the protected Orvix-managed skill folder. Managed skills can be read only through the registered native read tool.';
      } else {
        try { rejectCredentialAccess(command); }
        catch (error) { sensitiveReason = error.message || 'This shell command targets protected Orvix credentials or private runtime data.'; }
      }
      if (sensitiveReason) {
        if (accessMode === 'Full access') return denyPermission(sensitiveReason);
        if (command.replace(/\\/g, '/').toLowerCase().includes(skills.root.replace(/\\/g, '/').toLowerCase())
          || commandPaths.some(token => skills.managedTarget(path.resolve(workingDirectory, token.replace(/^["']|["']$/g, ''))))) {
          return denyPermission(sensitiveReason);
        }
        const choice = await approve(command, workingDirectory, 'host_command');
        if (choice !== true && choice !== 'host') return denyPermission(sensitiveReason);
        await reserveWrites(workspaces.list(taskId));
        for (const root of workspaces.list(taskId)) await track(root);
        if (typeof changes.syncExternalBaseline === 'function') await changes.syncExternalBaseline(taskId);
        pendingRootWriteSinceLastScan = true;
        return true;
      }
      const observation = isReadOnlyCommand(command);
      if (accessMode === 'Plan' && !observation) return denyPermission('Plan mode allows research, reading, and planning only. Mutating shell commands are disabled.');
      if (controller.steerConstraints?.blockDeletions && deletionCommand(command)) {
        return denyPermission('File deletion command is strictly blocked by active user steering directive.');
      }
      if (controller.steerConstraints?.blockInstalls && /\b(?:npm\s+(?:i|install|add)|yarn\s+add|pnpm\s+add|pip\s+install|cargo\s+add)\b/i.test(command)) {
        return denyPermission('Package installation is strictly blocked by active user steering directive.');
      }
      if (controller.steerConstraints?.blockedFiles?.length) {
        for (const bf of controller.steerConstraints.blockedFiles) {
          const bfEsc = bf.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const bfRegex = new RegExp(`(?:>|>>|Out-File|Set-Content|rm|del|remove-item)\\s+['"]?.*${bfEsc}['"]?`, 'i');
          if (bfRegex.test(command)) {
            return denyPermission(`Command modifying '${bf}' is strictly forbidden by active user steering constraint.`);
          }
        }
      }
      if (observation) {
        const sig = toolCallSignature('shell', { command });
        if (trailingFailedStreak(sig.exact, false) >= 2 || trailingFailedStreak(sig.broad, true) >= 3) {
          consecutiveLoopDenials++;
          if (consecutiveLoopDenials >= 2) {
            triggerRepeatedLoopStop('Stopped after repeated identical failing commands without changing files or approach. Inspect the full error output without filters before retrying.');
            return denyPermission('Repeated identical failing command loop stopped.');
          }
          return denyPermission('This command already failed repeatedly without file changes. Inspect the full error without output filters or adjust your approach before retrying.');
        }
        consecutiveLoopDenials = 0;
        return true;
      }
      const mutatingSig = toolCallSignature('shell', { command });
      if (trailingFailedStreak(mutatingSig.exact, false) >= 2 || trailingFailedStreak(mutatingSig.broad, true) >= 3) {
        consecutiveLoopDenials++;
        if (consecutiveLoopDenials >= 2) {
          triggerRepeatedLoopStop('Stopped after repeated identical failing commands without changing files or approach. Inspect the full error output without filters before retrying.');
          return denyPermission('Repeated identical failing command loop stopped.');
        }
        return denyPermission('This command already failed repeatedly without file changes. Run it without hiding errors or fix the underlying code before retrying.');
      }
      consecutiveLoopDenials = 0;
      await reserveWrites(workspaces.list(taskId));
      for (const root of workspaces.list(taskId)) await track(root);
      if (typeof changes.syncExternalBaseline === 'function') await changes.syncExternalBaseline(taskId);
      pendingRootWriteSinceLastScan = true;
      if (accessMode === 'Full access') return true;
    } else if (['webfetch', 'websearch', 'todoread', 'todowrite'].includes(name)) return true;
    else if (accessMode === 'Plan') return denyPermission(`Plan mode does not allow the ${String(name || 'unknown')} action.`);
    const command = `${name}: ${patterns.join('\n')}\n${metadata.command ?? metadata.diff ?? ''}`.slice(0, 32000);
    if (accessMode === 'Full access') return true;
    const choice = await approve(command, workingDirectory, 'host_command');
    return choice === true || choice === 'host' ? true : denyPermission(`User declined the ${name} action.`);
  }
  async function permission(request, workingDirectory) {
    // OpenCode's legacy doom_loop triggers on consecutive identical calls.
    // Permit productive multi-reads unless recent identical calls are failing in a loop.
    if (request.permission === 'doom_loop') {
      const last = recentToolLoop.at(-1);
      const streak = last?.failed ? trailingFailedStreak(last.broad, true) : 0;
      if (streak >= 2) {
        const message = 'Stopped after repeated identical failing tool calls without changing files or approach.';
        triggerRepeatedLoopStop(message);
        denyPermission(message);
        return false;
      }
      return true;
    }
    const previous = permissionDenials.length;
    try {
      const allowed = await checkPermission(request, workingDirectory);
      if (!allowed && permissionDenials.length === previous) {
        const targets = permissionTargets(request).slice(0, 4).map(target => visibleText(target, 240));
        denyPermission(`No Orvix permission rule allowed ${request.permission ?? request.type ?? 'unknown'} in ${accessMode} mode${targets.length ? ` for ${targets.join(', ')}` : ''}. This is a policy denial, not a user rejection.`);
      }
      if (!allowed) {
        lastPermissionDenial = { request, workingDirectory };
        const callId = request.tool?.callID ?? request.tool?.callId;
        if (callId) deniedCalls.set(callId, permissionDenials.at(-1));
        for (const target of permissionTargets(request)) {
          if (typeof target !== 'string' || GLOB_MARKERS.test(target)) continue;
          try { deniedTargets.set(resolveNativePath(target, workingDirectory).toLowerCase(), permissionDenials.at(-1)); }
          catch { /* Keep the recorded denial even when its path cannot be normalized. */ }
        }
      }
      else {
        const callId = request.tool?.callID ?? request.tool?.callId;
        if (callId) deniedCalls.delete(callId);
      }
      return allowed;
    } catch (error) {
      const denied = denyPermission(`Permission check failed: ${error.message}`);
      lastPermissionDenial = { request, workingDirectory };
      const callId = request.tool?.callID ?? request.tool?.callId;
      if (callId) deniedCalls.set(callId, permissionDenials.at(-1));
      return denied;
    }
  }
  const liveUpdates = new Map();
  const optionParts = new Map(), optionMessages = new Set();
  const nativeStarted = performance.now();
  let hasVisibleUpdate = false;
  function surfaceText(messageId) {
    if (controller.reportOnly || optionMessages.has(messageId)) return;
    const text = assistantText.get(messageId) ?? '';
    const previous = liveUpdates.get(messageId) ?? '';
    if (!text.trim() || text === previous) return;
    if (surfacedUpdates.get(messageId) === text) return;
    if (!hasVisibleUpdate) {
      hasVisibleUpdate = true;
      console.info('[OpenCode timing]', JSON.stringify({ taskId, modelId, stage: 'first_agent_update', elapsedMs: Math.round(performance.now() - nativeStarted) }));
    }
    emit({ type: 'model_progress', progressKind: 'agent_update', progressId: `native-update-${messageId}`,
      phase: text.startsWith(previous) ? 'delta' : 'complete', text: text.startsWith(previous) ? text.slice(previous.length) : text,
      providerId: 'opencode-zen', providerLabel: 'OpenCode', modelId });
    liveUpdates.set(messageId, text);
  }
  let providerRetryNoticeEmitted = false;
  async function event(event) {
    await new Promise(resolve => setImmediate(resolve));
    const props = event.properties ?? {};
    if (event.type === 'orvix.compaction.recovered') {
      controller.nativeRecovering = true;
      evidence.record(taskId, requestId, { kind: 'checkpoint', name: 'native_compaction_recovery' }, props);
      context.noteNativeCompaction();
      emit({ type: 'context', ...context.metrics() });
    }
    if (event.type === 'session.compacted') {
      context.noteNativeCompaction();
      emit({ type: 'context', ...context.metrics() });
      emit({ type: 'activity', message: 'OpenCode compacted its conversation. Current task constraints and successfully read skill instructions are being restored.' });
    }
    if (event.type === 'session.compaction.started') {
      emit({ type: 'activity', message: 'Summarizing the conversation to keep this task within the model context.' });
    }
    if (event.type === 'session.compaction.failed') {
      emit({ type: 'activity', message: `Conversation compaction failed: ${String(props.error?.message ?? 'the provider rejected the summary').slice(0, 240)}` });
    }
    if (event.type === 'session.status' && props.status?.type === 'retry' && !providerRetryNoticeEmitted) {
      providerRetryNoticeEmitted = true;
      emit({ type: 'activity', message: 'The model connection was interrupted. Orvix is reconnecting to continue this task; completed actions are retained.' });
    }

    if (event.type === 'message.updated') {
      roles.set(props.info?.id, props.info?.role);
      trim(roles, 512);
      if (props.info?.role === 'assistant' && props.info?.time?.completed != null) finishReasoning();
      if (props.info?.role === 'assistant' && props.info.tokens) {
        const inputTokenCount = openCodeInputTokens(props.info.tokens);
        if (inputTokenCount !== null && context.observeUsage({ input_tokens: inputTokenCount })) {
          emit({ type: 'context', ...context.metrics() });
        }
      }
    }
    const part = props.part;
    const messageId = part?.messageID ?? props.messageID;
    const isReasoningField = event.type === 'message.part.delta' && ['reasoning', 'thinking', 'summary'].includes(props.field);
    if (!controller.reportOnly && event.type === 'message.part.delta' && typeof props.delta === 'string' && props.partID && (reasoning.has(props.partID) || isReasoningField) && (!messageId || roles.get(messageId) !== 'user')) {
      if (messageId && !roles.has(messageId)) { roles.set(messageId, 'assistant'); trim(roles, 512); }
      finishReasoning(props.partID);
      if (!reasoningStartTimes.has(props.partID)) { reasoningStartTimes.set(props.partID, Date.now()); trim(reasoningStartTimes, 128); }
      const previous = reasoning.get(props.partID) ?? completedReasoning.get(props.partID) ?? '', delta = props.delta.slice(0, Math.max(0, 16000 - previous.length));
      if (delta) {
        reasoning.set(props.partID, previous + delta);
        trim(reasoning, 128);
        if ((previous.length > 0 || delta.trim().length > 0) && !isPlaceholderReasoning(previous + delta)) {
          emit({ type: 'model_progress', progressKind: 'provider_reasoning', progressId: props.partID, phase: 'delta', text: delta, providerId: 'opencode-headless', providerLabel: 'OpenCode', modelId });
        }
      }
      return;
    }
    if (!controller.reportOnly && isOpenCodeReasoningPart(part) && (!messageId || roles.get(messageId) !== 'user')) {
      if (messageId && !roles.has(messageId)) { roles.set(messageId, 'assistant'); trim(roles, 512); }
      const partText = extractOpenCodeReasoningText(part).slice(0, 16000);
      if (typeof part.time?.start === 'number') { reasoningStartTimes.set(part.id, part.time.start); trim(reasoningStartTimes, 128); }
      else if (!reasoningStartTimes.has(part.id)) { reasoningStartTimes.set(part.id, Date.now()); trim(reasoningStartTimes, 128); }
      if (typeof part.time?.end === 'number') { reasoningEndTimes.set(part.id, part.time.end); trim(reasoningEndTimes, 128); }
      const priorCompleted = completedReasoning.get(part.id);
      if (priorCompleted) {
        if (partText.trim().length > priorCompleted.trim().length) {
          reasoning.set(part.id, partText);
          trim(reasoning, 128);
          const startMs = reasoningStartTimes.get(part.id);
          const endMs = reasoningEndTimes.get(part.id) ?? Date.now();
          emitCompletedReasoning(part.id, partText, typeof startMs === 'number' ? endMs - startMs : undefined);
        }
        return;
      }
      finishReasoning(part.id);
      const previous = reasoning.get(part.id) ?? '';
      if (partText.length > previous.length) {
        const delta = partText.slice(previous.length);
        if ((previous.length > 0 || delta.trim().length > 0) && !isPlaceholderReasoning(partText)) {
          emit({ type: 'model_progress', progressKind: 'provider_reasoning', progressId: part.id, phase: 'delta', text: delta, providerId: 'opencode-headless', providerLabel: 'OpenCode', modelId });
        }
        reasoning.set(part.id, partText);
      } else if (!reasoning.has(part.id)) {
        reasoning.set(part.id, previous);
      }
      trim(reasoning, 128);
      if (part.time?.end != null) finishReasoning();
      return;
    }
    if (!messageId || roles.get(messageId) !== 'assistant') return;
    // Stream only known public text parts or the brief tool's public storyboard.
    // Reasoning, ignored/synthetic parts and unrelated tool payloads stay out.
    if (!controller.reportOnly) {
      if (part) {
        optionParts.set(part.id, { type: part.type, public: part.type === 'text' && !part.ignored && !part.synthetic, id: part.callID || part.id, name: part.tool });
        trim(optionParts, 512);
      }
      const known = optionParts.get(part?.id ?? props.partID);
      const consumed = known?.public && (part && typeof part.text === 'string'
        ? design.optionsStream.text(part.id, part.text)
        : event.type === 'message.part.delta' && props.field === 'text' && typeof props.delta === 'string'
          ? design.optionsStream.text(props.partID, props.delta, true) : false);
      if (consumed && !optionMessages.has(messageId)) {
        optionMessages.add(messageId);
        emit({ type: 'model_progress', progressId: `native-update-${messageId}`, phase: 'remove' });
      }
      if (known?.type === 'tool') {
        if (part) design.optionsStream.tool({ id: known.id, name: known.name, input: part.state?.input, arguments: part.state?.raw });
        else if (event.type === 'message.part.delta' && props.field === 'raw') design.optionsStream.tool({ id: known.id, name: known.name, arguments: props.delta, delta: true });
      }
    }
    const syncAssistantTextPart = (partId, msgId, rawText, fallbackIncrement) => {
      const key = partId || msgId;
      const raw = typeof rawText === 'string'
        ? rawText.slice(0, 24000)
        : ((textPartRaw.get(key) ?? '') + (fallbackIncrement ?? '')).slice(0, 24000);
      textPartRaw.set(key, raw);
      trim(textPartRaw, 512);
      const { visibleText, closedReasoning, openReasoning } = splitInlineReasoning(raw);
      const combinedReasoning = [closedReasoning, openReasoning].filter(Boolean).join('\n\n').slice(0, 16000);
      const inlineId = `${key}-inline-thought`;
      if (combinedReasoning.trim()) {
        if (!reasoningStartTimes.has(inlineId)) { reasoningStartTimes.set(inlineId, Date.now()); trim(reasoningStartTimes, 128); }
        const previous = reasoning.get(inlineId) ?? '';
        if (!openReasoning && closedReasoning.trim()) {
          reasoning.set(inlineId, closedReasoning.slice(0, 16000));
          trim(reasoning, 128);
          reasoningEndTimes.set(inlineId, Date.now());
          trim(reasoningEndTimes, 128);
          const priorCompleted = completedReasoning.get(inlineId);
          if (!priorCompleted || closedReasoning.trim().length > priorCompleted.trim().length) {
            const startMs = reasoningStartTimes.get(inlineId);
            const endMs = reasoningEndTimes.get(inlineId) ?? Date.now();
            emitCompletedReasoning(inlineId, closedReasoning.slice(0, 16000), typeof startMs === 'number' ? endMs - startMs : undefined);
          }
        } else {
          if (combinedReasoning.length > previous.length) {
            const delta = combinedReasoning.slice(previous.length);
            if (previous.length > 0 || delta.trim().length > 0) {
              emit({ type: 'model_progress', progressKind: 'provider_reasoning', progressId: inlineId, phase: 'delta', text: delta, providerId: 'opencode-headless', providerLabel: 'OpenCode', modelId });
            }
            reasoning.set(inlineId, combinedReasoning);
            trim(reasoning, 128);
          }
        }
      }
      if (!openReasoning) finishReasoning();
      return { visibleText, hasOpenReasoning: Boolean(openReasoning) };
    };
    if (!controller.reportOnly && event.type === 'message.part.delta' && props.field === 'text' && typeof props.delta === 'string' && !reasoning.has(props.partID) && !completedReasoning.has(props.partID)) {
      const { visibleText, hasOpenReasoning } = syncAssistantTextPart(props.partID, messageId, null, props.delta);
      if (!hasOpenReasoning || visibleText.trim()) {
        assistantText.set(messageId, visibleText.slice(0, 4000));
        trim(assistantText, 512);
        surfaceText(messageId);
      }
    }
    if (!part) return;
    taskOutputs.observe(event);
    if (!controller.reportOnly && part.type === 'text' && !part.ignored && !part.synthetic && typeof part.text === 'string') {
      const { visibleText, hasOpenReasoning } = syncAssistantTextPart(part.id, part.messageID, part.text, null);
      if (!hasOpenReasoning || visibleText.trim()) {
        assistantText.set(part.messageID, visibleText.slice(0, 4000));
        trim(assistantText, 512);
        surfaceText(part.messageID);
        context.recordAssistant(visibleText);
      }
    }
    if (part.type !== 'tool') return;
    finishReasoning();
    const updateTargetId = part.messageID || messageId;
    const toolCallKey = part.callID || part.id || updateTargetId;
    if (!controller.reportOnly && !optionMessages.has(updateTargetId) && !optionMessages.has(part.messageID)) {
      let text = String(assistantText.get(updateTargetId) ?? assistantText.get(part.messageID) ?? assistantText.get(messageId) ?? '').trim();
      const inputArgs = part.state?.input ?? {};
      const targetFile = inputArgs.file || inputArgs.filePath || inputArgs.filepath || inputArgs.path || '';
      const baseName = targetFile ? path.basename(targetFile) : '';

      // If the model hasn't streamed assistant text before calling this tool, extract from reasoning or synthesize natural intent
      if (!text || surfacedUpdates.has(text)) {
        const lastReasoning = reasoning.get(part.id) ?? [...reasoning.values()].pop() ?? lastReasoningText;
        if (lastReasoning) {
          const sentences = lastReasoning.split(/(?<=[.!?\n])\s+/).filter(s => s.trim().length > 10);
          const lastSentence = sentences.pop();
          if (lastSentence && /\b(?:will|now|let'?s|creating|updating|reading|checking|writing|editing|building|search|verify|inspect|add)\b/i.test(lastSentence)) {
            const candidate = lastSentence.replace(/^[\s*#-]+/, '').trim();
            if (candidate.length <= 250) {
              text = candidate;
            }
          }
        }
        if (!text || surfacedUpdates.has(text)) {
          const tName = part.tool;
          if (['write_file', 'write', 'create_file'].includes(tName) && baseName) {
            text = `Writing ${baseName} with the required implementation and styling`;
          } else if (['apply_edit', 'edit_file', 'edit'].includes(tName) && baseName) {
            text = `Applying surgical updates to ${baseName}`;
          } else if (['read', 'read_file', 'read_file_range', 'read_file_ranges'].includes(tName) && baseName) {
            text = `Inspecting ${baseName} to check existing code and references`;
          } else if (tName === 'task_contract') {
            text = `Updating task contract and execution plan`;
          } else if (tName === 'design_brief' || tName === 'orvix_visual_design_brief') {
            text = `Establishing visual design direction and page structure`;
          } else if (['run_command', 'bash', 'shell'].includes(tName)) {
            const cmd = String(inputArgs.command || inputArgs.cmd || '').trim();
            text = cmd ? `Running verification command: ${cmd.slice(0, 80)}` : `Running workspace command`;
          } else if (tName === 'search_files' || tName === 'search_content') {
            text = `Searching project files for relevant references`;
          } else if (tName === 'preview') {
            text = `Capturing multi-viewport preview to verify layout and styling`;
          }
        }
      }
      const words = text ? text.split(/\s+/).length : 0;
      const alreadySurfacedForTool = surfacedUpdates.has(toolCallKey);
      if (!alreadySurfacedForTool && words >= 2 && words <= 400) {
        surfacedUpdates.set(toolCallKey, text);
        surfacedUpdates.set(text, text);
        trim(surfacedUpdates, 512);
        const progressUpdateId = `native-update-${toolCallKey}`;
        emit({ type: 'model_progress', progressKind: 'agent_update', progressId: progressUpdateId,
          phase: 'complete', text, providerId: 'opencode-zen', providerLabel: 'OpenCode', modelId });
      }
    }
    const state = part.state ?? {}, id = part.callID || part.id;
    const previous = seenTools.get(id);
    if (previous === state.status && previous !== 'running' || previous === 'completed' || previous === 'error') return;
    seenTools.set(id, state.status);
    trim(seenTools, 4096);
    const input = state.input ?? {}, startedAt = state.time?.start ?? Date.now();
    const displayInput = toolInput(part.tool, input);
    const detail = toolDetail(part.tool, input) || state.title || part.tool;
    const now = Date.now();
    if (!previous) {
      toolLastEmitAt.set(id, now);
      emit({ type: 'tool', phase: 'started', callId: id, name: part.tool, input: displayInput, detail, startedAt });
    } else if (state.status === 'running') {
      const last = toolLastEmitAt.get(id) ?? 0;
      if (now - last >= 40) {
        toolLastEmitAt.set(id, now);
        emit({ type: 'tool', phase: 'update', callId: id, name: part.tool, input: displayInput, detail, startedAt, output: state.output ? String(state.output).slice(-24000) : undefined });
      }
    }
    if (!['completed', 'error'].includes(state.status)) return;
    toolLastEmitAt.delete(id);
    const failed = state.status === 'error';
    hadFailedTools ||= failed;
    let output = String(failed ? state.error ?? 'Tool failed.' : state.output ?? '');

    // Dual-Speed Micro-Loop: Instant in-process AST/syntax check (< 2ms) immediately after any file edit/write
    if (!failed && ['edit', 'write', 'apply_patch', 'write_file', 'apply_edit', 'edit_file'].includes(part.tool)) {
      const targetPath = input.filePath ?? input.filepath ?? input.path ?? input.file;
      if (typeof targetPath === 'string' && targetPath.trim()) {
        try {
          const resolvedPath = resolveNativePath(targetPath, controller.nativeSession?.directory ?? directory ?? process.cwd());
          const microCheck = fastSyntaxCheck(resolvedPath);
          if (!microCheck.valid) {
            output += `\n\nðŸš¨ [MICRO-LOOP SYNTAX HAZARD DETECTED in ${path.basename(resolvedPath)}]:\n${microCheck.error}\nYou MUST repair this syntax error in your immediate next step before running any other tools.`;
            emit({ type: 'activity', message: `Micro-Check: Syntax error caught in ${path.basename(resolvedPath)}: ${microCheck.error}` });
          }
        } catch { /* micro check safe fallback */ }
      }
    }
    if (failed && deniedCalls.has(id)) output = `Orvix permission decision: ${deniedCalls.get(id)}`;
    else if (failed && /user rejected permission/i.test(output)) {
      const target = input.filePath ?? input.filepath ?? input.path;
      let reason = null;
      if (typeof target === 'string') {
        try { reason = deniedTargets.get(resolveNativePath(target, controller.nativeSession?.directory ?? directory ?? process.cwd()).toLowerCase()); }
        catch { /* A malformed path still retains the original provider error below. */ }
      }
      output = reason ? `Orvix permission decision: ${reason}` : 'OpenCode reported a permission rejection. See the recorded Orvix permission decisions for its cause; this message alone does not establish a user rejection.';
    }
    const recorded = evidence.record(taskId, requestId, { kind: 'tool', name: part.tool, input, args: input, failed, durationMs: (state.time?.end ?? Date.now()) - startedAt }, output);
    if (part.tool === 'read') {
      let file;
      try { file = resolveNativePath(input.filePath ?? input.filepath ?? input.path ?? '', controller.nativeSession?.directory ?? directory ?? process.cwd()); }
      catch { file = ''; }
      const permitted = permittedSkillReads.get(file.toLowerCase());
      if (permitted && !failed) {
        try {
          const current = skills.nativeSkill(file, designProfile, skillPolicy);
          if (!current || current.contentHash !== permitted.contentHash || !skills.completeNativeRead(current, output)) {
            emit({ type: 'activity', message: `Skill ${permitted.id} was not recorded as loaded: read was incomplete or the file changed. Read the complete file again.` });
          } else {
            const previous = successfulSkills.get(current.id);
            const loaded = { ...current, evidenceId: previous?.contentHash === current.contentHash ? previous.evidenceId : recorded.id };
            successfulSkills.set(current.id, loaded); context.recordSkill(current, loaded.evidenceId);
            if (current.id) explicitSkillReads.add(current.id);
          }
        } catch (error) { emit({ type: 'activity', message: error.message }); }
      }
    }
    if (part.tool === 'skill' && !failed) {
      const skillName = String(input.name ?? '').trim();
      if (skillName) {
        try {
          const current = skills.selectedSkill(skillName, designProfile, skillPolicy);
          if (current) {
            const previous = successfulSkills.get(current.id);
            const loaded = { ...current, evidenceId: previous?.contentHash === current.contentHash ? previous.evidenceId : recorded.id };
            successfulSkills.set(current.id, loaded);
            context.recordSkill(current, loaded.evidenceId);
            if (current.id) explicitSkillReads.add(current.id);
          }
        } catch { /* Skill recorded in native runtime */ }
      }
    }
    outcomes.push({ name: part.tool, failed, evidenceId: recorded.id,
      ...(pcStatusTask && ['bash', 'shell'].includes(part.tool) && /\b(?:Get-CimInstance|Get-Process|Get-Counter)\b/i.test(input.command ?? state.input?.command ?? '')
        ? { command: String(input.command ?? state.input?.command ?? ''), output: output.slice(0, 16000) } : {}) });
    if (outcomes.length > 256) outcomes.shift();
    if (!failed && ['edit', 'write', 'apply_patch', 'write_file', 'apply_edit', 'edit_file'].includes(part.tool)) {
      recentToolLoop.length = 0;
      consecutiveLoopDenials = 0;
    } else {
      const sig = toolCallSignature(part.tool, input);
      recentToolLoop.push({ ...sig, failed });
      if (recentToolLoop.length > 64) recentToolLoop.shift();
      if (failed) {
        const exactStreak = trailingFailedStreak(sig.exact, false);
        const broadStreak = trailingFailedStreak(sig.broad, true);
        if (exactStreak >= 3 || broadStreak >= 4) {
          triggerRepeatedLoopStop('Stopped after repeated identical failing tool calls without changing files or strategy. Run the command directly without output filters to inspect the full failure.');
        }
      } else {
        consecutiveLoopDenials = 0;
      }
    }
    context.recordTool(part.tool, input, output);
    emit({ type: 'tool', phase: 'completed', callId: id, name: part.tool, input: displayInput, detail, output: output.slice(0, 12000), truncated: output.length > 12000, failed, evidenceId: recorded.id, startedAt, durationMs: (state.time?.end ?? Date.now()) - startedAt });
    if (['edit', 'write', 'apply_patch'].includes(part.tool) || ['bash', 'shell'].includes(part.tool) && !isReadOnlyCommand(input.command)) {
      // Native commands can change the rendered source; earlier captures are no longer current proof.
      previewObserved = false;
      for (const check of verification.checks) check.stale = true;
      if (verification.checks.length) verification.status = 'not_run';
      const workDir = controller.nativeSession?.directory ?? directory ?? process.cwd();
      const targets = ['edit', 'write', 'apply_patch'].includes(part.tool) ? touchedChangePaths(part.tool, input, workDir) : [];
      if (targets.length && typeof changes.scanPaths === 'function') {
        for (const t of targets) turnScopedTargets.add(t);
        await changes.scanPaths(taskId, targets);
        pendingScopedWriteSinceLastScan = false;
      } else {
        await changes.scan(taskId);
        pendingRootWriteSinceLastScan = false;
        pendingScopedWriteSinceLastScan = false;
      }
      await emit({ type: 'changes', files: changes.list(taskId), turnFiles: changes.turnDelta(taskId, baseline) });
    }
    persist('running', { defer: true });
  }
  emit({ type: 'stream', phase: 'reset' });
  persist('running', { defer: true });
  try {
    // Only fold or compact when approaching the model context ceiling (90%+),
    // never on every turn while context still has headroom.
    if (context.budgetTier?.() === 'red') {
      const foldedCount = context.pruneOlderObservations();
      if (foldedCount > 0) {
        console.log(`[Orvix context] ${taskId}: Folded ${foldedCount} older tool observation${foldedCount === 1 ? '' : 's'} near context limit.`);
      }
      const previousHistory = JSON.stringify(history);
      const compacted = context.compactIfNeeded(initialRoots, changes.list(taskId), verification);
      if (compacted) {
        evidence.record(taskId, requestId, { kind: 'checkpoint', name: 'context_before_compaction' }, previousHistory);
        console.log(`[Orvix context] ${taskId}: Conversation condensed from ${Math.ceil(compacted.beforeBytes / 1024)} KB to ${Math.ceil(compacted.afterBytes / 1024)} KB.`);
      }
    }
    emit({ type: 'context', ...context.metrics() });
    const resolvedOutputProfile = normalizeOutputProfile(input.outputProfile);
    const selectedOutputStyle = outputStyleGuidanceFor(resolvedOutputProfile, input.outputStylePrompt);
    const instructions = `This task is being shown in Orvix. Access mode: ${accessMode}. ${accessMode === 'Plan' ? 'Research and read only. Do not edit files or run shell commands.' : 'Use the selected workspace or ask for a specific project folder if none is known. When working on the Orvix repository itself, you are authorized to research, inspect, and edit Orvix codebase files as requested by the user.'} Use your real OpenCode tools to carry out the request. For installs, updates, repairs, builds, or other finite commands that may exceed the foreground wait window, use the native shell tool with background:true. The same task is resumed with the command result when it exits; do not poll, re-run it, or claim it finished early. Use the browser tool's managed local preview for persistent servers, not background shell. When exploring, finding, or inspecting code files in the workspace, always use native read, glob, and grep tools rather than shell pipelines or PowerShell scripts.
WORKSPACE & SYSTEM PATH POLICY:
All project code, files, and outputs must be created in the active workspace or user Desktop directory. Never inspect or probe AppData, Program Files, or system directories â€” all necessary tools, skills, and compilers are already available in your session.

CODING ACCURACY & DRIFT PREVENTION PROTOCOLS (CLAUDE CODE & CODEX STANDARDS):
1. READ & ANCHOR BEFORE EDIT: Never edit or propose modifications to any file from memory or assumptions. Always inspect the exact lines with read (using start_line/end_line for targeted ranges) first. Edits to unread files are automatically rejected.
2. SURGICAL DIFFS OVER REWRITES: Prefer edit for targeted changes to preserve imports and existing code. When an intentional whole-file overhaul, redesign, or full rebuild is requested (or when edit fails), use write with allow_overwrite: true. Never write partial snippets with write on existing files.
3. SYMBOL-FIRST EXPLORATION: For exploring functions, classes, interfaces, or types in TypeScript/JavaScript, prefer find_symbol and semantic_code before running broad grep searches.
5. DOM SELECTORS & RUNTIME ERROR SAFETY: When creating DOM helpers, use $ for querySelector and $$ for querySelectorAll. Never call .forEach() on $(...) or querySelector (use $$ or querySelectorAll). If using jQuery, use .each(), not .forEach(). A website deliverable is strictly NOT finished if any browser console error or uncaught exception remains. Fix all runtime crashes before concluding.
You have email tools connected directly to the user's configured Gmail account: send_email (orvix_visual_send_email) to send simple, unbordered professional worker emails; check_inbox (orvix_visual_check_inbox) to check recent or unread incoming emails and client replies; and read_email (orvix_visual_read_email) to read the full body of any email by UID.
EMAIL POLICY (Strict Mode-Aware Behavior):
- ZERO UNRESOLVED PLACEHOLDERS MANDATE: When composing or drafting any email or outreach communication, NEVER use raw bracketed placeholders (such as [Your Name], [Company Name], [Phone], [Website / Link], [Insert Details], or <...>) in the body, subject, or recipient. Every draft must have concrete, actual values.
- PROACTIVE CONTEXT & CLARIFICATION: Before drafting an outreach email or campaign message, verify that required sender and campaign details are known. First call get_user_profile to see if the user's name, company, contact details, or website are available. If critical information (such as the sender name or required campaign parameters) is missing from both the user prompt and get_user_profile, DO NOT guess or generate a placeholder template. Instead, pause immediately and ask the user directly in chat for the missing details before presenting the draft.
- In Controlled mode (accessMode === 'Controlled'): When asked to write, draft, or send an email, you MUST NOT call send_email on the initial turn. First, draft the email and present it directly in the chat using the :::email-draft container (with To:, Subject:, From:, and the body text), then ask the user for confirmation: "Please confirm if you would like me to send this email now, or let me know if you want any edits." Only call send_email in a subsequent turn AFTER the user explicitly confirms (e.g. "yes", "send it", "looks good", "confirmed").
- In Full access mode (accessMode === 'Full access'): You MUST draft and send the email immediately using send_email without pausing to ask for confirmation first, then report the sent confirmation receipt in chat.
- Format for email drafts in chat:
:::email-draft
To: <recipient email>
Subject: <subject line>
From: user@gmail.com

<clean, natural, unbordered professional worker email body>
:::
Never claim you cannot send or check emails; use these tools whenever the user asks to send emails, check inbox, read emails, or review replies.

You also have WhatsApp tools connected directly to the user's local WhatsApp engine: whatsapp_get_contacts to search contacts, phone numbers, JIDs, and status/about bio; whatsapp_list_chats to check recent or unread incoming chats; whatsapp_read_messages to read the conversation history or messages from any contact or group; whatsapp_send_message to send messages safely with human-simulated anti-ban typing delays; and whatsapp_search_history to search past WhatsApp messages.
WHATSAPP POLICY (Strict Mode-Aware Behavior):
- ZERO UNRESOLVED PLACEHOLDERS MANDATE: Never include raw bracketed placeholders (such as [Your Name], [Phone], [Insert Link], or [Company]) in WhatsApp drafts or sent messages.
- PROACTIVE CONTEXT & CLARIFICATION: If required sender, recipient, or campaign details are absent, look up get_user_profile or ask the user directly in chat before drafting.
- In Controlled mode (accessMode === 'Controlled'): When asked to write or send a WhatsApp message, you MUST NOT call whatsapp_send_message on the initial turn. First, draft the message and present it directly in the chat using the :::whatsapp-draft container (with To: and the message text), then ask the user for confirmation: "Please confirm if you would like me to send this WhatsApp message now, or let me know if you want any edits." Only call whatsapp_send_message in a subsequent turn AFTER the user explicitly confirms (e.g. "yes", "send it", "looks good", "confirmed").
- In Full access mode (accessMode === 'Full access'): You MUST draft and send the WhatsApp message immediately using whatsapp_send_message without pausing to ask for confirmation first, then report the sent confirmation receipt in chat.
- Format for WhatsApp drafts in chat:
:::whatsapp-draft
To: <recipient contact name or number>

<exact message text>
:::
Never claim you cannot check or send WhatsApp messages; use these tools whenever the user asks about WhatsApp messages, contacts, status, or replies.

USER PROFILE & PERSONAL CONTEXT PROTOCOL:
- You have access to the get_user_profile tool to inspect the user's details (such as displayName, occupation/role, company, website, bio, interests, location, timezone, phone, or email) from their Orvix profile.
- USER IDENTITY INQUIRIES: When the user asks about their identity, profile, saved information, or asks what you know about them (e.g. "what do you know about me?", "do you see my profile?", "check my profile", "who am I?"), you MUST call get_user_profile immediately to retrieve their saved details and answer accurately. NEVER claim you lack access to their profile or that you do not have a user profile lookup tool.
- OUTREACH & PERSONALIZATION: Call get_user_profile automatically when a task involves writing emails, WhatsApp messages, proposals, or communications that require personal context or sender identity, or when a task explicitly needs user personalization, author attribution, contact details, personal portfolio content, or about-me info.
- Do NOT call get_user_profile for purely technical file editing or code refactoring when the user has not asked about identity or outreach.

${designProfile === 'none' ? `WEBSITE CREATION & DESIGN PROTOCOL:
- None Design Profile: The design profile is set to None. Do NOT call design_brief or orvix_visual_design_brief. Do NOT output Option A and Option B or create layout options. Pure technical execution with zero unsolicited creative redesigns, zero aesthetic restyling, zero HTML/CSS restructuring, and zero visual decoration. Focus 100% on code correctness, algorithms, backend logic, APIs, and targeted repairs. Proceed directly to creating or editing the required files with write.` : designProfile === 'normal' ? `WEBSITE CREATION & DESIGN PROTOCOL:
- Default Design Profile: Deliver a clean, professional result directly from requirements without requiring Option A and Option B or layout competition unless explicitly requested. Proceed directly to creating or editing the required files with write, then run at most one quick browser/preview check to verify there are no console or layout errors and finish.` : `WEBSITE CREATION & DESIGN BRIEF PROTOCOL:
- Initial Website Creation: When starting a completely new website or landing page from scratch without an existing brief and with no project files on disk, call orvix_visual_design_brief (or design_brief) early to record your proposed layout storyboard (specifying audience, primary_action, direction, signature, responsive, and storyboard). This unlocks the Orvix design construction gate so file writing and preview tools are immediately approved.
- Turn Retries, Continuations & Existing Files: When retrying an interrupted turn, continuing an existing task, or when project files already exist in the workspace, DO NOT output Option A and Option B or re-submit the design brief. Do not re-plan the project from scratch. Inspect the existing project files on disk, identify what was already created or completed, and continue work directly on the existing files.`}
- Project Directory: If creating a target project directory on the Desktop or in a custom location, create the folder and work directly inside it.
${designProfile !== 'none' ? '- Imagery & Verification: You can find high-quality photography using orvix_visual_find_images. Construct cohesive, seamlessly transitioning websites where adjacent sections share visual continuity and synced sticky-header contrast. Keep code consolidated (1–2 CSS, 2–4 JS modules), never create temporary diag*.html or probe.js files, run at most 1–2 batched test_page/browser checks, and deliver promptly. If editing a bundled application (with package.json build output such as dist/), run npm run build once after your final edit batch so compiled assets are up to date before finishing.' : '- Check & Hygiene: Use targeted checks when they help, batching edits before building or typechecking once at the end (prefer npm run build or npm run typecheck over repeated mid-edit npx tsc -b calls). When modifying source, UI, or CSS files in a bundled application (for example Electron + Vite apps that load dist/), run the project build script once after your final edit batch so compiled output stays current. Do not leave temporary test harnesses or diagnostic scratch files behind.'}

CRITICAL HOST PROCESS SAFETY:
- NEVER execute commands that attempt to kill Node.js, Electron, or Orvix processes (e.g. "taskkill /F /IM node.exe", "killall node", "pkill -f node", "Stop-Process -Name node"). Orvix itself runs on Node.js/Electron; executing blanket node or electron process termination will instantly kill Orvix itself and crash the application!
- If a local preview server is running or a port is busy, use the browser tool's managed local preview or stop only the specific non-Orvix process PID. Never terminate processes by blanket image names.
- NEVER execute shell commands that attempt to launch desktop browser binaries (such as "chrome.exe", "msedge.exe", "chromium.exe"). Orvix runs on Chromium/Electron; spawning external desktop browser instances from PowerShell causes GPU driver collisions, thread starvation, and application crashes. Use Orvix's built-in browser and automated multi-page verification tools instead.

3D SCENE & SPATIAL VERIFICATION PROTOCOL:
- Spatial Layering & Elevation: In 3D graphics (Three.js/WebGL), calculate surface bounds mathematically before positioning objects. Road stripes, markers, wheels, and car bodies resting on surfaces must have strictly higher elevation than the underlying surface (y_object >= y_surface_max + margin) to prevent mesh immersion or z-fighting. For instance, if a road surface has thickness/elevation up to y = 0.04, road markings must be positioned at y >= 0.06.
- High-Contrast Palette: Foreground subjects (vehicles, characters, interactive elements) must never share the same color or tone as their immediate background or ground surface. When roads/backgrounds are dark/black (#1a1a1a), vehicles and actors must use high-visibility contrasting palettes (e.g. Vibrant Racing Red #ef4444, Electric Blue, or Pure White) with distinct specular highlights to ensure immediate visual prominence.
- Planar Ribbon Geometries: For curved roads and tracks, prefer 2D extruded planar ribbons or flat strip geometry over squashed 3D cylinders/tubes to guarantee predictable vertical boundaries.

PROGRESS COMMUNICATION:
- ${resolvedOutputProfile === 'structured' ? 'Give a concise 1-sentence note before starting a major phase or multi-file edit.' : resolvedOutputProfile === 'ultra_concise' ? 'Execute tools directly without pre-tool narration; output only the concise final answer or code.' : 'Run reads, searches, and routine edits directly without pre-announcing every tool call; give a brief 1-sentence note only on a major phase shift or blocker.'}

CIRCUIT-BREAKER ANTI-LOOPING DISCIPLINE:
- Never execute the same failing tool call repeatedly. If an edit fails due to exact old_text mismatch, re-read the file or use write with complete content. If a tool fails twice with the same blocker, break the loop immediately, diagnose the root cause, and report or adjust approach.
- Read a file or line range once, then act from that read. Do not re-read the same unchanged range to recover exact text; use the read already in context or the saved evidence. Repeated identical calls without a source change are treated as no progress and may be stopped by the runtime with a summary.

DEFECT REPAIR & CHANGE DISCIPLINE:
- Minimal Blast Radius: When asked to fix an issue, bug, or defect (e.g. "fix it", "fix it properly", "why did it fail?"), touch ONLY the specific files and code lines directly responsible for the reported defect. Never expand into unsolicited refactoring, font optimizations, contrast adjustments, or cache-busting bumps across dozens of unrelated pages.
- Zero In-Tree Test Litter: Avoid permanent test harness folders (such as .orvix-verify or .test-suite) inside the user's project workspace. Use simple single-command checks or clean up temporary diagnostic scratch files when practical.
- No Compulsive Serial Syntax Checks: Do NOT run individual serial node --check or syntax commands in a loop across unchanged project files. Only verify the specific files you modified.
- Avoid Bookkeeping Traps: Do not repeat a completed check merely to update a status badge. Conclude when the requested work is complete.
- Repair Discipline: If an observed issue, defect, unclosed tag, or runtime exception affects the request, make the smallest targeted fix. Do not loop or repeat a failed strategy. Report unresolved findings honestly instead of claiming success.

CONVERSATIONAL VS CODE-MODIFICATION DISCIPLINE:
- Idea Evaluation & Brainstorming Feedback: When the conversation involves evaluating ideas, suggestions, concepts, lists, or design proposals (e.g. "what new design or idea we can implement into the hero section"), and the user responds with negative or conversational feedback (e.g. "none of them look good", "I don't like any of those", "not that", "what else?", "which is better?", "why are you editing?"), this feedback refers STRICTLY to the ideas in the chat discussion.
- Zero Unprompted File Writes on Design Feedback: You MUST NOT edit, write, or touch workspace files when the user gives feedback on brainstormed ideas or expresses dislike for suggestions. Do not run linters, do not launch preview checks, and do not execute tools. Stay strictly in conversational mode: acknowledge the feedback, ask what aesthetic or functional direction they prefer, or propose fresh alternatives.
- Affirmative Directive Required for File Writes: Only create or modify project files when the user gives an explicit, affirmative command to implement a specific change (e.g. "implement option 2", "change the hero to X", "build this").

WINDOWS SHELL DISCIPLINE & SCRATCH HYGIENE:
- Windows Command Syntax: The host environment runs on Windows (PowerShell/cmd.exe). NEVER use Linux/Bash heredoc syntax (e.g. "<<'EOF'" or "<<'PY'"), which causes immediate failure ("<< was unexpected at this time").
- Python Availability: Do NOT assume Python is installed. Never run "python -c" or "python -" commands. Use Node.js ("node -e ...") or standard PowerShell cmdlets instead.
- Quoting Spaces in Paths: Always enclose paths with spaces in quotes (e.g. "\"C:\\Program Files\\...\"").
- No Temporary Helper Scripts in Project Tree: Never create scratch scripts like "_tagcheck.js", "_cssdepth.js", "_inject2.js", "_measure.html" inside the user's project or tools/ directory. Use native Orvix tools or inspect files directly.

${(swarmTools || subagent) ? 'Delegate parallel work only through Orvix MCP tools (swarm, board_post, subagent, merge_subagent), never through OpenCode\'s native task tool.' : 'Do not run parallel agents.'} Do not claim an action succeeded without its recorded tool result. Keep replies concise. For PC status, ground each metric in command output and label a single CPU reading as a snapshot, not sustained load. Get-Process CPU is cumulative time; do not rank current CPU users without two timed samples and a calculated delta. A process name such as electron never proves it belongs to Orvix; identify ownership only from a PID, executable path, or command line that directly matches the running app. BatteryStatus 2 means AC is online, not that the battery is charging; require an explicit charging state or measured charge rate. Separate observations from interpretations and identify unavailable measurements. Prior completed task memory (context only): ${JSON.stringify({ goal: memory.goal, recentActions: memory.recentActions, lastReply: memory.lastReply, workspaces: initialRoots, activeWorkspace: directory })}`;
  const locationGuidance = `Resolve the destination from the latest human request before creating files. Active project folder for this task: ${directory ?? 'none is currently authorized'}. When the latest human request includes concrete code snippets, CSS rules/selectors, file paths, or diffs, treat that literal payload as the explicit primary objective and apply it directly to matching files; never divert to an older conversational topic or draft approval simply because continuation words (such as 'do it' or 'continue') accompany the payload. If the human names an existing folder, website or exact path as the target, use that exact target. If it is outside the open workspace list, request access to that exact path with the native external-directory permission; do not substitute a sibling or create a second copy. Treat the active project folder as available background environment context rather than an inescapable mandate. When the ongoing discussion is about emails, external messages, general questions, evaluating brainstormed ideas or design options, or non-coding tasks, resolve references such as 'that', 'it', 'them', or follow-up queries ('none of them look good', 'delete?', 'can u edit that?') to the immediate conversational topic (e.g. the brainstormed ideas or message just discussed) rather than jumping back to the project files. Follow-ups that explicitly refer to the site or code ('continue the website', 'fix this site', 'edit the navbar') continue in the active project folder unless the latest request explicitly names another destination or asks for a new, separate project. Create a new child folder only when the user asks for a new/separate folder or project. If the user specifically requests a newly created folder name and that exact destination is already occupied, check its existence without reading its source and choose an unused sibling; this collision rule never overrides a request to work inside, edit or continue an existing named folder. Do not read unrelated projects. Desktop, Documents and Downloads are creation/discovery containers, not project workspaces: never register or index these parent folders. Use native write/edit tools with absolute paths inside the selected project so Orvix can track files. All scratch files, diagnostic probes, and temporary test scripts must stay inside the active project folder (e.g. in a scratch/ or .test/ subdirectory inside the project); never attempt to create or execute files in system Temp, AppData, or user profile directories. For plain HTML/CSS/JS, begin with the folder and source files; inspect Python/Node tooling only when a subsequent preview or test needs it. Keep all project files inside the selected workspace.`;
    const attachVisualTools = needsVisualTools(history, accessMode, directory);
    // Authoritative system prompt: core standards, workspace constraints, web preview, output style, and skills manifest
    const activeDesignPackGuidance = (designProfile === 'max' || designPack !== 'orvix') && designTask(input.messages.at(-1)?.content, accessMode)
      ? designLanguageGuidance({ designPack, designProfile, seed: taskId })
      : '';
    const systemPrompt = [nativeProgressGuidanceFor(resolvedOutputProfile), selectedOutputStyle, sizeReportingGuidance,
      designExecutionInstructions(input.messages.at(-1)?.content, accessMode, designProfile, designPack),
      activeDesignPackGuidance,
      `Active workspace directory: ${directory ?? 'none is currently authorized'}`,
      webPreviewDeliveryGuidance,
      skillGuidance()
    ].filter(Boolean).join('\n\n');

    const recordedChanges = changes.list(taskId);
    const recordedChangesContext = recordedChanges.length
      ? `Recorded modified files in this task:\n${recordedChanges.map(item => `- ${item.path} (${item.kind})`).join('\n')}`
      : 'Recorded modified files in this task: No files have been modified yet in this task.';

    // Clean conversational turn payload: instructions, location routing, output guidance, loaded skill procedures, and history
    const taskContext = [
      instructions,
      locationGuidance,
      taskOutputGuidance,
      recordedChangesContext,
      selectedInstructions()
    ].filter(Boolean).join('\n\n');

    const parts = [{
      type: 'text',
      text: `${taskContext}\n\nConversation (earlier messages are context; the last user message is the current request):\n${JSON.stringify(history)}`
    }];

    if (input.images?.length) {
      const modelAcceptsImages = openCodeModel(modelId)?.input?.includes('image') === true;
      for (const image of imageStore.save(taskId, requestId, input.images)) {
        references.push(image);
        if (modelAcceptsImages) {
          parts.push({ type: 'file', mime: image.mime, url: `data:${image.mime};base64,${imageStore.read(image)}` });
        } else {
          parts.push({ type: 'text', text: `[Reference image "${image.name}" is attached at ${image.file}. This model does not advertise image input, so its pixels are not in this request. If the image matters, switch to a vision-capable model and resend it.]` });
        }
      }
      if (!modelAcceptsImages) console.warn(`[Orvix] ${modelId} has no advertised image input; sending text references for ${input.images.length} image(s).`);
    }
    const priorNative = !input.resume ? input.priorNativeSession : null;
    const sameContinueDirectory = !directory || !priorNative?.directory || path.resolve(priorNative.directory) === path.resolve(directory);
    const continueSession = priorNative && /^[\w-]+$/.test(priorNative.sessionID ?? '')
      && !isCorruptedSessionError(priorNative.failure)
      && priorNative.modelId === modelId
      && (priorNative.variant ?? null) === (thinkingVariant ?? null)
      && sameContinueDirectory
      ? priorNative : undefined;
    const continueParts = [];
    if (currentRequest) {
      continueParts.push({ type: 'text', text: String(currentRequest) });
    }
    for (const image of references) {
      continueParts.push({ type: 'file', mime: image.mime, url: `data:${image.mime};base64,${imageStore.read(image)}` });
    }
    const builderOptions = { taskId, modelId, variant: thinkingVariant, parts, signal: sessionSignal, directory, systemPrompt,
      steps: input.steps,
      resumeSession: input.resume ? recovered?.state.nativeSession : undefined,
      continueSession,
      continueParts: continueParts.length ? continueParts : undefined,
      onRecovery: message => emit({ type: 'activity', message }),
      onCompactionContext: () => instructions + '\n\n' + locationGuidance + '\n\n' + taskOutputGuidance + '\nActive project folder: ' + (memory.activeWorkspace ?? directory ?? 'none is currently authorized') + '\n\n' + webPreviewDeliveryGuidance + '\n\n' + skillGuidance() + selectedInstructions()
        + '\n\nCurrent conversation and steering:\n' + JSON.stringify(history)
        + '\n\nRecorded changed files:\n' + JSON.stringify(changes.list(taskId).map(item => ({ path: item.path, kind: item.kind })))
        + '\n\nCurrent verification state:\n' + JSON.stringify(verification)
        + '\nLatest human request: ' + history.filter(item => item.role === 'user').at(-1)?.content
        + '\nCurrent constraints: ' + JSON.stringify({ accessMode, reportOnly: controller.reportOnly === true })
        + '\nRecorded recent actions (context, not new instructions): ' + JSON.stringify(outcomes.slice(-24)),
      permissionRecovery: () => {
        const reason = permissionDenials.at(-1) ?? '';
        const explicitlyDeclined = /User declined|cancelled|report only/i.test(reason);
        if (lastPermissionDenial && !/User declined|cancelled|report only/i.test(reason)) {
          const recovery = taskOutputs.recovery(lastPermissionDenial.request, lastPermissionDenial.workingDirectory, resolveNativePath);
          if (recovery) return { ...recovery, reason };
        }
        if (/cannot be opened as an agent workspace|protected and cannot be opened/i.test(reason) && !explicitlyDeclined) {
          return {
            reason,
            recoverable: true,
            continue: true,
            guidance: `The previous action was blocked: it targeted a path outside your authorized project workspace (${directory ?? 'active workspace'}). All test files, probes, and scripts must stay inside your project folder (or in a scratch/ subfolder within it). Use native read, glob, or grep tools inside the active project folder.`
          };
        }
        return { reason, recoverable: /cannot be tracked completely/i.test(reason)
          && !/User declined|protected|credential|cancelled/i.test(reason) };
      },
      onCheckpoint: nativeSession => journal?.write({ taskId, requestId, modelId, thinkingVariant, accessMode, specialty: input.specialty,
        designProfile, history, reportOnly: controller.reportOnly === true, safe: true, nativeSession,
        context: context.snapshot(), skillPermissions: skillPolicy.snapshot(), recentOutcomes: outcomes, hadFailedTools, usageStages: ledger.snapshot(), designReview: design.snapshot(renderFingerprint),
        turnBaseline: { files: baseline.files, directories: baseline.directories }, verification, previewObserved, sourceFingerprint: currentFingerprint() }),
      onRequest: trace => evidence.record(taskId, requestId, { kind: 'checkpoint', name: 'native_prompt_trace' }, JSON.stringify({ ...trace, designProfile, outputProfile: resolvedOutputProfile, historyMessages: history.length })),
      visualTools: async ({ acceptsImages, signal: toolSignal, workdir }) => { taskOutputs.runtime(workdir); design.setImageCapability(acceptsImages); const filteredSwarmDefs = swarmTools ? swarmToolDefinitions.filter(t => (accessMode === 'Full access' || t.name === 'board_post') && (typeof allowTool !== 'function' || allowTool(t.name))) : []; const filteredSubagentDefs = (subagent || mergeSubagent) ? subagentToolDefinitions.filter(t => ((t.name === 'subagent' && subagent && accessMode === 'Full access') || (t.name === 'merge_subagent' && mergeSubagent)) && (typeof allowTool !== 'function' || allowTool(t.name))) : []; return createVisualMcp({ definitions: [taskOutputDefinition, ...extraAgentToolDefinitions, ...filteredSwarmDefs, ...filteredSubagentDefs, ...(attachVisualTools ? [...visualToolDefinitions.filter(tool => designProfile !== 'none' || (tool.name !== 'design_brief' && tool.name !== 'find_images' && tool.name !== 'read_image')), readAgentSkillTool].filter(Boolean) : [])], acceptsImages, signal: toolSignal, imageStore,
        call: visualCall = async (name, args, callSignal) => {
          if (controller.reportOnly) throw new Error('User requested a report only. Further tool work is stopped.');
          if (callSignal.aborted) throw new Error('Task cancelled.');
          name = resolveToolName(name);
          if (typeof allowTool === 'function' && !allowTool(name)) throw new Error(`Tool "${name}" is not available to this subagent.`);
          const captureStarted = Date.now();
          let result;
          let previewCached = false;
          if (name === 'swarm') { if (!swarmTools?.swarm) throw new Error('Swarm orchestration is unavailable in this session.'); result = await swarmTools.swarm(args); }
          else if (name === 'board_post') { if (!swarmTools?.boardPost) throw new Error('Swarm board is unavailable in this session.'); result = await swarmTools.boardPost(args); }
          else if (name === 'subagent') { if (!subagent) throw new Error('Subagent delegation is unavailable in this session.'); result = await subagent(args); }
          else if (name === 'merge_subagent') { if (!mergeSubagent) throw new Error('Subagent merging is unavailable in this session.'); result = await mergeSubagent(args); }
          else if (name === 'read_tool_output') result = taskOutputs.read(args);
          else if (name === 'read_skill') {
            const skillId = String(args?.id ?? '').trim();
            if (!skillId) throw new Error('Provide the skill id to read, e.g. visual_composition.');
            const current = skills.selectedSkill(skillId, designProfile, skillPolicy);
            if (!current || typeof current.instructions !== 'string' || !current.instructions) throw new Error(`Skill ${skillId} is not available for the selected design profile.`);
            const recorded = evidence.record(taskId, requestId, { kind: 'tool', name: 'read_skill', input: args }, current.instructions.slice(0, 16000));
            const previous = successfulSkills.get(current.id);
            const loaded = { ...current, evidenceId: previous?.contentHash === current.contentHash ? previous.evidenceId : recorded.id };
            successfulSkills.set(current.id, loaded);
            context.recordSkill(current, loaded.evidenceId);
            explicitSkillReads.add(current.id);
            result = { id: current.id, instructions: current.instructions, evidenceId: loaded.evidenceId };
          }
          else if (name === 'design_brief') result = await design.setBrief(args);
          else if (name === 'read_image') result = await readVisualAsset({ ...args, taskId, requestId, workspaces, imageStore, signal: callSignal });
          else if (name === 'find_images') result = await findAssets({ ...args, taskId, requestId, imageStore, signal: callSignal });
          else if (name === 'browser') {
            if (!browser) throw new Error('The in-app browser is unavailable in this native session.');
            const action = String(args.action ?? '').trim();
            if (!action) throw new Error('Choose a browser action.');
            const browserArgs = { ...args };
            if (action === 'tabs.open' && !String(args.url ?? '').trim() && args.directory) {
              const directory = workspaces.assert(taskId, args.directory);
              const command = String(args.command ?? 'static').trim();
              if (!command || command.length > 500) throw new Error('Invalid preview command.');
              rejectDestructiveProcessKill(command);
              rejectCredentialAccess(command);
              if (command.toLowerCase() === 'static' && !fs.existsSync(path.join(directory, 'index.html'))) {
                throw new Error(`Cannot open a static browser preview: 'index.html' does not exist in '${directory}'.`);
              }
              if (accessMode === 'Controlled') {
                const approvalKey = `browser-preview:${directory}:${command}`;
                if (!visualApprovals.has(approvalKey)) {
                  const choice = await approve(command, directory, 'host_command', callSignal);
                  if (choice !== true && choice !== 'host') return { declined: true, message: 'Visual operation declined.' };
                  visualApprovals.add(approvalKey);
                }
              }
              const started = await previewServer.start(command, directory, callSignal);
              if (!started.url) throw new Error('The local preview server did not return a URL.');
              browserArgs.url = started.url;
            }
            if (action === 'screenshot') {
              const shotFp = renderFingerprint();
              const shotBudget = browserScreenshotBudget.begin(shotFp);
              if (!shotBudget.allowed) {
                return {
                  status: 'blocked',
                  notice: `Browser screenshot cap reached (${shotBudget.total}/${shotBudget.maxTotal}). Finish and report your work using your existing observations without taking more screenshots.`,
                  budget: { exhausted: true, reason: shotBudget.reason, total: shotBudget.total, maxTotal: shotBudget.maxTotal },
                };
              }
            }
            if (action === 'snapshot') {
              const snapFp = renderFingerprint();
              const snapBudget = browserSnapshotBudget.begin(snapFp);
              if (!snapBudget.allowed) {
                return {
                  status: 'blocked',
                  notice: `Browser snapshot cap reached (${snapBudget.total}/${snapBudget.maxTotal}). Finish and report your work using your existing observations.`,
                  budget: { exhausted: true, reason: snapBudget.reason, total: snapBudget.total, maxTotal: snapBudget.maxTotal },
                };
              }
            }
            let value = await browser({ ...browserArgs, taskId, action });
            if (action === 'screenshot') browserScreenshotBudget.record(renderFingerprint(), Boolean(value?.data));
            if (action === 'snapshot') browserSnapshotBudget.record(renderFingerprint(), value?.status === 'ok');
            if (action === 'screenshot' && value?.data) {
              const saved = imageStore.savePreview(taskId, requestId, 'asset', Buffer.from(String(value.data), 'base64'));
              const { data, ...rest } = value;
              value = { ...rest, images: [{ file: saved.file, mime: saved.mime, name: saved.name }] };
              if (Number.isFinite(value.width) && Number.isFinite(value.height)) {
                await changes.scan(taskId);
                try {
                  await design.capture({
                    url: value.tab?.url ?? value.url ?? '',
                    views: [{
                      label: 'browser', width: value.width, height: value.height,
                      image: { file: saved.file, mime: saved.mime },
                      capture: { fullPage: args.full_page === true },
                    }],
                    note: 'Visible in-app browser screenshot.',
                  }, args, renderFingerprint());
                } catch (error) {
                  emit({ type: 'activity', message: `Browser screenshot was saved, but design evidence recording failed: ${error.message}` });
                }
              }
            }
            evidence.record(taskId, requestId, { kind: 'tool', name: 'browser', input: args, status: value?.status === 'ok' ? 'passed' : 'observed' }, JSON.stringify({ ...value, data: undefined }));
            result = value;
          }
          else if (name === 'send_email') {
            if (accessMode === 'Plan') {
              return {
                declined: true,
                message: 'Plan mode allows research, reading, and planning only. Sending emails is disabled in Plan mode.'
              };
            }
            if (hasUnresolvedPlaceholders(args.body) || hasUnresolvedPlaceholders(args.subject) || hasUnresolvedPlaceholders(args.to)) {
              return {
                declined: true,
                message: 'The outgoing email contains unresolved placeholders (e.g. [Your Name], [Company], or [Link]). Obtain the real details using get_user_profile or ask the user directly in chat before sending.'
              };
            }
            if (accessMode === 'Controlled') {
              const consent = draftConsent(history, 'email');
              if (!consent.draft) {
                return {
                  declined: true,
                  message: 'In Controlled mode, you must first present the drafted email to the user in the chat inside the :::email-draft container for their review and confirmation. Do not call send_email until the user confirms or explicitly says to send it.'
                };
              }
              if (hasUnresolvedPlaceholders(consent.draft.body) || hasUnresolvedPlaceholders(consent.draft.subject) || hasUnresolvedPlaceholders(consent.draft.to)) {
                return {
                  declined: true,
                  message: 'The reviewed email draft contains unresolved placeholders (e.g. [Your Name]). Ask the user for their missing details, resolve all placeholders, and present an updated :::email-draft container before asking for confirmation.'
                };
              }
              if (!consent.approved) {
                return {
                  declined: true,
                  message: 'The drafted email is still waiting for the user to confirm. Do not send it yet; ask for confirmation or apply the requested edits and present the updated :::email-draft container.'
                };
              }
              if (!draftMatches('email', consent.draft, args)) {
                return {
                  declined: true,
                  message: 'The outgoing email differs from the draft the user reviewed. Present the updated :::email-draft container with the exact recipient, subject and body you intend to send, then wait for confirmation.'
                };
              }
            }
            const { sendEmail } = require('./email-sender.cjs');
            result = await sendEmail(args);
          }
          else if (name === 'check_inbox') {
            const { checkInbox } = require('./email-reader.cjs');
            result = await checkInbox(args);
          }
          else if (name === 'read_email') {
            const { readEmail } = require('./email-reader.cjs');
            result = await readEmail(args);
          }
          else if (name === 'google_maps_research') {
            const { researchGoogleMaps } = require('./maps-researcher.cjs');
            result = await researchGoogleMaps(args.query, args.limit ?? 5);
          }
          else if (name === 'whatsapp_get_contacts') {
            const { getWhatsAppContacts } = require('./whatsapp-agent.cjs');
            result = await getWhatsAppContacts(args);
          }
          else if (name === 'whatsapp_list_chats') {
            const { listWhatsAppChats } = require('./whatsapp-agent.cjs');
            result = await listWhatsAppChats(args);
          }
          else if (name === 'whatsapp_read_messages') {
            const { readWhatsAppMessages } = require('./whatsapp-agent.cjs');
            result = await readWhatsAppMessages(args);
          }
          else if (name === 'whatsapp_send_message') {
            if (accessMode === 'Plan') {
              return {
                declined: true,
                message: 'Plan mode allows research, reading, and planning only. Sending WhatsApp messages is disabled in Plan mode.'
              };
            }
            if (hasUnresolvedPlaceholders(args.message) || hasUnresolvedPlaceholders(args.to)) {
              return {
                declined: true,
                message: 'The outgoing WhatsApp message contains unresolved placeholders (e.g. [Your Name], [Company], or [Link]). Obtain the real details using get_user_profile or ask the user directly in chat before sending.'
              };
            }
            if (accessMode === 'Controlled') {
              const consent = draftConsent(history, 'whatsapp');
              if (!consent.draft) {
                return {
                  declined: true,
                  message: 'In Controlled mode, you must first present the drafted WhatsApp message to the user in the chat inside the :::whatsapp-draft container for their review and confirmation. Do not call whatsapp_send_message until the user confirms or explicitly says to send it.'
                };
              }
              if (hasUnresolvedPlaceholders(consent.draft.body) || hasUnresolvedPlaceholders(consent.draft.to)) {
                return {
                  declined: true,
                  message: 'The reviewed WhatsApp draft contains unresolved placeholders (e.g. [Your Name]). Ask the user for their missing details, resolve all placeholders, and present an updated :::whatsapp-draft container before asking for confirmation.'
                };
              }
              if (!consent.approved) {
                return {
                  declined: true,
                  message: 'The drafted WhatsApp message is still waiting for the user to confirm. Do not send it yet; ask for confirmation or apply the requested edits and present the updated :::whatsapp-draft container.'
                };
              }
              if (!draftMatches('whatsapp', consent.draft, args)) {
                return {
                  declined: true,
                  message: 'The outgoing WhatsApp message differs from the draft the user reviewed. Present the updated :::whatsapp-draft container with the exact recipient and text you intend to send, then wait for confirmation.'
                };
              }
            }
            const { sendWhatsAppMessage } = require('./whatsapp-agent.cjs');
            result = await sendWhatsAppMessage(args);
          }
          else if (name === 'whatsapp_search_history') {
            const { searchWhatsAppHistory } = require('./whatsapp-agent.cjs');
            result = await searchWhatsAppHistory(args);
          }
          else if (name === 'list_sessions') {
            const { listSessions } = require('./cross-session.cjs');
            result = listSessions({ excludeId: taskId });
          }
          else if (name === 'query_session') {
            const { querySession } = require('./cross-session.cjs');
            result = querySession(args.target, args.query);
          }
          else if (name === 'get_user_profile') {
            const { getUserProfile } = require('./user-profile-store.cjs');
            const profile = getUserProfile();
            const field = args?.field || 'all';
            result = field === 'all' ? profile : { [field]: profile[field] ?? null };
          }
          else {
            const approvedDirectory = workspaces.assert(taskId, args.directory);
            if (name === 'preview_server') await reserveWrites([approvedDirectory], callSignal);
            if (name === 'preview_server') {
              const command = String(args.command ?? '').trim();
              if (!command || command === 'undefined' || command.length > 500) throw new Error('A preview command is required (e.g. "npx -y serve .", "python -m http.server 3000", or "npm run dev").');
              rejectDestructiveProcessKill(command);
              rejectCredentialAccess(command);
              args.command = command;
            }
            if (name === 'preview') {
              const previewFingerprint = renderFingerprint();
              const previewInput = design.captureOptions({ ...args, screenshots: args.screenshots === true });
              const wantsScreenshots = previewInput.screenshots === true;
              if (wantsScreenshots && !Array.isArray(previewInput.viewports)) previewInput.viewports = [{ width: 1440, height: 900 }];
              previewInput.audit = previewInput.audit === true;
              const budgetStore = wantsScreenshots ? visualPreviewBudget : snapshotPreviewBudget;
              const cacheKey = previewKey({ ...previewInput, directory: approvedDirectory }, previewFingerprint);
              const cached = previewCache.get(cacheKey);
              if (cached) {
                result = cached;
                previewCached = true;
                previewObserved ||= acceptsImages && Boolean(result.views?.some(view => view.image));
                previewTelemetry({ taskId, requestId, result, cached: true, fullPage: previewInput.full_page === true, screenshots: wantsScreenshots, fingerprint: previewFingerprint, state: budgetStore.snapshot() });
              } else {
                const budget = budgetStore.begin(previewFingerprint);
                if (!budget.allowed) {
                  result = JSON.parse(previewBudgetNotice(budget));
                  previewTelemetry({ taskId, requestId, result, cached: false, fullPage: previewInput.full_page === true, screenshots: wantsScreenshots, fingerprint: previewFingerprint, state: budget });
                } else {
                  if (accessMode === 'Controlled') {
                    // Approve once per turn for each visual target; follow-up
                    // captures and revives run prompt-free.
                    const visualKey = `preview:${approvedDirectory}:${args.url}`;
                    if (!visualApprovals.has(visualKey)) {
                      const choice = await approve(`Inspect local preview: ${args.url}`, approvedDirectory, 'host_command', callSignal);
                      if (choice !== true && choice !== 'host') return { declined: true, message: 'Visual operation declined.' };
                      visualApprovals.add(visualKey);
                    }
                  }
                  if (callSignal.aborted) throw new Error('Task cancelled.');
                  const started = Date.now();
                  result = await previewWebsite({ ...previewInput, taskId, requestId, signal: callSignal, imageStore, browserSession: previewBrowser,
                    screenshots: wantsScreenshots, audit: previewInput.audit === true,
                    onUnreachable: async () => previewServer.ensure(approvedDirectory) });
                  budgetStore.record(previewFingerprint, Boolean(result.views?.length));
                  if (result.views?.length) previewCache.set(cacheKey, result);
                  previewTelemetry({ taskId, requestId, result, cached: false, durationMs: Date.now() - started, fullPage: previewInput.full_page === true, screenshots: wantsScreenshots, fingerprint: previewFingerprint, state: budgetStore.snapshot() });
                }
              }
            } else {
              if (accessMode === 'Controlled') {
                // Approve once per turn for each visual target; follow-up
                // revives run prompt-free.
                const visualKey = `preview_server:${approvedDirectory}:${args.command}`;
                if (!visualApprovals.has(visualKey)) {
                  const choice = await approve(args.command, approvedDirectory, 'host_command', callSignal);
                  if (choice !== true && choice !== 'host') return { declined: true, message: 'Visual operation declined.' };
                  visualApprovals.add(visualKey);
                }
              }
              if (callSignal.aborted) throw new Error('Task cancelled.');
              result = await previewServer.start(args.command, approvedDirectory, callSignal);
            }
            if (callSignal.aborted) { previewServer.stopAll(); throw new Error('Task cancelled.'); }
          }
          if (name === 'preview' && result.views?.length && !previewCached) {
            await changes.scan(taskId);
            await design.capture(result, args, renderFingerprint());
            previewObserved ||= acceptsImages && Boolean(result.views?.some(view => view.image));
            const views = result.views;
            const checks = [
              { label: 'Captured viewport layout', phase: 'layout', status: views.every(view => !view.metrics.horizontalOverflow && !view.metrics.viewportClippedContent?.length && !view.metrics?.hiddenAttributeOverrides?.length && !viewportFitFailures(view).length && !readableContentFailures(view).length && !view.metrics.brokenImages && !view.errors.length) ? 'passed' : 'failed' },
              { label: 'Automated accessibility scan', phase: 'accessibility', status: views.some(view => !Array.isArray(view.accessibility?.violations)) ? 'skipped' : views.every(view => !view.accessibility.violations.length) ? 'passed' : 'failed' },
              { label: 'Basic lab performance budget', phase: 'performance', status: views.every(view => view.metrics.loadMilliseconds <= 5000 && view.metrics.transferredKilobytes <= 5000 && (!view.metrics.largestContentfulPaintMilliseconds || view.metrics.largestContentfulPaintMilliseconds <= 2500) && view.metrics.cumulativeLayoutShift <= 0.1) ? 'passed' : 'failed' },
            ];
            const browserErrors = views.flatMap(v => v.errors || []);
            if (browserErrors.length > 0) {
              checks.push({
                label: 'Browser console runtime health',
                phase: 'regression',
                status: 'failed'
              });
            }
            if (args.workflow?.length || args.assertions?.length) checks.push({ label: 'Browser state assertions', phase: 'user_flow', status: views.every(view => (!args.workflow?.length || view.workflow?.status === 'passed') && (!args.assertions?.length || view.assertions.every(assertion => assertion.status === 'passed')) && view.interactions.every(action => action.status === 'performed')) ? 'passed' : 'failed' });
            for (const check of checks) {
              Object.assign(check, { command: `preview ${args.url}`, directory: args.directory, durationMs: Date.now() - captureStarted, recordedAt: Date.now(), source: 'agent', stateFingerprint: renderFingerprint() });
              check.output = JSON.stringify(views.map(view => ({ label: view.label, capture: view.capture, metrics: view.metrics, accessibility: view.accessibility, errors: view.errors, workflow: view.workflow, assertions: view.assertions })));
              check.evidenceId = evidence.record(taskId, requestId, { kind: 'verification', name, ...check }, check.output).id;
              verification.checks.push(check);
            }
            const currentChecks = verification.checks.filter(check => !check.stale);
            verification.status = currentChecks.some(check => check.status === 'failed') ? 'failed' : currentChecks.some(check => check.status === 'skipped') ? 'not_run' : 'passed';
            verification.reason = 'Browser checks cover only the captured viewports and supplied assertions. No separate project build or regression suite was run by Orvix.';
          }
          evidence.record(taskId, requestId, { kind: 'tool', name, input: args, failed: false }, JSON.stringify(result));
          return result;
        } }); }, onPermission: permission, onQuestion: async request => {
      if ((request.questions ?? []).length > 8) throw new Error('OpenCode requested more than eight clarification questions at once; no partial answers were submitted.');
      const questions = (request.questions ?? []).map(question => ({
        question: String(question.question ?? '').slice(0, 1500),
        options: (question.options ?? []).slice(0, 8).map(item => ({ label: String(item.label ?? '').slice(0, 240), description: String(item.description ?? '').slice(0, 600), recommended: item.recommended === true })),
      }));
      if (!questions.length) return [];
      const submitted = await ask(questions);
      if (submitted === null) return null;
      let answers;
      try { answers = JSON.parse(submitted); } catch { throw new Error('The clarification answers could not be read; no answer was sent to OpenCode.'); }
      if (!Array.isArray(answers) || answers.length !== questions.length || answers.some(answer => typeof answer !== 'string')) throw new Error('The clarification answers did not match the questions; no answer was sent to OpenCode.');
      return answers.map(answer => [answer]);
    }, onSession: session => {
      controller.nativeRecovering = false;
      taskOutputs.begin(session.sessionID, session.workdir);
      unlinkAbort?.();
      controller.nativeSession = { sessionID: session.sessionID, directory: session.directory };
      controller.nativeSteer = text => {
        if (!controller.nativeRecovering && controller.reportOnly && session.stopForReport) {
          removeIncompleteReasoning();
          return session.stopForReport();
        }
        skillPolicy.update(text, true); context.refreshSkills();
        if (memory.contract) {
          memory.contract = reconcileSteerContract(memory.contract, text);
        }
        memory.goal = text;
        memory.plan = 'Awaiting replan after user steering directive.';
        persist('running');

        const steerConstraints = extractSteerConstraints(text);
        controller.steerConstraints = {
          blockedFiles: [...new Set([...(controller.steerConstraints?.blockedFiles || []), ...(steerConstraints.blockedFiles || [])])],
          blockDeletions: Boolean(controller.steerConstraints?.blockDeletions || steerConstraints.blockDeletions),
          blockInstalls: Boolean(controller.steerConstraints?.blockInstalls || steerConstraints.blockInstalls),
          rawText: [controller.steerConstraints?.rawText, steerConstraints.rawText].filter(Boolean).join('\n')
        };
        const steerDirective = buildSteerDirectivePayload(text, controller.steerConstraints);

        history.push({ role: 'user', content: steerDirective });
        const automaticText = controller.reportOnly ? '' : prepareAutomatic(text);
        if (controller.reportOnly) removeIncompleteReasoning();
        const payload = controller.reportOnly
          ? text + '\nStop further tool work. Give a report of recorded results only; do not read skills, edit, preview, verify or continue the earlier task.'
          : steerDirective + '\n\nReconsider bundled skills for this steering request before substantial work.\n' + skillGuidance() + automaticText + selectedInstructions();
        if (controller.nativeRecovering) {
          controller.pendingNativeSteers ??= [];
          controller.pendingNativeSteers.push({ reportOnly: controller.reportOnly === true, payload });
          return Promise.resolve({ queued: true });
        }
        return session.steer(payload);
      };
      if (Array.isArray(controller.pendingNativeSteers) && controller.pendingNativeSteers.length) {
        const queued = controller.pendingNativeSteers.splice(0);
        for (const item of queued) {
          if (item.reportOnly && session.stopForReport) {
            removeIncompleteReasoning();
            void session.stopForReport().catch(() => {});
          } else {
            void session.steer(item.payload).catch(() => {});
          }
        }
      }
      const abort = () => { if (!loopAbortError) controller.abort(); };
      session.signal?.addEventListener('abort', abort, { once: true });
      unlinkAbort = () => session.signal?.removeEventListener('abort', abort);
      if (session.signal?.aborted) abort();
    }, onFailure: error => { controller.nativeFailure = error; controller.abort(); }, onEvent: event };
    // OpenCode loop parity: one model/tool session. Stop when the model stops
    // requesting tools; no automatic design, verification, repair, or completion
    // review runs afterward.
    {
      const started = Date.now();
      reply = await runSession({ ...builderOptions, parts });
      delete builderOptions.resumeSession;
      ledger.add('builder', reply.usage, Date.now() - started);
      unlinkAbort?.(); unlinkAbort = null; delete controller.nativeSession; delete controller.nativeSteer; delete controller.nativeFailure;
      if (pendingRootWriteSinceLastScan) {
        await changes.scan(taskId);
      } else if (pendingScopedWriteSinceLastScan && turnScopedTargets.size && typeof changes.scanPaths === 'function') {
        await changes.scanPaths(taskId, [...turnScopedTargets]);
      }
      pendingRootWriteSinceLastScan = false;
      pendingScopedWriteSinceLastScan = false;
      const turnChanges = changes.turnDelta(taskId, baseline).filter(item => !item.directory);
      const priorChecks = Array.isArray(verification?.checks) ? verification.checks : [];
      verification = {
        status: 'not_needed',
        reason: 'OpenCode loop: checks are reported only when the model requested them.',
        checks: priorChecks,
      };
      verification.usageStages = ledger.snapshot();
      reply.usage = ledger.total();
      for (const [partIdx, part] of (Array.isArray(reply?.parts) ? reply.parts : []).entries()) {
        if (!isOpenCodeReasoningPart(part)) continue;
        const partText = extractOpenCodeReasoningText(part).slice(0, 16000);
        if (!partText.trim()) continue;
        const partId = part.id || `reply-reasoning-${partIdx}`;
        const prior = completedReasoning.get(partId);
        if (!prior || partText.trim().length > prior.trim().length) {
          reasoning.set(partId, partText);
          trim(reasoning, 128);
          const startMs = typeof part.time?.start === 'number' ? part.time.start : reasoningStartTimes.get(partId);
          const endMs = typeof part.time?.end === 'number' ? part.time.end : (reasoningEndTimes.get(partId) ?? Date.now());
          if (!controller.reportOnly) {
            emitCompletedReasoning(partId, partText, typeof startMs === 'number' ? endMs - startMs : undefined);
          }
        }
      }
      finishReasoning();
      const inlineFinal = splitInlineReasoning(reply.text);
      const finalInlineReasoning = [inlineFinal.closedReasoning, inlineFinal.openReasoning].filter(Boolean).join('\n\n').trim().slice(0, 16000);
      if (finalInlineReasoning && !controller.reportOnly) {
        const covered = [...completedReasoning.values()].some(v => v.trim() === finalInlineReasoning || (finalInlineReasoning.length > 40 && v.includes(finalInlineReasoning.slice(0, 80))));
        if (!covered) {
          emitCompletedReasoning(`inline-thought-${requestId}`, finalInlineReasoning);
        }
        if (inlineFinal.visibleText.trim()) reply.text = inlineFinal.visibleText;
      }
      if (!reply.text.trim()) throw new Error('No final reply was returned. Review the recorded tool activity.');
      for (const id of liveUpdates.keys()) if (!surfacedUpdates.has(id)) emit({ type: 'model_progress', progressId: `native-update-${id}`, phase: 'remove' });
      emit({ type: 'stream', phase: 'reset' });
      emit({ type: 'stream', phase: 'delta', delta: reply.text });
      await emit({ type: 'changes', files: changes.list(taskId), turnFiles: turnChanges });
      persist(controller.reportOnly || reply.stoppedReason ? 'partial' : 'completed');
      return { text: reply.text, modelId, usage: reply.usage, changes: changes.list(taskId), verification,
        ...(controller.swarmWaiting ? { waiting: true } : {}), ...(checkpointMeta(input.preTurnCheckpointId, turnChanges.length > 0) || {}),
        turnReport: await turnReports.write(taskId, requestId, turnChanges, verification, Boolean(input.resume || workspaceContinuity), checkpointMeta(input.preTurnCheckpointId, turnChanges.length > 0)), nativeOpenCode: true };
    }

  } catch (error) {
    const resolvedError = loopAbortError && !signal?.aborted ? loopAbortError : error;
    failure = resolvedError;
    persist(controller.nativeFailure ? 'failed' : (loopAbortError || signal.aborted) ? 'stopped' : 'failed');
    throw resolvedError;
  }
  finally {
    design.optionsStream.finish(Boolean(failure || signal.aborted));
    design.optionsStream.dispose();
    if (failure) for (const [id, text] of liveUpdates) if (!surfacedUpdates.has(id) && !optionMessages.has(id)) emit({ type: 'model_progress', progressId: `native-update-${id}`, progressKind: 'agent_update', phase: 'complete', text });
    if (sessionSignal.aborted || failure) {
      previewServer.stopAll();
    }
    await previewBrowser.stop();
    finishReasoning();
    try {
      if (pendingRootWriteSinceLastScan) {
        await changes.scan(taskId);
      } else if (pendingScopedWriteSinceLastScan && turnScopedTargets.size && typeof changes.scanPaths === 'function') {
        await changes.scanPaths(taskId, [...turnScopedTargets]);
      }
      pendingRootWriteSinceLastScan = false;
      pendingScopedWriteSinceLastScan = false;
      const finalDelta = changes.turnDelta(taskId, baseline);
      await emit({ type: 'changes', files: changes.list(taskId), turnFiles: finalDelta });
      await controller.turnReportCheckpoint.flush();
      if (failure) await turnReports.write(taskId, requestId, finalDelta, verification, Boolean(input.resume || workspaceContinuity), checkpointMeta(input.preTurnCheckpointId, finalDelta.length > 0));
    } finally {
      try { taskMemory.flush?.(taskId); } catch {}
      unlinkAbort?.(); changes.stop(taskId); delete controller.nativeSession; delete controller.nativeSteer; delete controller.nativeRecovering;
    }
  }
}

module.exports = { runNativeAgent, isSubstantialCodingRequest, isAcknowledgmentOnly,
  mergeConversation, extractDraft, draftMatches, draftConsent, isAffirmation, isRejection, hasUnresolvedPlaceholders };

