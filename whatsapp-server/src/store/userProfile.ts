import * as fs from 'fs';
import * as path from 'path';
import { DATA_DIR, writeJSONAtomic } from './paths';

const PROFILE_FILE = path.join(DATA_DIR, 'user-profile.json');

export interface UserProfile {
  name: string;
  age: string;
  location: string;
  occupation: string;
  bio: string;
  interests: string[];
  hobbies: string[];
  personalityTraits: string[];
  communicationStyle: string;
  commonPhrases: string[];
  relationships: string;
  extraInfo: string;
}

const DEFAULT_PROFILE: UserProfile = {
  name: '',
  age: '',
  location: '',
  occupation: '',
  bio: '',
  interests: [],
  hobbies: [],
  personalityTraits: [],
  communicationStyle: 'casual',
  commonPhrases: [],
  relationships: '',
  extraInfo: '',
};

function readJSON(filePath: string, defaultVal: any = {}) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    }
  } catch (e) { console.error('[UserProfile] read error:', e); }
  return defaultVal;
}

function writeJSON(filePath: string, data: any) {
  writeJSONAtomic(filePath, data);
}

export function getProfile(): UserProfile {
  const saved = readJSON(PROFILE_FILE, null);
  if (!saved) return { ...DEFAULT_PROFILE };
  return { ...DEFAULT_PROFILE, ...saved };
}

export function setProfile(data: Partial<UserProfile>): UserProfile {
  const current = getProfile();
  const updated: UserProfile = { ...current, ...data };
  writeJSON(PROFILE_FILE, updated);
  return updated;
}
