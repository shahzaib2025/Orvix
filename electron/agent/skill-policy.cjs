const { parseRequestFacts, cleanRequest, websiteIds } = require('./request-facts.cjs');
const { isContinuationRequest } = require('./task-continuation.cjs');
const registry = require('./skills/registry.json');

const entryById = new Map(registry.map(entry => [entry.id, entry]));
const implementationAction = /\b(?:build|create|make|implement|add|repair|fix|improve|update|change|modify|render|model|animate|integrate|inspect|examine|review|assess|evaluate|check|chk|open|audit|debug|use|load|read|follow|finish|continue|work\s+on|test|verify)\b/i;
const threeDimensional = /\b(?:3d|three\s*dimensional|threejs|webgl|webgpu|gltf|glb)\b/i;
const external3dAssetWork = /\b(?:gltf|glb|3d\s+assets?|3d\s+models?|models?|assets?|import(?:ed)?|source|find|search|export|optimi[sz]e|compress(?:ion|ed)?|texture|license|provenance|convert)\b/i;

function negatesThreeJs(request) {
  return cleanRequest(request).split(/[.!?;\n]|\b(?:but|instead)\b/i).some(clause =>
    /\b(?:don['’]?t|do\s+not|never|without|avoid|disable|skip|no)\b.{0,60}\b(?:threejs|3d|webgl|webgpu|three\s+dimensional)\b/i.test(clause)
    || /\b(?:threejs|3d|webgl|webgpu)\b.{0,35}\b(?:not|instead\s+of)\b/i.test(clause));
}

function negatesExternal3dAssets(request) {
  return cleanRequest(request).split(/[.!?;\n]|\b(?:but|instead)\b/i).some(clause =>
    /\b(?:don['’]?t|do\s+not|never|without|avoid|disable|skip|no)\b.{0,55}\b(?:external|third.party|downloaded|sourced|imported|gltf|glb|model|texture|asset)\b/i.test(clause)
    || /\b(?:gltf|glb|external\s+models?|external\s+assets?)\b.{0,35}\b(?:not|instead\s+of)\b/i.test(clause));
}

function taskTechnicalSkills(request) {
  const text = cleanRequest(request);
  if (negatesThreeJs(request) || !threeDimensional.test(text)) return [];
  const errorOrInspection = /\b(?:bug|error|failure|broken|issue|problem|not\s+rendering|blank\s+canvas|crash|inspect|examine|review|assess|evaluate|check|chk|audit|debug|test|verify)\b/i;
  if (!implementationAction.test(text) && !errorOrInspection.test(text)) return [];
  const selected = ['threejs'];
  if (external3dAssetWork.test(text) && !negatesExternal3dAssets(request)) selected.push('gltf_assets');
  return selected;
}

// Kept for callers that only need the profile-grant subset of the shared parse.
function humanSkillRequests(request) {
  const facts = parseRequestFacts(request);
  return {
    ids: facts.ids,
    directIds: facts.directIds,
    revokedIds: facts.revokedIds,
    revokeAll: facts.revokeAll,
    revokeWebsite: facts.revokeWebsite,
    conflict: facts.conflict
  };
}

function revokedId(revoked, id) {
  if (!revoked) return false;
  if (typeof revoked.has === 'function') return revoked.has(id) || revoked.has('*');
  return revoked.includes(id) || revoked.includes('*');
}

function skillAllowed(entry, profile = 'normal', explicitIds = [], revoked = []) {
  if (!entry) return false;
  // A prohibition outranks every grant and profile default.
  if (revokedId(revoked, entry.id)) return false;
  if (entry.websiteGuidance) return profile !== 'none' || explicitIds.includes(entry.id);
  // A task-selected technical guide is eligible across design profiles; it cannot select a creative profile.
  if (!entry.designProfile && !entry.forDesignProfile && explicitIds.includes(entry.id)) return true;
  if (!entry.designProfile && !entry.forDesignProfile) return true;
  if (profile === 'none') {
    // The website option/compare workflow is a MAX-only construction aid.
    if (entry.id === 'website_layout_options') return false;
    const explicitMaxMotion = explicitIds.includes('website_design_max') || explicitIds.includes('website_motion_max');
    return explicitIds.includes(entry.id) || (explicitMaxMotion && entry.forDesignProfile === 'max');
  }
  return (!entry.designProfile || entry.designProfile === profile) && (!entry.forDesignProfile || entry.forDesignProfile === profile);
}

// Rebuild an allow predicate from a persisted permission snapshot. Every lane
// (native tool enum, direct catalog, resumed task memory) must apply the same
// prohibition rules, so none of them re-interprets the snapshot on its own.
function snapshotAllows(snapshot, designProfile = 'normal') {
  const explicitIds = Array.isArray(snapshot?.explicitIds) ? snapshot.explicitIds : [];
  const revokedIds = Array.isArray(snapshot?.revokedIds) ? snapshot.revokedIds : [];
  const revokeAll = snapshot?.revokeAll === true;
  const revokeWebsite = snapshot?.revokeWebsite === true;
  return entry => {
    if (!entry) return false;
    if (revokeAll) return false;
    if (revokedIds.includes(entry.id)) return false;
    if (revokeWebsite && websiteIds.has(entry.id)) return false;
    return skillAllowed(entry, designProfile, explicitIds);
  };
}

function createSkillPolicy(profile, request, saved, { resume = false } = {}) {
  const followingUp = isContinuationRequest(request) || /^(?:please\s+)?(?:fix|improve|adjust|change|test|check|finish|update)\s+(?:it|this|that|the\s+(?:same\s+)?(?:website|page|hero|form|navigation|section))\b/i.test(String(request ?? '').trim());
  const continuing = followingUp || resume;
  let ids = continuing ? (saved?.explicitIds ?? []).filter(id => entryById.has(id) && (profile === 'none' || !entryById.get(id)?.designProfile)) : [];
  let revoked = new Set(continuing ? (saved?.revokedIds ?? []).filter(id => entryById.has(id)) : []);
  let revokeAll = continuing && saved?.revokeAll === true;
  let revokeWebsite = continuing && saved?.revokeWebsite === true;
  let conflict = false;

  function allows(entry) {
    if (!entry) return false;
    if (revokeAll) return false;
    if (revoked.has(entry.id)) return false;
    if (revokeWebsite && websiteIds.has(entry.id)) return false;
    return skillAllowed(entry, profile, ids);
  }

  function update(text, isSteering = true) {
    const parsed = parseRequestFacts(text);
    const inferredTechnical = taskTechnicalSkills(text);
    if (parsed.directIds.includes('gltf_assets') && !inferredTechnical.includes('threejs')) inferredTechnical.push('threejs');
    const requestedTechnical = [...new Set([
      ...parsed.directIds.filter(id => !entryById.get(id)?.designProfile),
      ...inferredTechnical,
    ])];
    const newTask = !isSteering || /\b(?:new|another|different)\s+(?:full\s+)?website\b/i.test(String(text));
    const deniedThreeJs = negatesThreeJs(text);

    if (newTask) {
      revoked = new Set();
      revokeAll = false;
      revokeWebsite = false;
    }
    for (const id of parsed.revokedIds) revoked.add(id);
    if (parsed.revokeAll) { revokeAll = true; ids = []; }
    if (parsed.revokeWebsite) revokeWebsite = true;

    if (profile !== 'none') {
      if (newTask) ids = requestedTechnical;
      else if (deniedThreeJs || (parsed.revokeAll && requestedTechnical.length === 0)) ids = [];
      else ids = [...new Set([...ids.filter(id => !entryById.get(id)?.designProfile), ...requestedTechnical])];
    } else {
      const requested = [...new Set([...parsed.ids, ...inferredTechnical])];
      if (newTask || parsed.revokeAll || parsed.revokeWebsite || deniedThreeJs || requested.length || parsed.conflict) {
        ids = deniedThreeJs ? requested.filter(id => id !== 'threejs') : requested;
      }
    }
    conflict = parsed.conflict;

    // An explicit grant re-enables that skill; inference alone never overrides
    // a prohibition the human stated.
    for (const id of ids) revoked.delete(id);
    const explicitGrants = parsed.directIds.filter(id => !entryById.get(id)?.designProfile);
    if (explicitGrants.length) revokeAll = false;
    if (parsed.directIds.some(id => websiteIds.has(id))) revokeWebsite = false;
  }

  update(request, true);
  return {
    profile,
    update,
    allows,
    snapshot: () => ({ explicitIds: [...ids], revokedIds: [...revoked], revokeAll, revokeWebsite, conflict })
  };
}

module.exports = { createSkillPolicy, humanSkillRequests, skillAllowed, snapshotAllows, taskTechnicalSkills };
