// Explicit report-only requests terminate work; progress reports that ask to
// continue remain ordinary steering instructions.
function isReportOnlySteer(value) {
  const text = String(value ?? '').toLowerCase().replace(/[’‘]/g, "'");
  if (/\b(?:then|and|after(?:wards)?)\s+(?:continue|resume|keep working|finish|implement|fix)\b/.test(text)) return false;
  const report = /\b(?:report|summary|summarize|summarise|status update)\b/.test(text);
  const stop = /\b(?:stop|halt|don't continue|do not continue|no more work|no further work|no need to (?:do|work|continue)|(?:don't|do not) do (?:anything|other)|nothing else|no (?:need for )?(?:other|further) (?:things|actions|changes)|(?:just|only) (?:give|send|show|provide|write)?\s*(?:me )?(?:a |the )?(?:report|summary)|(?:report|summary) only)\b/.test(text);
  if (!report || !stop) return false;
  // A delivery instruction at the end of an implementation request is not an
  // immediate stop. Explicit cancellation still wins over an earlier work clause.
  const immediateStop = /\b(?:stop|halt|pause|cancel)\s+(?:now|immediately|the task|the work)\b|\b(?:don't continue|do not continue|no more work|no further work|no need to (?:do|work|continue)|(?:don't|do not) do (?:anything|other)|nothing else|no (?:need for )?(?:other|further) (?:things|actions|changes))\b/.test(text);
  if (immediateStop) return true;
  const reportIndex = text.search(/\b(?:report|summary|summarize|summarise|status update)\b/);
  const precedingWork = text.slice(0, reportIndex);
  const workFirst = /(?:^|[.!?;\n]\s*|,\s*|\bthen\s+)(?:please\s+)?(?:create|build|make|implement|fix|repair|edit|modify|update|refactor|test|verify|run|inspect|research|investigate|compare)\b/.test(precedingWork.trim());
  return !workFirst;
}

