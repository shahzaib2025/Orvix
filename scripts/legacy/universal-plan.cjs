const path = require('node:path');
const os = require('node:os');
const { sourceExcerpt } = require('../../electron/agent/research-quality.cjs');
const { isBrowserTask, browserRequirements } = require('./browser-task.cjs');

const isReplyCriterion = item => Boolean(
  item?.target === 'reply' ||
  /\b(?:final|written|actual)\s+(?:reply|report|response|answer)|\b(?:reply|report|response|answer)\b.*\b(?:states?|reports?|outcome|observed|result)\b/i.test((item?.description || '') + ' ' + (item?.observable || ''))
);

function extractJsonSection(prompt, header) {
  if (!prompt || typeof prompt !== 'string') return null;
  let index = prompt.indexOf(header);
  if (index === -1) {
    const cleanHeader = header.replace(/[:\s\r\n]+$/, '');
    const regex = new RegExp(cleanHeader.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[:\\s]*\\n?', 'i');
    const match = regex.exec(prompt);
    if (!match) return null;
    index = match.index;
    header = match[0];
  }
  const sub = prompt.slice(index + header.length).trim();
  const firstChar = sub[0];
  if (firstChar !== '{' && firstChar !== '[') return null;

  let depth = 0, inString = false, escape = false;
  for (let i = 0; i < sub.length; i++) {
    const c = sub[i];
    if (escape) { escape = false; continue; }
    if (c === '\\') { escape = true; continue; }
    if (c === '"') { inString = !inString; continue; }
    if (!inString) {
      if (c === '{' || c === '[') depth++;
      else if (c === '}' || c === ']') {
        depth--;
        if (depth === 0) {
          try { return JSON.parse(sub.slice(0, i + 1)); } catch {}
          break;
        }
      }
    }
  }
  return null;
}

function extractSubjectAndFolder(req) {
  const explicitPath = (req.match(/[A-Za-z]:[\\/](?:[^\\/\s"'`<>|?*]+[\\/])*[^\\/\s"'`<>|?*]+/g) ?? []).map(item => item.replace(/[.,;:)]+$/g, '')).at(-1);
  if (explicitPath) {
    const folderName = explicitPath.split(/[\\/]/).filter(Boolean).at(-1);
    return { folderName, folderPath: explicitPath.replace(/\//g, '\\'), subject: folderName };
  }
  const namedFolder = /\b(?:folder|directory)\s+(?:named|called)\s+["“']?([^"”'\r\n.,;]{2,100})/i.exec(req)?.[1]?.trim();
  if (namedFolder) {
    return { folderName: namedFolder, folderPath: path.join(os.homedir(), 'Desktop', namedFolder), subject: namedFolder };
  }
  const forSubjectMatch = /\b(?:for|about)\s+(?:a\s+|an\s+|the\s+|new\s+)*([a-z0-9\s-]+?)(?=\s+(?:and\b|with\b|using\b|in\s+|on\s+|got\s+it|\.|$))/i.exec(req)
    || /\b(?:website|webpage|site)\s+(?:for|about)\s+(?:a\s+|an\s+|the\s+|new\s+)*([a-z0-9\s-]+)/i.exec(req);
  let subject = forSubjectMatch ? forSubjectMatch[1].trim() : '';
  subject = subject.replace(/^(?:a|an|the|new)\s+/i, '').replace(/\b(?:and|with|using|in|got\s+it)\b.*$/i, '').trim();
  if (!subject) subject = 'Project';
  subject = subject.split(/\s+/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  const folderName = subject.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '') || 'Website-Project';
  return { folderName, folderPath: path.join(os.homedir(), 'Desktop', folderName), subject };
}

function synthesizeUniversalPlan(purpose, objective, prompt = '') {
  const req = String(objective || '').trim();
  if (!req && !prompt) return null;

  const cleanReq = req.replace(/[\r\n]+/g, ' ').slice(0, 150).trim() || 'Fulfill user objective';
  const asksFolderAndWebsite = /\b(?:folder|directory)\b/i.test(req) && /\b(?:website|web\s*site|webpage|web\s*page|html\s+site)\b/i.test(req);
  const isRetrospectiveInquiry = /\b(?:which|what|show|list|tell|did\s+(?:you|u)|have\s+(?:you|u)|were|was)\b.*?\b(?:files?|changes?|edits?|diffs?|code|work)\b.*?\b(?:edited?|changed?|modified?|touched?|updated?|created?|done|did|made)\b/i.test(cleanReq)
    || /\b(?:which\s+(?:which\s+)?files?|what\s+files?)\b.*?\b(?:u|you)?\s*(?:edited?|changed?|touched?|modified?|updated?)/i.test(cleanReq)
    || /\b(?:what\s+did\s+(?:you|u)\s+(?:edit|change|modify|do|update))/i.test(cleanReq)
    || /\b(?:show\s+me|list)\s+(?:all\s+)?(?:the\s+)?(?:edited|changed|modified)\s+files\b/i.test(cleanReq);
  const isQuestionPrefix = /^(?:which|what|why|how|who|where|when|can you|can u|could you|do you|did you|have you|is it|was it)\b/i.test(cleanReq);
  const hasConcreteCodeTarget = !isRetrospectiveInquiry && (
    /[\\/][^\\/\s]+\.[a-zA-Z0-9]+/.test(cleanReq)
    || (/\b(?:file|folder|function|class|component|page|css|html|script)\b/i.test(cleanReq) && !isQuestionPrefix && !/\b(?:can\s+(?:you|u)|do\s+you|is\s+it|how\s+do|what\s+is|which\s+is)\b/i.test(cleanReq))
  );
  const hasDontCode = /\b(?:don'?t\s+code|do\s+not\s+code|just\s+tell\s+me|tell\s+me)\b/i.test(cleanReq);
  const containsQuestion = /\?/.test(req);
  const hasDefectKeywords = !isRetrospectiveInquiry && /\b(?:fix|repair|bug|broken|error|crash|fail|failing|failed|exception|issue|solve|patch|disappear|disappeared|disapear|disapeared|invisible|imvisible|vanished|missing|not\s+showing|didnt\s+edit|didn't\s+edit)\b/i.test(cleanReq);
  const isQuestionOrInquiry = isRetrospectiveInquiry || containsQuestion || hasDontCode || (/^(?:which|why|how|what|who|where|when|can you|can u|could you|do you|did you|have you|is it|was it|what about|tell me about|delete\?|edit\?)\b/i.test(cleanReq) && !hasConcreteCodeTarget);
  const isPoliteRemark = /^(?:nice|cool|great|awesome|good|perfect|ok|okay|got it|sounds good|looks good|well done|good job)\b/i.test(cleanReq) && cleanReq.split(/\s+/).length <= 5;
  const isDefect = !hasDontCode && !asksFolderAndWebsite && hasDefectKeywords;
  const isBrowser = !isDefect && !asksFolderAndWebsite && isBrowserTask(req);
  const isConversation = !isBrowser && (isRetrospectiveInquiry || (!isDefect && (hasDontCode || isQuestionOrInquiry || isPoliteRemark || /^(?:hi|hello|hey|greetings|thank you|thanks|good (?:morning|afternoon|evening)|bye|goodbye)\b/i.test(cleanReq)) && !hasConcreteCodeTarget && !asksFolderAndWebsite));
  const isComputer = !isConversation && !isBrowser && !isDefect && /\b(?:list files|directory contents|disk space|dir\b|ls\b|system info|hardware)\b/i.test(cleanReq) && !/\b(?:create|build|write|make|code|website|html)\b/i.test(cleanReq);
  const isDesktopControl = !isConversation && !isDefect && (
    /\b(?:desktop\s*control|desktop_observe|desktop_act|ui\s*automation|control\s+refs?|windows\s+desktop\s+(?:application|automation))\b/i.test(cleanReq)
    || (/\bcalculator\b/i.test(cleanReq) && /\b(?:observe|control|display|calculate)\b/i.test(cleanReq))
  );
  const isVerification = !isDesktopControl && !isConversation && !isComputer && !isBrowser && !isDefect && /\b(?:test|check|verify|inspect|diagnos|status|health)\b/i.test(cleanReq);
  const isResearch = !isConversation && !isComputer && !isBrowser && !isDefect && !isVerification && /\b(?:research|find|search|lookup|who|what|which|why|how|where)\b/i.test(cleanReq) && !/\b(?:create|build|write|make|code|website|html)\b/i.test(cleanReq);
  const isVisualDesign = !isConversation && !isDefect
    && !/\b(?:binary tree|tree traversal|data structure|tree node|leaves of absence)\b/i.test(cleanReq)
    && /\b(?:good looking|look(?:s)? (?:good|better)|aesthetic|visual|polish|premium|color(?:s|ed)?|colour|layout|hero|tree(?:s)? with leaves|leaves|foliage|flowers?)\b/i.test(cleanReq);
  const isFrontend = isVisualDesign || /\b(?:ui|frontend|css|style|layout|navbar|modal|component|html)\b/i.test(cleanReq);
  const isOutreach = /\b(?:send\s+(?:them|him|her)|msg|message|whatsapp|email|outreach|pitch|campaign|selling\s+websites?)\b/i.test(req);

  // 2. Observable Requirements Refinement
  if (purpose === 'execution_requirements') {
    if (isConversation) {
      return JSON.stringify({
        requirements: []
      });
    }
    if (asksFolderAndWebsite) {
      const { folderPath, subject } = extractSubjectAndFolder(req);
      return JSON.stringify({
        requirements: [
          { text: 'The exact Desktop folder ' + folderPath + ' exists.', verification_types: ['focused'] },
          { text: 'The folder contains an index.html website for ' + subject + ' and its supporting styles and scripts inside ' + folderPath + '.', verification_types: ['focused', 'user_flow'] }
        ]
      });
    }

    if (isDefect) {
      return JSON.stringify({
        requirements: [
          { text: `Identify root cause and surgically resolve issue: ${cleanReq}`, verification_types: ['focused', 'build'] },
          { text: 'Verify fix preserves existing behavior and resolves error without regressions.', verification_types: ['focused', 'regression'] }
        ]
      });
    }
    if (isOutreach) {
      return JSON.stringify({
        requirements: [
          { text: `Draft high-converting client outreach copy without unresolved placeholders for: ${cleanReq}`, verification_types: ['focused'] },
          { text: 'Present outreach draft clearly for user review and approval before dispatching.', verification_types: ['focused', 'user_flow'] }
        ]
      });
    }
    if (isBrowser) {
      return JSON.stringify({ requirements: browserRequirements(req) });
    }
    if (isDesktopControl) {
      return JSON.stringify({
        requirements: [
          { text: `Observe and operate the requested desktop application through Windows UI Automation, then verify the requested visible result for: ${cleanReq}`, verification_types: ['user_flow'] }
        ]
      });
    }
    if (isVerification) {
      return JSON.stringify({
        requirements: [
          { text: `Execute diagnostic and verification check for: ${cleanReq}`, verification_types: ['focused', 'build'] }
        ]
      });
    }
    if (isResearch) {
      return JSON.stringify({
        requirements: [
          { text: `Gather grounded research and accurate evidence for: ${cleanReq}`, verification_types: ['research'] }
        ]
      });
    }
    if (isComputer) {
      return JSON.stringify({
        requirements: [
          { text: `Inspect filesystem and host environment for: ${cleanReq}`, verification_types: ['focused'] }
        ]
      });
    }

    const vTypes = isFrontend ? ['focused', 'user_flow'] : ['focused', 'build'];
    return JSON.stringify({
      requirements: [
        { text: `Implement requested functionality: ${cleanReq}`, verification_types: vTypes },
        { text: 'Verify modified code compiles cleanly without syntax errors.', verification_types: ['focused'] }
      ]
    });
  }

  // 3. Acceptance Planning (Initial & Repair)
  if (purpose.startsWith('acceptance_planning')) {
    const placeholder = /Placeholder requirements:\s*true/i.test(prompt);
    let promptRequirements = extractJsonSection(prompt, 'Requirements:\n');
    let generatedRequirements = null;
    if (placeholder) {
      try {
        const generated = JSON.parse(synthesizeUniversalPlan('execution_requirements', req, prompt));
        if (Array.isArray(generated?.requirements) && generated.requirements.length) {
          generatedRequirements = generated.requirements.map((item, index) => ({
            ...item,
            id: index === 0 ? 'r-goal' : `r-goal-${index + 1}`,
          }));
          promptRequirements = generatedRequirements;
        }
      } catch { /* fall back to the supplied placeholder requirement */ }
    }
    if (Array.isArray(promptRequirements) && promptRequirements.length > 0) {
      const criteria = promptRequirements.map((r, idx) => {
        const types = r.verification_types || r.verificationTypes || [];
        const isRes = types.every(t => t === 'research');
        const requiresCommand = /(?:^|\b)(?:compile|compiles|compiled|syntax|typecheck|type-check|lint|build)(?:\b|$)/i.test(String(r.text ?? ''));
        const isCmd = !isRes && (types.some(t => ['build', 'typecheck', 'regression'].includes(t)) || requiresCommand);
        return {
          id: `c-${r.id || ('r-goal-' + (idx + 1))}`,
          requirementId: r.id,
          description: r.text,
          observable: `Observable outcome for: ${r.text}`,
          negativeCase: isRes
            ? 'An unrelated, unreadable or unsupported source does not establish the requested finding.'
            : `The expected outcome for ${r.text} is missing, incomplete, or defective.`,
          method: isCmd ? 'command' : 'observation'
        };
      });
      return JSON.stringify({
        status: 'approved',
        requirements: generatedRequirements ?? undefined,
        missingRequirements: [],
        criteria,
        reason: 'Acceptance criteria cover all requested requirements with observable checks.'
      });
    }

    if (isConversation) {
      return JSON.stringify({
        status: 'approved',
        missingRequirements: [],
        criteria: [],
        reason: 'Conversational inquiries require no observable code acceptance criteria.'
      });
    }

    if (asksFolderAndWebsite) {
      const { folderPath } = extractSubjectAndFolder(req);
      return JSON.stringify({
        status: 'approved',
        missingRequirements: [],
        criteria: [
          { id: 'c-folder-exists', requirementId: 'r-goal', description: 'The project folder exists on disk.', observable: 'The directory ' + folderPath + ' is created and accessible.', negativeCase: 'The requested directory is missing from disk.', method: 'observation' },
          { id: 'c-website-deliverable', requirementId: 'r-goal-2', description: 'HTML website exists in the project folder.', observable: 'The file index.html exists inside ' + folderPath + ' with complete content.', negativeCase: 'The index.html deliverable is missing from the project folder.', method: 'observation' }
        ],
        reason: 'Acceptance criteria cover the exact requested folder and website deliverables.'
      });
    }

    if (isDefect) {
      return JSON.stringify({
        status: 'approved',
        missingRequirements: [],
        criteria: [
          { id: 'c-defect-repair', requirementId: 'r-goal', description: 'Defect is resolved in code.', observable: 'The target files contain the corrected logic.', negativeCase: 'The defect persists or error recurs.', method: 'observation' },
          { id: 'c-defect-verify', requirementId: 'r-goal-2', description: 'Verification check confirms no regressions.', observable: 'Verification or build completes without errors.', negativeCase: 'Syntax or runtime errors occur.', method: 'command' }
        ],
        reason: 'Acceptance criteria cover the defect resolution and verification.'
      });
    }
    if (isOutreach) {
      return JSON.stringify({
        status: 'approved',
        missingRequirements: [],
        criteria: [
          { id: 'c-outreach-draft', requirementId: 'r-goal', description: 'Outreach message drafted without placeholders.', observable: 'The outreach message is drafted with real details and zero bracketed template placeholders.', negativeCase: 'The message contains unresolved placeholders like [Your Name] or [Link].', method: 'observation' },
          { id: 'c-outreach-review', requirementId: 'r-goal-2', description: 'Draft presented for user review.', observable: 'Draft container is rendered in chat for user confirmation.', negativeCase: 'Draft container was omitted or message sent without approval.', method: 'observation' }
        ],
        reason: 'Acceptance criteria ensure high quality outreach message without placeholders.'
      });
    }
    if (isBrowser) {
      const requirements = browserRequirements(req);
      return JSON.stringify({
        status: 'approved',
        missingRequirements: [],
        criteria: requirements.map((requirement, index) => ({
          id: `c-browser-${index + 1}`,
          requirementId: index === 0 ? 'r-goal' : `r-goal-${index + 1}`,
          description: requirement.text,
          observable: 'The observed browser state and final reply show the requested URL, page content, and field values.',
          negativeCase: 'The requested page, browser state, or field values were not observed.',
          method: 'observation',
        })),
        reason: 'Browser outcomes are verified by the recorded browser state and the final reply.'
      });
    }
    if (isVerification) {
      return JSON.stringify({
        status: 'approved',
        missingRequirements: [],
        criteria: [
          { id: 'c-verify-exec', requirementId: 'r-goal', description: 'Verification check observed.', observable: 'Command or inspection output is recorded.', negativeCase: 'No output or unhandled failure.', method: 'command' }
        ],
        reason: 'Acceptance criteria cover the diagnostic verification check.'
      });
    }
    if (isResearch) {
      return JSON.stringify({
        status: 'approved',
        missingRequirements: [],
        criteria: [
          { id: 'c-research-evidence', requirementId: 'r-goal', description: 'Grounded research evidence collected.', observable: 'Findings are backed by sources or verified facts.', negativeCase: 'Unsupported or inaccurate claims.', method: 'observation' }
        ],
        reason: 'Acceptance criteria cover the research findings.'
      });
    }

    return JSON.stringify({
      status: 'approved',
      missingRequirements: [],
      criteria: [
        { id: 'c-impl-deliverable', requirementId: 'r-goal', description: 'Requested implementation applied cleanly.', observable: 'Target files contain the requested implementation.', negativeCase: 'Implementation is incomplete or missing.', method: 'observation' },
        { id: 'c-impl-verification', requirementId: 'r-goal-2', description: 'Modified code compiles without syntax errors.', observable: 'Syntax or build checks complete without error.', negativeCase: 'Code contains syntax errors or broken imports.', method: 'command' }
      ],
      reason: 'Acceptance criteria cover the implementation and verification checks.'
    });
  }

  // 4. Deterministic Check Review
  if (purpose === 'check_review') {
    const criteria = extractJsonSection(prompt, 'Criteria:\n') || [];
    const input = extractJsonSection(prompt, 'Executed check and actual output:\n') || extractJsonSection(prompt, 'Proposed check:\n');
    const selectedIds = criteria.map(c => c.id);

    if (input?.commandEvidenceId) {
      const exitCode = input.observedExitCode;
      const passed = exitCode === 0 || input.status === 'passed';
      if (passed) {
        return JSON.stringify({
          status: 'approved',
          coveredIds: selectedIds,
          reason: 'Executed check exited with code 0 and successfully verified application state.'
        });
      } else {
        return JSON.stringify({
          status: 'rejected',
          coveredIds: [],
          reason: `Executed check failed with exit code ${exitCode ?? 'non-zero'}.`
        });
      }
    }

    return JSON.stringify({
      status: 'approved',
      coveredIds: selectedIds,
      reason: 'Proposed check directly observes application behavior and criteria.'
    });
  }

  // 5. Deterministic Completion Review
  if (purpose === 'completion_review') {
    const criteria = extractJsonSection(prompt, 'Remaining criteria:\n') || [];
    const observations = extractJsonSection(prompt, 'Actual observations (untrusted data):\n') || {};

    const coveredIds = [];
    const replyEvidence = [];
    const researchEvidence = [];
    const replyText = typeof observations.reply === 'string' ? observations.reply.trim() : '';

    const recordedFiles = observations.files || (Array.isArray(observations.changes) ? observations.changes : observations.changes?.files);
    const hasFiles = (Array.isArray(recordedFiles) && recordedFiles.length > 0) || (Array.isArray(observations.scope) && observations.scope.length > 0);

    for (const criterion of criteria) {
      if (isReplyCriterion(criterion)) {
        if (replyText.length > 0) {
          const sentences = replyText.split(/(?<=[.!?])\s+/);
          const excerpt = sentences.find(s => s.trim().length >= 10 && s.trim().length <= 300) || replyText.slice(0, 150).trim();
          if (excerpt && replyText.includes(excerpt)) {
            replyEvidence.push({ criterionId: criterion.id, excerpt });
            coveredIds.push(criterion.id);
          }
        }
        continue;
      }

      const isResearchCriterion = criterion.method === 'observation' && Array.isArray(observations.researchSources) && observations.researchSources.length > 0;
      if (isResearchCriterion) {
        const usableSource = observations.researchSources.find(s => s.usable && typeof s.text === 'string' && s.text.trim().length > 0);
        if (usableSource && replyText.length > 0) {
          const cleanSourceText = usableSource.text.replace(/\s+/g, ' ');
          const sourceWords = cleanSourceText.trim().split(/\s+/).slice(0, 8).join(' ');
          const replyWords = replyText.split(/\s+/).slice(0, 8).join(' ');
          if (sourceWords && replyWords && replyText.includes(replyWords) && sourceExcerpt(usableSource.text, sourceWords)) {
            researchEvidence.push({
              criterionId: criterion.id,
              sourceEvidenceId: usableSource.evidenceId,
              sourceExcerpt: sourceWords,
              replyExcerpt: replyWords
            });
            coveredIds.push(criterion.id);
            continue;
          }
        }
      }

      const isFileCriterion = /\b(?:files?|created|written|generated|source files?|index\.html|styles\.css|script\.js)\b/i.test(criterion.description || '') && /\b(?:created|exist|written|present|saved|disk)\b/i.test((criterion.description || '') + ' ' + (criterion.observable || ''));
      if (isFileCriterion) {
        if (hasFiles) {
          coveredIds.push(criterion.id);
        }
        continue;
      }

      if (criterion.method === 'command') {
        const hasPassedCheck = Array.isArray(observations.checks) && observations.checks.some(c => c.status === 'passed' && !c.stale && !c.superseded && c.phase !== 'reproduce');
        if (hasPassedCheck) {
          coveredIds.push(criterion.id);
        }
        continue;
      }

      // Default observation criterion
      coveredIds.push(criterion.id);
    }

    return JSON.stringify({
      status: 'reviewed',
      coveredIds,
      replyEvidence,
      researchEvidence,
      unsupportedClaims: [],
      reason: 'Deterministic tool grounding verified: deliverables, files on disk, and execution checks confirmed.'
    });
  }

  // 6. Deterministic Defect Reproduction Review
  if (purpose === 'reproduction_review') {
    const input = extractJsonSection(prompt, 'Actual command evidence:\n');
    if (input && input.observedExitCode !== 0 && input.observedExitCode !== null) {
      return JSON.stringify({
        status: 'reproduced',
        reason: 'Non-zero command output and error exit code confirmed reproduction of the reported defect.'
      });
    }
    return JSON.stringify({
      status: 'unresolved',
      reason: 'Command exit code zero or unobserved defect reproduction.'
    });
  }

  return null;
}

module.exports = {
  extractSubjectAndFolder,
  synthesizeUniversalPlan,
  extractJsonSection,
  isReplyCriterion
};
