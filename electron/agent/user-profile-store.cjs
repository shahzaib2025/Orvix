const fs = require('node:fs');
const path = require('node:path');

const defaultProfile = {
  name: 'mahdis',
  displayName: 'Mahdis',
  email: 'developer@orvix.local',
  phone: '+1 (555) 019-2834',
  occupation: 'Designer, student',
  company: 'Orvix Systems',
  website: 'https://orvix.dev',
  location: 'Global',
  timezone: 'UTC',
  language: 'English',
  interests: 'research, coding, music, chess',
  bio: '',
};

function resolveUserDataDir(dir) {
  if (dir) return dir;
  try {
    const { app } = require('electron');
    if (app && typeof app.getPath === 'function') {
      return app.getPath('userData');
    }
  } catch {
    // In test runners or worker contexts where electron is not loaded directly
  }

  const candidates = [];
  if (process.env.APPDATA) {
    candidates.push(path.join(process.env.APPDATA, 'Orvix'));
    candidates.push(process.env.APPDATA);
  }
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, 'Orvix'));
    candidates.push(process.env.LOCALAPPDATA);
  }
  if (process.env.HOME || process.env.USERPROFILE) {
    const home = process.env.HOME || process.env.USERPROFILE;
    candidates.push(path.join(home, 'AppData', 'Roaming', 'Orvix'));
    candidates.push(path.join(home, '.config', 'Orvix'));
    candidates.push(path.join(home, 'Library', 'Application Support', 'Orvix'));
  }
  candidates.push(path.join(process.cwd(), 'Orvix'));
  candidates.push(process.cwd());

  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'user-profile.json'))) {
      return candidate;
    }
  }

  return candidates[0] || path.join(process.cwd(), 'Orvix');
}

function profileFilePath(userDataDir) {
  return path.join(resolveUserDataDir(userDataDir), 'user-profile.json');
}

function sanitizeProfile(raw, fallback = defaultProfile) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const clean = { ...fallback };
  const allowedKeys = [
    'name', 'displayName', 'email', 'phone', 'occupation',
    'company', 'website', 'location', 'timezone', 'language',
    'interests', 'bio'
  ];

  for (const key of allowedKeys) {
    if (typeof source[key] === 'string') {
      clean[key] = source[key].trim().slice(0, key === 'bio' ? 500 : key === 'interests' ? 250 : 160);
    }
  }
  return clean;
}

function getUserProfile(userDataDir) {
  const file = profileFilePath(userDataDir);
  try {
    if (fs.existsSync(file)) {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      return sanitizeProfile(data);
    }
  } catch (error) {
    console.warn('[UserProfileStore] Failed to read profile from disk:', error.message);
  }
  return { ...defaultProfile };
}

function saveUserProfile(userDataDir, profile) {
  const file = profileFilePath(userDataDir);
  const clean = sanitizeProfile(profile);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tempFile = `${file}.tmp.${Date.now()}`;
    fs.writeFileSync(tempFile, JSON.stringify(clean, null, 2), 'utf8');
    fs.renameSync(tempFile, file);
    return { ok: true, profile: clean };
  } catch (error) {
    console.error('[UserProfileStore] Failed to write profile to disk:', error.message);
    return { ok: false, error: error.message };
  }
}

module.exports = {
  defaultProfile,
  getUserProfile,
  saveUserProfile,
  sanitizeProfile,
  profileFilePath,
};