function isExplicitCommandStopSteer(value) {
  if (isReportOnlySteer(value)) return true;
  const normalized = String(value ?? '').toLowerCase().replace(/[’‘]/g, "'").trim();
  if (!normalized) return false;
  if (/^(?:don't|do not|never)\s+(?:stop|cancel|abort|kill|terminate|end)\b/.test(normalized)) {
    return false;
  }
  if (/^(?:please\s+)?(?:stop|cancel|abort|kill|terminate)(?:\s+(?:now|immediately|everything|all|it|this|that|running|work))?[.!\s]*$/.test(normalized)) {
    return true;
  }
  if (/\b(?:don't|do not|never|without)\s+(?:stop|cancel|abort|kill|terminate)\b/i.test(normalized)) {
    return false;
  }
  return /\b(?:stop|cancel|abort|kill|terminate)\s+(?:(?:all|the|this|that|running|current|background|dev|local|vite|node|npm|yarn|pnpm)\s+)*(?:task|agent|run|command|commands|cmd|process|processes|build|install|installer|server|servers|preview|script|job|jobs|execution)\b(?!\s*(?:button|icon|link|label|text|modal|dialog|handler|endpoint|route|logic|flow|state|ui|component))/i.test(normalized);
}

function extractSteerConstraints(text) {
  const normalized = String(text ?? '').replace(/[’‘]/g, "'");
  const blockedFiles = new Set();
  let blockDeletions = false;
  let blockInstalls = false;

  // 1. Files: don't touch X, stop editing X, keep X untouched
  const fileRegexes = [
    /\b(?:don't|do not|never|stop|avoid)\s+(?:touch(?:ing)?|edit(?:ing)?|modify(?:ing)?|chang(?:e|ing)|rewrit(?:e|ing)|overwrit(?:e|ing)|delet(?:e|ing)|updat(?:e|ing))\s+([a-zA-Z0-9_\-./\\]+\.[a-zA-Z0-9]+)\b/gi,
    /\bkeep\s+([a-zA-Z0-9_\-./\\]+\.[a-zA-Z0-9]+)\s+(?:as is|untouched|intact|unchanged|alone)\b/gi,
    /\bleave\s+([a-zA-Z0-9_\-./\\]+\.[a-zA-Z0-9]+)\s+(?:alone|untouched|as is|intact)\b/gi,
    /\bwithout\s+(?:touching|editing|modifying|changing)\s+([a-zA-Z0-9_\-./\\]+\.[a-zA-Z0-9]+)\b/gi
  ];
  for (const re of fileRegexes) {
    let match;
    while ((match = re.exec(normalized)) !== null) {
      const file = match[1].replace(/^[./\\]+/, '').trim();
      if (file && !file.endsWith('.') && !/^(?:it|them|this|that)\./i.test(file)) {
        blockedFiles.add(file);
      }
    }
  }

  // 2. Deletions
  if (/\b(?:don't|do not|never|no)\s+(?:delete|remove|rm)\s+(?:any\s+)?(?:files?|anything|code)\b|\bno\s+delet(?:e|ions?)\b/i.test(normalized)) {
    blockDeletions = true;
  }

  // 3. Installs
  if (/\b(?:don't|do not|never|no)\s+(?:install|npm install|add packages|add dependencies)\b|\bno\s+(?:installs?|new packages?)\b/i.test(normalized)) {
    blockInstalls = true;
  }

  return {
    blockedFiles: Array.from(blockedFiles),
    blockDeletions,
    blockInstalls
  };
}

function reconcileSteerContract(contract, steerText) {
  const trimmed = typeof steerText === 'string' ? steerText.trim() : '';
  if (!trimmed) return contract;
  const base = contract && typeof contract === 'object' ? { ...contract } : { objective: '', acceptance: [], constraints: [] };
  
  // 1. Update objective to reflect steering
  base.objective = base.objective
    ? `${base.objective} (Steered: ${trimmed.slice(0, 160)})`
    : trimmed;

  // 2. Add steering directive as top-priority acceptance check
  const steerCheck = `Steer Requirement: ${trimmed}`;
  const acceptance = Array.isArray(base.acceptance) ? [...base.acceptance] : [];
  if (!acceptance.some(a => a.toLowerCase().includes(trimmed.toLowerCase().slice(0, 50)))) {
    acceptance.unshift(steerCheck);
  }
  base.acceptance = acceptance;

  // 3. Extract and append constraints
  const constraints = Array.isArray(base.constraints) ? [...base.constraints] : [];
  const extracted = extractSteerConstraints(trimmed);
  for (const f of extracted.blockedFiles) {
    const c = `Do not touch or modify ${f}`;
    if (!constraints.includes(c)) constraints.push(c);
  }
  if (extracted.blockDeletions && !constraints.includes('Do not delete any files')) {
    constraints.push('Do not delete any files');
  }
  if (extracted.blockInstalls && !constraints.includes('Do not install external packages')) {
    constraints.push('Do not install external packages');
  }
  base.constraints = constraints;

  return base;
}

function buildSteerDirectivePayload(steerText, constraints = {}) {
  let payload = `🚨 [USER STEER DIRECTIVE — CRITICAL MANDATE]:\n"${steerText}"\n\n` +
    `MANDATORY BEHAVIORAL PROTOCOL (ZERO-DRIFT PIVOT):\n` +
    `1. IMMEDIATE PIVOT & RECONCILIATION:\n` +
    `   - Prioritize this directive above all previous instructions, plans, or assumptions.\n` +
    `   - In your immediate next response, explicitly state:\n` +
    `     a) Exactly what is changing based on this steer directive.\n` +
    `     b) Which previously planned or unexecuted steps are now CANCELLED.\n` +
    `     c) Your revised step-by-step action plan to fulfill this directive.\n` +
    `2. DO NOT EXECUTE OBSOLETE ACTIONS:\n` +
    `   - Any tool calls planned before this steer that contradict or diverge from this directive must be discarded.\n` +
    `3. COMPLIANCE VERIFICATION:\n` +
    `   - You must verify that your final output fulfills this steering directive before finishing the task.`;

  if (constraints.blockedFiles?.length > 0) {
    payload += `\n\n⛔ PROTECTED RESOURCES (STRICTLY PROHIBITED FROM MODIFICATION):\n` +
      constraints.blockedFiles.map(f => `- ${f} (MUST NOT BE EDITED, OVERWRITTEN, OR DELETED)`).join('\n') +
      `\nAttempts to modify these files will be automatically blocked at runtime.`;
  }
  if (constraints.blockDeletions) {
    payload += `\n\n⛔ FILE DELETIONS PROHIBITED: Do not delete any existing files in the workspace.`;
  }
  if (constraints.blockInstalls) {
    payload += `\n\n⛔ PACKAGE INSTALLATIONS PROHIBITED: Do not run npm install, yarn add, or install external dependencies.`;
  }

  return payload;
}

function isPathMatchingBlocked(filePath, blockedFile) {
  if (!filePath || !blockedFile) return false;
  const targetNorm = String(filePath).replace(/\\/g, '/').toLowerCase();
  const bfNorm = String(blockedFile).replace(/\\/g, '/').toLowerCase();
  const targetBase = targetNorm.split('/').pop();
  const bfBase = bfNorm.split('/').pop();
  return targetNorm === bfNorm ||
         targetBase === bfBase ||
         targetNorm.endsWith('/' + bfNorm) ||
         targetNorm.endsWith('/' + bfBase);
}

function checkSteerViolation(name, input, steerConstraints, deletionCommandFn, parsePowerShellWriteFileFn) {
  if (!steerConstraints || typeof steerConstraints !== 'object') return null;
  const { blockedFiles = [], blockDeletions = false, blockInstalls = false } = steerConstraints;

  // 1. Check file modification tools
  if (['write', 'write_file', 'edit', 'apply_edit', 'edit_file', 'delete_file'].includes(name)) {
    const target = input?.file || input?.path;
    if (target) {
      for (const bf of blockedFiles) {
        if (isPathMatchingBlocked(target, bf)) {
          return `Modifying '${target}' is strictly forbidden by active user steering constraint ("${bf}").`;
        }
      }
    }
    if (blockDeletions && name === 'delete_file') {
      return 'File deletion is strictly blocked by active user steering directive.';
    }
  }

  // 2. Check patch batches
  if (name === 'apply_patch_batch' && Array.isArray(input?.operations)) {
    for (const op of input.operations) {
      if (blockDeletions && (op.type === 'delete' || op.deleted)) {
        return 'File deletion in patch batch is strictly blocked by active user steering directive.';
      }
      if (op.file) {
        for (const bf of blockedFiles) {
          if (isPathMatchingBlocked(op.file, bf)) {
            return `Modifying '${op.file}' in patch batch is strictly forbidden by active user steering constraint ("${bf}").`;
          }
        }
      }
    }
  }

  // 3. Check semantic rename
  if (name === 'semantic_rename') {
    const target = input?.file;
    if (target) {
      for (const bf of blockedFiles) {
        if (isPathMatchingBlocked(target, bf)) {
          return `Renaming '${target}' is strictly forbidden by active user steering constraint ("${bf}").`;
        }
      }
    }
  }

  // 4. Check command execution
  if (['shell', 'run_command', 'run_computer_command'].includes(name)) {
    const cmd = String(input?.command ?? '').trim();
    if (blockDeletions && typeof deletionCommandFn === 'function' && deletionCommandFn(cmd)) {
      return 'File deletion command is strictly blocked by active user steering directive.';
    }
    if (blockInstalls && /\b(?:npm\s+(?:i|install|add)|yarn\s+add|pnpm\s+add|pip\s+install|cargo\s+add)\b/i.test(cmd)) {
      return 'Package installation is strictly blocked by active user steering directive.';
    }
    if (typeof parsePowerShellWriteFileFn === 'function') {
      const fw = parsePowerShellWriteFileFn(cmd);
      if (fw?.path) {
        for (const bf of blockedFiles) {
          if (isPathMatchingBlocked(fw.path, bf)) {
            return `Writing to '${fw.path}' via command is strictly forbidden by active user steering constraint ("${bf}").`;
          }
        }
      }
    }
    for (const bf of blockedFiles) {
      const bfEsc = bf.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const bfRegex = new RegExp(`(?:>|>>|Out-File|Set-Content|rm|del|remove-item)\\s+['"]?.*${bfEsc}['"]?`, 'i');
      if (bfRegex.test(cmd)) {
        return `Command modifying '${bf}' is strictly forbidden by active user steering constraint.`;
      }
    }
  }

  return null;
}

module.exports = {
  isReportOnlySteer,
  isExplicitCommandStopSteer,
  extractSteerConstraints,
  reconcileSteerContract,
  buildSteerDirectivePayload,
  isPathMatchingBlocked,
  checkSteerViolation
};
