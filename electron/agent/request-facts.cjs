// Shared natural-language facts for skill decisions.
//
// Authorization (skill-policy.cjs) and relevance routing (task-skill-router.cjs)
// must derive their inputs from the same parse. They may reach different
// decisions, but they must not disagree about what the human actually said.
const registry = require('./skills/registry.json');

const entryById = new Map(registry.map(entry => [entry.id, entry]));
const websiteIds = new Set(registry.filter(entry => entry.designProfile || entry.forDesignProfile || entry.websiteGuidance).map(entry => entry.id));

const NEGATION = /\b(?:don['’]?t|do\s+not|does\s+not|never|stop|without|avoid|disable|no\s+longer)\b/i;
const ACTIVATION = /\b(?:use|load|read|apply|enable|follow)\b/i;
const META = /\b(?:how\s+to|explain|example|quoted|whether|what\s+happens)\b/i;
const SKILL_NOUN = /\bskills?\b/i;
const ANY_SKILLS = /\b(?:any|all)\s+skills?\b/i;
const QUALIFIED_SKILLS = /\b(?:website|design|creative|topic|technical|bundled|registered|profile)\s+skills?\b/i;
const WEBSITE_SCOPE = /\b(?:website|design|creative|profile)\b/i;

// Verbs that describe work. Kept in one place so both parsers agree on what
// counts as an action; `chk` is a deliberate alias of `check`.
const ACTION_VERB = String.raw`(?:plan|develop|propose|draw|show|visualize|explain|add|create|build|make|edit|implement|change|modify|write|remove|delete|extend|migrate|repair|fix|debug|inspect|examine|review|assess|evaluate|critique|refine|improve|update|test|verify|check|chk|research|investigate|compare|find|search|why|diagnose|refactor|render|model|animate|integrate|open|audit|follow|finish|continue|work\s+on)`;
const IMPLEMENTATION_VERB = String.raw`(?:add|build|create|edit|implement|change|modify|refactor|repair|fix|update|write|remove|delete|extend|migrate|chk)`;

// A prohibited action must not feed task inference. Mask only the negation and
// the verb it governs, so subject nouns ("website") still count while the
// prohibited action itself does not. `stop` is excluded here because it also
// appears in terminal instructions ("report results and stop").
const NEGATED_ACTION = new RegExp(
  String.raw`\b(?:don['’]?t|do\s+not|does\s+not|never|without|avoid|disable|no\s+longer)\b[^.!?;\n]{0,60}?\b${ACTION_VERB}\b`,
  'gi'
);

function cleanRequest(request) {
  return String(request ?? '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`([^`]*)`/g, (_, id) => {
      const normalized = id.replace(/\bthree\s*\.?\s*js\b/gi, 'threejs');
      return websiteIds.has(normalized) ? normalized : '';
    })
    .replace(/"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’|(?<!\w)'[^'\n]*'(?!\w)/g, '')
    .replace(/^\s*>.*$/gm, '')
    .replace(/\bthree\s*\.\s*js\b/gi, 'threejs')
    .replace(/\bthree\s+js\b/gi, 'threejs');
}

function splitClauses(text) {
  return String(text ?? '').split(/[.!?;\n]|\b(?:but|instead)\b/i);
}

function escaped(id) {
  return id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Profile-aware naming rules. A creative profile can be named directly
// ("website_design_max"), by profile word ("the MAX website skill"), or via the
// GLTF pipeline phrase. These narrow rules prevent ordinary prose from granting
// a creative profile.
function namedSkills(clause) {
  const names = [];
  for (const entry of registry) {
    if (!websiteIds.has(entry.id)) continue;
    const id = escaped(entry.id);
    const namedId = new RegExp('\\b' + id + '\\b', 'i').test(clause)
      && (entry.id.startsWith('website_') || SKILL_NOUN.test(clause) || new RegExp('\\$' + id + '\\b', 'i').test(clause));
    const namedProfile = entry.designProfile && new RegExp('\\b(?:' + (entry.designProfile === 'normal' ? 'default|normal' : entry.designProfile) + ')\\s+(?:website\\s+)?(?:design\\s+)?skill\\b|\\b(?:website\\s+)?design\\s+(?:' + entry.designProfile + ')\\s+skill\\b', 'i').test(clause);
    const namedGltfGuide = entry.id === 'gltf_assets' && /\b(?:gltf|glb|3d\s+assets?|3d\s+models?)\b.{0,35}\b(?:asset\s+)?(?:sourcing\s+)?(?:skill|guide|pipeline)\b|\b(?:skill|guide|pipeline)\b.{0,35}\b(?:gltf|glb|3d\s+assets?)\b/i.test(clause);
    if (namedId || namedProfile || namedGltfGuide) names.push(entry.id);
  }
  return names;
}

// Any registered id literally present. Used for prohibitions, where the human
// naming the skill is enough to revoke it.
function literalSkills(clause) {
  const names = [];
  for (const entry of registry) {
    const id = escaped(entry.id);
    if (new RegExp('\\b' + id + '\\b', 'i').test(clause) || new RegExp('\\$' + id + '\\b', 'i').test(clause)) names.push(entry.id);
  }
  return names;
}

function parseRequestFacts(request) {
  const text = cleanRequest(request);
  const requested = new Set();
  const directlyRequested = new Set();
  const literalIds = new Set();
  const revoked = new Set();
  let revokeAll = false;
  let revokeWebsite = false;

  for (const clause of splitClauses(text)) {
    if (NEGATION.test(clause)) {
      const named = literalSkills(clause);
      if (named.length || SKILL_NOUN.test(clause)) {
        if (!named.length) {
          if (ANY_SKILLS.test(clause)) {
            revokeAll = true;
            requested.clear(); directlyRequested.clear(); literalIds.clear();
          } else if (QUALIFIED_SKILLS.test(clause) && WEBSITE_SCOPE.test(clause)) {
            revokeWebsite = true;
            for (const id of [...requested]) if (websiteIds.has(id)) requested.delete(id);
            for (const id of [...directlyRequested]) if (websiteIds.has(id)) directlyRequested.delete(id);
            for (const id of [...literalIds]) if (websiteIds.has(id)) literalIds.delete(id);
          } else {
            revokeAll = true;
            requested.clear(); directlyRequested.clear(); literalIds.clear();
          }
        }
        for (const id of named) {
          requested.delete(id);
          directlyRequested.delete(id);
          revoked.add(id);
          // MAX carries its technical guides; revoking it revokes them too.
          if (id === 'website_design_max') {
            requested.delete('website_motion_max');
            directlyRequested.delete('website_motion_max');
            revoked.add('website_motion_max');
          }
        }
        continue;
      }
    }
    if (META.test(clause)) continue;
    if (ACTIVATION.test(clause)) {
      for (const id of namedSkills(clause)) { requested.add(id); directlyRequested.add(id); literalIds.add(id); revoked.delete(id); }
      // Technical skills need the word "skill" so ordinary prose such as
      // "use this research" cannot grant one.
      if (SKILL_NOUN.test(clause)) {
        for (const id of literalSkills(clause)) {
          literalIds.add(id);
          if (websiteIds.has(id)) continue;
          requested.add(id); directlyRequested.add(id); revoked.delete(id);
        }
      }
    }
  }

  const creative = [...requested].filter(id => entryById.get(id)?.designProfile);
  const conflict = creative.length > 1;
  if (conflict) { requested.clear(); directlyRequested.clear(); literalIds.clear(); }
  if (requested.has('website_design_max')) for (const entry of registry.filter(item => item.forDesignProfile === 'max')) requested.add(entry.id);

  return {
    text,
    // Text used for task inference: prohibited actions removed, subjects kept.
    inferenceText: text.replace(NEGATED_ACTION, ' '),
    clauses: splitClauses(text),
    ids: [...requested],
    directIds: [...directlyRequested],
    literalIds: [...literalIds],
    revokedIds: [...revoked],
    revokeAll,
    revokeWebsite,
    conflict
  };
}

module.exports = { parseRequestFacts, cleanRequest, namedSkills, literalSkills, websiteIds, NEGATION, ACTION_VERB, IMPLEMENTATION_VERB };
