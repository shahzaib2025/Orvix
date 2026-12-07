const fs = require('node:fs');
const path = require('node:path');
const { setCustomAgents } = require('./subagent-registry.cjs');

const RESERVED = new Set(['general', 'explore']);
const ID_PATTERN = /^[a-z][a-z0-9_-]{1,40}$/;
const COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

function text(value, limit) {
  return String(value ?? '').trim().slice(0, limit);
}

function normalizeProfile(input, existingId = '') {
  const id = text(input?.id ?? existingId, 41).toLowerCase();
  if (!ID_PATTERN.test(id)) throw new Error('Profile ID must use lowercase letters, numbers, _ or - (2-41 characters).');
  if (RESERVED.has(id)) throw new Error('General and Explore are reserved built-in profiles.');
  const label = text(input?.label, 80) || id;
  const description = text(input?.description, 500);
  const prompt = text(input?.prompt, 20_000);
  const accessMode = input?.accessMode === 'Full access' ? 'Full access' : 'Plan';
  const isolation = input?.isolation === 'staging' ? 'staging' : 'shared';
  const tools = Array.isArray(input?.tools)
    ? [...new Set(input.tools.map(value => text(value, 80)).filter(Boolean))].slice(0, 120)
    : null;
  const modelId = text(input?.modelId, 200) || null;
  const thinkingVariant = text(input?.thinkingVariant, 60) || null;
  const temperature = Number.isFinite(input?.temperature)
    ? Math.max(0, Math.min(2, Number(input.temperature)))
    : null;
  const color = COLOR_PATTERN.test(String(input?.color ?? '')) ? String(input.color) : null;
  return {
    id,
    label,
    description,
    prompt,
    accessMode,
    isolation,
    tools,
    modelId,
    thinkingVariant,
    temperature,
    color,
  };
}

function createSubagentProfiles(app) {
  const target = path.join(app.getPath('userData'), 'subagent-profiles.json');

  function readAll() {
    try {
      const value = JSON.parse(fs.readFileSync(target, 'utf8'));
      const list = Array.isArray(value?.profiles) ? value.profiles : [];
      return list.map(item => normalizeProfile(item, item?.id)).filter(Boolean);
    } catch {
      return [];
    }
  }

  function writeAll(profiles) {
    const safe = profiles.map(profile => normalizeProfile(profile, profile.id));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const temp = `${target}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ version: 1, profiles: safe }, null, 2), { mode: 0o600 });
    try { fs.renameSync(temp, target); }
    catch (error) { try { fs.unlinkSync(temp); } catch {} throw error; }
    setCustomAgents(safe);
    return safe;
  }

  function list() {
    return writeAll(readAll());
  }

  function save(input) {
    const current = readAll();
    const editingId = text(input?.editingId ?? input?.id, 41).toLowerCase();
    const profile = normalizeProfile(input, editingId || input?.id);
    if (RESERVED.has(profile.id)) throw new Error('General and Explore are reserved built-in profiles.');
    const next = current.filter(item => item.id !== editingId && item.id !== profile.id);
    next.push(profile);
    next.sort((a, b) => a.label.localeCompare(b.label));
    writeAll(next);
    return profile;
  }

  function remove(id) {
    const key = text(id, 41).toLowerCase();
    if (RESERVED.has(key)) throw new Error('Built-in profiles cannot be deleted.');
    const next = readAll().filter(profile => profile.id !== key);
    writeAll(next);
    return true;
  }

  const profiles = readAll();
  setCustomAgents(profiles);
  return { list, save, remove, reset: () => writeAll([]) };
}

module.exports = { createSubagentProfiles, normalizeProfile };
