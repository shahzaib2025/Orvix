import { exec, execFile, spawn } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as fsp from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import open from 'open';
import { browserNavigate, browserSearch, browserClick, browserType, browserExtract, browserScreenshot, browserPlayYoutube, browserEvaluate, browserClose } from './browserController';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

export interface ToolResult {
  success: boolean;
  data?: any;
  error?: string;
  filePath?: string;
}

// ─── PATH VALIDATION TYPES & CONSTANTS ──────────────────

export type ExistingMode = 'rename' | 'skip' | 'overwrite' | 'error';

export interface CreateFolderParams {
  path?: string;
  paths?: string[];
  tree?: Record<string, any>;
  existing?: ExistingMode;
  safeMode?: boolean;
  dryRun?: boolean;
  type?: 'directory' | 'junction' | 'symlink';
  target?: string;
}

export interface WriteFileParams {
  path: string;
  content: string;
  encoding?: 'utf-8' | 'base64' | 'hex' | 'ascii' | 'binary';
  existing?: ExistingMode;
  safeMode?: boolean;
  dryRun?: boolean;
}

const INVALID_WIN_CHARS_RE = /[<>:"|?*\x00-\x1f]/;
const RESERVED_WIN_NAMES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1','COM2','COM3','COM4','COM5','COM6','COM7','COM8','COM9',
  'LPT1','LPT2','LPT3','LPT4','LPT5','LPT6','LPT7','LPT8','LPT9'
]);
const PROTECTED_DIR_PATTERNS = [
  /^[a-zA-Z]:\\Windows(\\|$)/i,
  /^[a-zA-Z]:\\Program Files(\\|$)/i,
  /^[a-zA-Z]:\\Program Files \(x86\)(\\|$)/i,
  /^[a-zA-Z]:\\ProgramData(\\|$)/i,
  /^[a-zA-Z]:\\System Volume Information(\\|$)/i,
  /^[a-zA-Z]:\\$/,  // drive root
];

export function validateFileName(name: string): string | null {
  if (!name || !name.trim()) return 'Name is required';
  const base = path.basename(name).replace(/\.[^/.]+$/, '').toUpperCase();
  if (base === '' || base === '.') return 'Name cannot be empty or just an extension';
  if (RESERVED_WIN_NAMES.has(base)) return `"${base}" is a reserved system name`;
  if (name.trim().endsWith('.') || name.trim().endsWith(' ')) return 'Name cannot end with a dot or space';
  const invalid = name.match(INVALID_WIN_CHARS_RE);
  if (invalid) return `Name contains invalid character(s): ${invalid.join(', ')}`;
  return null;
}

export function validatePath(rawPath: string, allowEmpty?: boolean): string | null {
  if (!rawPath || !rawPath.trim()) return allowEmpty ? null : 'Path is required';
  
  // Strip Windows drive letter (e.g. "C:") or UNC/extended path drive letter (e.g. "\\?\C:")
  let pathToValidate = rawPath;
  if (/^[a-zA-Z]:/.test(pathToValidate)) {
    pathToValidate = pathToValidate.slice(2);
  } else if (/^\\\\?\\?[a-zA-Z]:/.test(pathToValidate)) {
    pathToValidate = pathToValidate.slice(6);
  }
  
  const invalid = pathToValidate.match(INVALID_WIN_CHARS_RE);
  if (invalid) return `Path contains invalid character(s): ${invalid.join(', ')}`;
  const name = path.basename(rawPath);
  // For paths ending with separator, use parent dir's name
  const effectiveName = name || path.basename(path.dirname(rawPath));
  const base = effectiveName.replace(/\.[^/.]+$/, '').toUpperCase();
  if (RESERVED_WIN_NAMES.has(base)) return `"${base}" is a reserved system name`;
  if (rawPath.length > 260) return `Path exceeds 260 character limit (${rawPath.length} chars)`;
  if (rawPath.trim().endsWith('.') || rawPath.trim().endsWith(' ')) return 'Path cannot end with a dot or space';
  return null; // valid
}

export function isProtectedLocation(resolvedPath: string): boolean {
  const normalized = resolvedPath.replace(/\//g, '\\');
  for (const pattern of PROTECTED_DIR_PATTERNS) {
    if (pattern.test(normalized)) return true;
  }
  // Check against known system environment paths
  const sensitiveDirs = [
    process.env.windir,
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.SystemRoot,
    process.env.LOCALAPPDATA,
    process.env.APPDATA,
  ].filter(Boolean) as string[];
  for (const dir of sensitiveDirs) {
    if (normalized.toLowerCase().startsWith(dir.toLowerCase().replace(/\//g, '\\'))) return true;
  }
  return false;
}

async function checkDiskSpace(resolvedPath: string): Promise<string | null> {
  try {
    const root = path.parse(resolvedPath).root;
    if (!root) return null;
    
    // Extract drive letter (e.g. "C") to query by Name, which avoids backslash escaping issues
    const driveMatch = root.match(/^([a-zA-Z]):/);
    const driveName = driveMatch ? driveMatch[1] : null;
    
    let queryCmd = '';
    if (driveName) {
      queryCmd = `Where-Object {$_.Name -eq '${driveName}'}`;
    } else {
      // Fallback to Root comparison if no drive letter matches (e.g. UNC path root)
      queryCmd = `Where-Object {$_.Root -eq '${root.replace(/\\/g, '\\')}'}`;
    }

    const { stdout } = await execAsync(
      `powershell -Command "$d=Get-PSDrive -PSProvider FileSystem | ${queryCmd}; if($d){Write-Output $d.Free}else{Write-Output '0'}"`,
      { timeout: 3000 }
    );
    const free = parseFloat(stdout.trim());
    if (!isNaN(free) && free < 1 * 1024 * 1024) {
      return `Insufficient disk space on ${root} — only ${formatBytes(free)} available`;
    }
  } catch {}
  return null;
}

async function checkWritePermission(resolvedPath: string): Promise<string | null> {
  const parentDir = path.dirname(resolvedPath);
  // If parent doesn't exist, walk up until we find one that does
  let checkDir = parentDir;
  while (!fs.existsSync(checkDir)) {
    const next = path.dirname(checkDir);
    if (next === checkDir) break;
    checkDir = next;
  }
  if (fs.existsSync(checkDir)) {
    try {
      await fsp.access(checkDir, fs.constants.W_OK);
    } catch {
      return `No write permission for ${checkDir}`;
    }
  }
  return null;
}

async function resolvePath(
  rawPath: string,
  isDir: boolean,
  existing: ExistingMode = 'rename'
): Promise<{ resolved: string; existed: boolean; skipped: boolean }> {
  const resolved = path.resolve(rawPath);
  const existed = fs.existsSync(resolved);
  if (!existed) return { resolved, existed: false, skipped: false };
  if (existing === 'skip') return { resolved, existed: true, skipped: true };
  if (existing === 'overwrite') return { resolved, existed: true, skipped: false };
  if (existing === 'error') return { resolved, existed: true, skipped: false };
  // rename: append incrementing counter
  const dir = path.dirname(resolved);
  const ext = isDir ? '' : path.extname(resolved);
  const base = isDir ? path.basename(resolved) : path.basename(resolved, ext);
  let counter = 1;
  while (true) {
    const candidate = isDir
      ? path.join(dir, `${base} (${counter})`)
      : path.join(dir, `${base} (${counter})${ext}`);
    if (!fs.existsSync(candidate)) return { resolved: candidate, existed: false, skipped: false };
    counter++;
  }
}

function formatError(e: any, context: string): string {
  const code: string = e?.code || '';
  const msg: string = e?.message || String(e);
  if (code === 'EPERM' || code === 'EACCES') return `Permission denied: Cannot ${context}. Try running as administrator or choose a different location.`;
  if (code === 'ENOSPC' || code === 'EDQUOT') return `Disk full: Cannot ${context}. Free up disk space and try again.`;
  if (code === 'ENAMETOOLONG') return `Path too long: Cannot ${context}. Use a shorter name or location.`;
  if (code === 'EROFS') return `Read-only filesystem: Cannot ${context}. Choose a writable location.`;
  if (code === 'EEXIST') return `Already exists: Cannot ${context}. Use a different name or set existing: 'overwrite'.`;
  if (code === 'ENOENT') return `Parent directory not found: Cannot ${context}. The parent path may not exist.`;
  return msg || `Failed to ${context}`;
}

export interface SystemInfo {
  cpu: { model: string; cores: number; loadPercent: number };
  ram: { total: string; used: string; free: string; percent: number };
  disk: { drive: string; total: string; used: string; free: string; percent: number }[];
  uptime: string;
  hostname: string;
  os: string;
  platform: string;
}

export interface FileEntry {
  name: string;
  path: string;
  size: number;
  sizeFormatted: string;
  isDirectory: boolean;
  modifiedAt: string;
}

export interface ProcessEntry {
  pid: number;
  name: string;
  cpu?: string;
  memory?: string;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return (bytes / Math.pow(1024, i)).toFixed(1) + ' ' + units[i];
}

function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const parts: string[] = [];
  if (days > 0) parts.push(days + 'd');
  if (hours > 0) parts.push(hours + 'h');
  if (minutes > 0) parts.push(minutes + 'm');
  return parts.join(' ') || '0m';
}

// ─── ADVANCED FUZZY MATCHING HELPERS ───────────────────

// Trigram similarity (overlap / Dice coefficient hybrid)
function trigramSimilarity(a: string, b: string): number {
  if (a.length < 3 || b.length < 3) {
    // Fall back to bigram for short strings
    const biA = new Set<string>();
    const biB = new Set<string>();
    for (let i = 0; i < a.length - 1; i++) biA.add(a.slice(i, i + 2));
    for (let i = 0; i < b.length - 1; i++) biB.add(b.slice(i, i + 2));
    if (biA.size === 0 || biB.size === 0) return a === b ? 1 : 0;
    let x = 0; for (const t of biA) { if (biB.has(t)) x++; }
    return x / Math.min(biA.size, biB.size);
  }
  const trigramsA = new Set<string>();
  const trigramsB = new Set<string>();
  for (let i = 0; i < a.length - 2; i++) trigramsA.add(a.slice(i, i + 3));
  for (let i = 0; i < b.length - 2; i++) trigramsB.add(b.slice(i, i + 3));
  if (trigramsA.size === 0 || trigramsB.size === 0) return 0;
  let intersection = 0;
  for (const t of trigramsA) { if (trigramsB.has(t)) intersection++; }
  // Dice coefficient gives more balanced score than pure overlap
  return (2 * intersection) / (trigramsA.size + trigramsB.size);
}

// ─── KEYBOARD PROXIMITY MAP ────────────────────────────
// QWERTY adjacency — used to detect adjacent-key typos (e.g. invoide → invoice)
const KB_NEIGHBORS: Record<string, string> = {
  q:'wa',  w:'qeasd', e:'wrsd',  r:'etdf', t:'ryfg', y:'tugh', u:'yihj', i:'uojk', o:'ipkl', p:'ol',
  a:'qwsz', s:'awedxz', d:'serfcx', f:'drtgvc', g:'ftyhbv', h:'gyujnb', j:'huikmn', k:'jiolm', l:'kop',
  z:'asx', x:'zsdc', c:'xdfv', v:'cfgb', b:'vghn', n:'bhjm', m:'njk',
  '1':'2q', '2':'13qw', '3':'24we', '4':'35er', '5':'46rt', '6':'57ty', '7':'68yu', '8':'79ui', '9':'80io', '0':'9p',
};

function keyboardDistance(a: string, b: string): number {
  if (a === b) return 0;
  const neighbors = KB_NEIGHBORS[a];
  return neighbors && neighbors.includes(b) ? 1 : 2;
}

// Weighted Levenshtein that considers keyboard adjacency (adjacent key typos cost 0.5 instead of 1)
function keyboardLevenshtein(a: string, b: string): number {
  const alen = a.length, blen = b.length;
  if (!alen) return blen;
  if (!blen) return alen;
  if (Math.abs(alen - blen) > Math.max(alen, blen) / 2) return Math.max(alen, blen);
  const prev = new Array(blen + 1).fill(0).map((_, j) => j);
  const curr = new Array(blen + 1).fill(0);
  for (let i = 1; i <= alen; i++) {
    curr[0] = i;
    for (let j = 1; j <= blen; j++) {
      const ai = a[i - 1], bj = b[j - 1];
      const subCost = ai === bj ? 0 : keyboardDistance(ai, bj) * 0.7;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + subCost);
    }
    prev.splice(0, blen + 1, ...curr);
  }
  return prev[blen];
}

// ─── WORD TOKENIZER ────────────────────────────────────
// Splits "MyDocumentPDF", "my-document_pdf", "myDocument2024" into tokens
function splitWords(s: string): string[] {
  return s
    // Insert space before uppercase letters following lowercase (camelCase / PascalCase)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    // Insert space before sequences of uppercase followed by lowercase (e.g. "HTMLParser" → "HTML Parser")
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    // Split on non-alphanumeric
    .split(/[\s\-_.,;:!?()'"]+/)
    .map(w => w.toLowerCase())
    .filter(w => w.length > 0);
}

// ─── VOWEL SKELETON ────────────────────────────────────
// Reduces a word to its consonant skeleton for vowel-skipping matches
// e.g. "document" → "dcmnt", "invoice" → "nvce"
function vowelSkeleton(s: string): string {
  return s.replace(/[aeiou]/g, '');
}

// ─── ACRONYM BUILDER ───────────────────────────────────
// Builds initials from tokens: ["my", "document"] → "md"
function buildAcronym(words: string[]): string {
  return words.map(w => w[0] || '').join('');
}

// Jaro-Winkler similarity (0-1, good for short strings and name typos)
function jaroWinkler(a: string, b: string): number {
  if (a === b) return 1;
  const lenA = a.length, lenB = b.length;
  if (lenA === 0 || lenB === 0) return 0;
  const matchDist = Math.floor(Math.max(lenA, lenB) / 2) - 1;
  const matchesA = new Array(lenA).fill(false);
  const matchesB = new Array(lenB).fill(false);
  let matches = 0, transpositions = 0;
  for (let i = 0; i < lenA; i++) {
    const start = Math.max(0, i - matchDist);
    const end = Math.min(i + matchDist + 1, lenB);
    for (let j = start; j < end; j++) {
      if (matchesB[j] || a[i] !== b[j]) continue;
      matchesA[i] = true;
      matchesB[j] = true;
      matches++;
      break;
    }
  }
  if (matches === 0) return 0;
  let k = 0;
  for (let i = 0; i < lenA; i++) {
    if (!matchesA[i]) continue;
    while (!matchesB[k]) k++;
    if (a[i] !== b[k]) transpositions++;
    k++;
  }
  const jaro = (matches / lenA + matches / lenB + (matches - transpositions / 2) / matches) / 3;
  // Winkler bonus: common prefix up to 4 chars
  let prefix = 0;
  for (let i = 0; i < Math.min(4, lenA, lenB); i++) {
    if (a[i] === b[i]) prefix++; else break;
  }
  return jaro + prefix * 0.1 * (1 - jaro);
}

// Double Metaphone encoding for phonetic matching
function doubleMetaphone(text: string): string {
  const s = text.toUpperCase().replace(/[^A-Z]/g, '');
  if (s.length === 0) return '';
  let result = '';
  let pos = 0;
  const len = s.length;
  const isVowel = (c: string) => /[AEIOU]/.test(c);
  const peek = (n = 1) => pos + n < len ? s[pos + n] : '';
  const eat = (c: string) => { while (pos < len && s[pos] === c) pos++; };
  // Primary consonant mapping
  while (pos < len) {
    const c = s[pos];
    const n = peek();
    if (c === 'A' || c === 'E' || c === 'I' || c === 'O' || c === 'U') {
      if (pos === 0) result += 'A';
      pos++;
    } else if (c === 'B') { result += 'P'; eat('B'); }
    else if (c === 'C') {
      if (n === 'H') { result += 'K'; pos += 2; }
      else if (n === 'K' || n === 'Q') { result += 'K'; pos += 2; }
      else if (n === 'I' && peek(2) === 'A') { result += 'X'; pos += 3; }
      else { result += 'K'; pos++; }
    } else if (c === 'D') {
      if (n === 'G' && (peek(2) === 'E' || peek(2) === 'I' || peek(2) === 'Y')) { result += 'J'; pos += 3; }
      else { result += 'T'; pos++; }
    } else if (c === 'F') { result += 'F'; eat('F'); }
    else if (c === 'G') {
      if (n === 'H') { if (pos > 0) { pos += 2; } else { pos++; } }
      else if (n === 'N') { result += 'N'; pos += 2; }
      else if (n === 'E' || n === 'I' || n === 'Y') { result += 'J'; pos += 2; }
      else { result += 'K'; pos++; }
    } else if (c === 'H') {
      if (pos > 0 && !isVowel(s[pos - 1]) && isVowel(n)) { result += 'H'; }
      pos++;
    } else if (c === 'J') { result += 'J'; eat('J'); }
    else if (c === 'K') { result += 'K'; eat('K'); }
    else if (c === 'L') { result += 'L'; eat('L'); }
    else if (c === 'M') { result += 'M'; eat('M'); }
    else if (c === 'N') { result += 'N'; eat('N'); }
    else if (c === 'P') { result += 'P'; if (n === 'H') pos += 2; else pos++; }
    else if (c === 'Q') { result += 'K'; pos++; }
    else if (c === 'R') { result += 'R'; eat('R'); }
    else if (c === 'S') {
      if (n === 'H') { result += 'X'; pos += 2; }
      else if (n === 'I' && (peek(2) === 'O' || peek(2) === 'A')) { result += 'X'; pos += 3; }
      else { result += 'S'; pos++; }
    } else if (c === 'T') {
      if (n === 'H') { result += '0'; pos += 2; }
      else if (n === 'I' && (peek(2) === 'O' || peek(2) === 'A')) { result += 'X'; pos += 3; }
      else { result += 'T'; pos++; }
    } else if (c === 'V') { result += 'F'; eat('V'); }
    else if (c === 'W') {
      if (pos === 0 && isVowel(n)) { result += 'A'; }
      pos++;
    } else if (c === 'X') { result += 'KS'; pos++; }
    else if (c === 'Y') {
      if (pos === 0 && isVowel(n)) { result += 'A'; }
      pos++;
    } else if (c === 'Z') { result += 'S'; eat('Z'); }
    else pos++;
  }
  return result;
}

function levenshtein(a: string, b: string): number {
  const alen = a.length, blen = b.length;
  if (!alen) return blen;
  if (!blen) return alen;
  if (Math.abs(alen - blen) > Math.max(alen, blen) / 2) return Math.max(alen, blen);
  const prev = new Array(blen + 1);
  const curr = new Array(blen + 1);
  for (let j = 0; j <= blen; j++) prev[j] = j;
  for (let i = 1; i <= alen; i++) {
    curr[0] = i;
    for (let j = 1; j <= blen; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev; prev.splice(0, blen + 1, ...curr);
  }
  return prev[blen];
}

function bestFuzzyDist(q: string, t: string, maxDist: number): number {
  const minLen = Math.max(1, q.length - 1);
  const maxLen = Math.min(q.length + 1, t.length);
  let best = q.length;
  const firstQ = q[0];
  for (let i = 0; i < t.length; i++) {
    if (t[i] !== firstQ && Math.abs((t.length - i) - q.length) > 1) continue;
    for (let len = minLen; len <= maxLen && i + len <= t.length; len++) {
      const slice = t.slice(i, i + len);
      // Use keyboard-aware Levenshtein for better typo tolerance
      const dist = keyboardLevenshtein(q, slice);
      if (dist < best) best = dist;
      if (best <= maxDist) return best;
    }
  }
  return best;
}

// ─── COMMON FILE/FOLDER ABBREVIATIONS ─────────────────
const COMMON_ABBREVS: Record<string, string[]> = {
  img: ['image', 'images', 'photo', 'photos', 'picture', 'pictures'],
  pic: ['picture', 'pictures', 'photo', 'photos', 'image'],
  doc: ['document', 'documents'],
  docs: ['document', 'documents'],
  vid: ['video', 'videos'],
  aud: ['audio', 'music'],
  dl: ['download', 'downloads'],
  down: ['download', 'downloads'],
  tmp: ['temp', 'temporary'],
  proj: ['project', 'projects'],
  bak: ['backup', 'backups'],
  cfg: ['config', 'configuration', 'settings'],
  conf: ['config', 'configuration'],
  pkg: ['package', 'packages'],
  src: ['source'],
  lib: ['library', 'libraries'],
  util: ['utilities', 'utility'],
  misc: ['miscellaneous'],
  hr: ['human resources'],
  cv: ['curriculum vitae', 'resume'],
  bio: ['biography'],
  inv: ['invoice', 'invoices'],
  rcpt: ['receipt', 'receipts'],
  rpt: ['report', 'reports'],
  stmt: ['statement', 'statements'],
};

function advancedFuzzyMatch(query: string, target: string): { match: boolean; score: number } {
  let q = query.toLowerCase().trim();
  let t = target.toLowerCase().trim();
  if (!q || !t) return { match: false, score: 999 };

  // Strip extension from target if it has one and query doesn't specify it
  const targetExt = path.extname(t);
  const tBase = (targetExt && !q.endsWith(targetExt)) ? t.slice(0, -targetExt.length) : t;

  // ── TIER 1: Exact / substring / prefix ─────────────────────
  if (tBase === q) return { match: true, score: 0 };
  if (tBase.startsWith(q) && q.length >= 2) return { match: true, score: 0 };
  if (tBase.includes(q)) return { match: true, score: 1 };
  if (q.includes(tBase) && tBase.length >= 3) return { match: true, score: 2 };

  // ── TIER 2: Word-level splitting (CamelCase / snake_case / hyphens) ─
  const qWords = splitWords(q);
  const tWords = splitWords(tBase);

  // Acronym / initials matching: query "wh" matches target words ["whatsapp","halper"]
  if (q.length >= 2 && q.length <= 6) {
    const acronym = buildAcronym(tWords);
    if (acronym.startsWith(q) || acronym === q) return { match: true, score: 1 };
  }

  // Check if query is initials of query words matching target words
  if (qWords.length >= 2) {
    const qAcronym = buildAcronym(qWords);
    const tAcronym = buildAcronym(tWords);
    if (qAcronym.length >= 2 && (tAcronym.startsWith(qAcronym) || tAcronym === qAcronym)) {
      return { match: true, score: 2 };
    }
  }

  // Abbreviation expansion: query "inv" → checks if target words include "invoice"
  const abbrevExpanded = COMMON_ABBREVS[q] || [];
  for (const expansion of abbrevExpanded) {
    if (tBase.includes(expansion) || expansion.includes(tBase)) return { match: true, score: 2 };
    for (const tw of tWords) {
      if (tw.startsWith(expansion) || expansion.startsWith(tw)) return { match: true, score: 3 };
    }
  }

  // Prefix match: each query word is a prefix of a target word
  if (qWords.length > 0 && tWords.length > 0) {
    let prefixMatches = 0;
    for (const qw of qWords) {
      if (qw.length < 2) continue;
      for (const tw of tWords) {
        if (tw.startsWith(qw) || qw.startsWith(tw)) { prefixMatches++; break; }
      }
    }
    if (prefixMatches > 0 && prefixMatches >= Math.ceil(qWords.length * 0.6)) {
      return { match: true, score: 2 + (qWords.length - prefixMatches) };
    }
  }

  // ── TIER 3: Trigram similarity ──────────────────────────────
  const tri = trigramSimilarity(q, tBase);
  if (tri >= 0.45) return { match: true, score: Math.round(3 + (1 - tri) * 10) };

  // Trigram across word-joined forms (strip separators for comparison)
  const qJoined = qWords.join('');
  const tJoined = tWords.join('');
  if (qJoined !== q || tJoined !== tBase) {
    const triJoined = trigramSimilarity(qJoined, tJoined);
    if (triJoined >= 0.50) return { match: true, score: Math.round(3 + (1 - triJoined) * 10) };
  }

  // ── TIER 4: Jaro-Winkler ────────────────────────────────────
  const jw = jaroWinkler(q, tBase);
  if (jw >= 0.80) return { match: true, score: Math.round(4 + (1 - jw) * 30) };

  // Jaro-Winkler on joined forms (handles camelCase vs space-separated)
  if (qJoined !== q) {
    const jwj = jaroWinkler(qJoined, tJoined);
    if (jwj >= 0.82) return { match: true, score: Math.round(4 + (1 - jwj) * 30) };
  }

  // ── TIER 5: Phonetic (Double Metaphone) ─────────────────────
  const phoneQ = doubleMetaphone(q);
  const phoneT = doubleMetaphone(tBase.slice(0, Math.min(tBase.length, q.length + 5)));
  if (phoneQ && phoneT && phoneQ === phoneT && q.length >= 3) {
    return { match: true, score: 5 };
  }
  // Phonetic match on joined form
  const phoneTJ = doubleMetaphone(tJoined.slice(0, Math.min(tJoined.length, qJoined.length + 5)));
  if (phoneQ && phoneTJ && phoneQ === phoneTJ && q.length >= 3) {
    return { match: true, score: 6 };
  }

  // ── TIER 6: Vowel-skeleton matching ─────────────────────────
  // "dcmnt" matches "document", "nvce" matches "invoice"
  if (q.length >= 4) {
    const skelQ = vowelSkeleton(q);
    const skelT = vowelSkeleton(tBase);
    if (skelQ.length >= 3 && skelT.length >= 3) {
      if (skelT.includes(skelQ) || skelQ === skelT) return { match: true, score: 7 };
      const skelTri = trigramSimilarity(skelQ, skelT);
      if (skelTri >= 0.65) return { match: true, score: Math.round(7 + (1 - skelTri) * 10) };
    }
  }

  // ── TIER 7: Token-level fuzzy (multi-word queries) ───────────
  if (qWords.length > 1) {
    let total = 0, matched = 0;
    const avgLen = qWords.reduce((s, x) => s + x.length, 0) / qWords.length;
    const maxDistEach = Math.max(1, Math.floor(avgLen / 3));
    for (const qw of qWords) {
      // Try to match this query word against any target word
      let bestWordMatch = false;
      let bestWordScore = 10;
      for (const tw of tWords) {
        if (tw.includes(qw) || qw.includes(tw)) { bestWordMatch = true; bestWordScore = 0; break; }
        const jwTok = jaroWinkler(qw, tw);
        if (jwTok >= 0.78) { bestWordMatch = true; bestWordScore = Math.min(bestWordScore, Math.round((1 - jwTok) * 20)); continue; }
        const triTok = trigramSimilarity(qw, tw);
        if (triTok >= 0.45) { bestWordMatch = true; bestWordScore = Math.min(bestWordScore, Math.round((1 - triTok) * 15)); continue; }
        const d = bestFuzzyDist(qw, tw, maxDistEach + 1);
        if (d <= maxDistEach + 1) { bestWordMatch = true; bestWordScore = Math.min(bestWordScore, d); }
      }
      // Also try against whole target base
      if (!bestWordMatch && tBase.includes(qw)) { bestWordMatch = true; bestWordScore = 1; }
      if (!bestWordMatch) {
        const jwFull = jaroWinkler(qw, tBase);
        if (jwFull >= 0.78) { bestWordMatch = true; bestWordScore = Math.round((1 - jwFull) * 20); }
      }
      if (bestWordMatch) { matched++; total += bestWordScore; } else total += 12;
    }
    // Be lenient: at least 55% of query words must match
    if (matched >= Math.ceil(qWords.length * 0.55)) return { match: true, score: total };
    return { match: false, score: 999 };
  }

  // ── TIER 8: Single-token keyboard-aware Levenshtein ──────────
  const maxDist = q.length > 8
    ? Math.max(2, Math.floor(q.length / 3))
    : q.length > 4
      ? Math.max(1, Math.floor(q.length / 3))
      : 1;
  const d = bestFuzzyDist(q, tBase, maxDist);
  if (d <= maxDist) return { match: true, score: d };

  // ── TIER 9: Sliding-window trigram fallback ──────────────────
  let bestSlideTri = 0;
  for (let i = 0; i <= tBase.length - 2; i++) {
    const slice = tBase.slice(i, i + q.length);
    if (slice.length < 2) continue;
    const s = trigramSimilarity(q, slice);
    if (s > bestSlideTri) bestSlideTri = s;
  }
  if (bestSlideTri >= 0.50) return { match: true, score: Math.round(10 + (1 - bestSlideTri) * 20) };

  return { match: false, score: 999 };
}

// Kept for backward compatibility — delegates to advancedFuzzyMatch
function fuzzyMatch(query: string, target: string): { match: boolean; score: number } {
  return advancedFuzzyMatch(query, target);
}

// ─── GLOB / WILDCARD PATTERN MATCHING ─────────────────

function globToRegex(pattern: string): RegExp {
  let regexStr = '';
  let i = 0;
  while (i < pattern.length) {
    const c = pattern[i];
    if (c === '*') {
      regexStr += '.*';
    } else if (c === '?') {
      regexStr += '.';
    } else if (c === '.') {
      regexStr += '\\.';
    } else if (c === '[') {
      const close = pattern.indexOf(']', i);
      if (close === -1) { regexStr += '\\['; } else {
        regexStr += pattern.slice(i, close + 1);
        i = close;
      }
    } else {
      regexStr += c.replace(/[.+^${}()|\\]/g, '\\$&');
    }
    i++;
  }
  return new RegExp('^' + regexStr + '$', 'i');
}

function matchGlob(pattern: string, name: string): boolean {
  // Simple direct substring for non-glob patterns
  if (!pattern.includes('*') && !pattern.includes('?') && !pattern.includes('[')) {
    return name.toLowerCase().includes(pattern.toLowerCase());
  }
  return globToRegex(pattern).test(name);
}

// ─── BOOLEAN QUERY PARSER ─────────────────────────────

interface BooleanQuery {
  type: 'all' | 'any' | 'not' | 'phrase';
  terms: string[];
}

function parseBooleanQuery(query: string): BooleanQuery {
  const trimmed = query.trim();
  if (!trimmed) return { type: 'any', terms: [] };

  // Extract quoted phrases first
  const phrases: string[] = [];
  let cleaned = trimmed;
  const phraseRegex = /"([^"]+)"/g;
  let m;
  while ((m = phraseRegex.exec(trimmed)) !== null) {
    phrases.push(m[1].toLowerCase());
  }
  cleaned = cleaned.replace(/"([^"]+)"/g, '').trim();

  // Tokenize remaining
  const tokens = cleaned.split(/\s+/).filter(t => t.length > 0);

  // Check for NOT prefix
  const notTerms: string[] = [];
  const remaining: string[] = [];
  for (const t of tokens) {
    if (t.toUpperCase() === 'NOT' || t.startsWith('-')) {
      const next = tokens[tokens.indexOf(t) + 1] || t.replace(/^-/, '');
      if (next && !next.toUpperCase().startsWith('NOT')) {
        notTerms.push(next.toLowerCase());
        tokens.splice(tokens.indexOf(t), 1);
      }
    } else if (t.toUpperCase() !== 'AND' && t.toUpperCase() !== 'OR') {
      remaining.push(t.toLowerCase());
    }
  }

  // Infer operator: default is AND if mixed, OR only explicitly
  const hasOR = /\bOR\b/i.test(cleaned);
  const hasAND = /\bAND\b/i.test(cleaned);

  const allTerms = [...phrases, ...remaining];

  if (hasOR && !hasAND) {
    return { type: 'any', terms: allTerms };
  }
  return { type: 'all', terms: allTerms };
}

function matchBooleanQuery(query: BooleanQuery, name: string): boolean {
  const lower = name.toLowerCase();
  if (query.terms.length === 0 && query.type !== 'not') return true;

  const matchesPhraseOrTerm = (term: string) => {
    // Phrases match as substring; terms can be fuzzy-matched
    return lower.includes(term);
  };

  if (query.type === 'all') {
    return query.terms.every(t => matchesPhraseOrTerm(t));
  }
  if (query.type === 'any') {
    return query.terms.some(t => matchesPhraseOrTerm(t));
  }
  return true;
}

// ─── MULTI-FACTOR SEARCH SCORING ──────────────────────

export function scoreSearchResult(query: string, filePath: string, isDir: boolean): number {
  const q = query.toLowerCase().trim();
  const lower = filePath.toLowerCase();
  const name = path.basename(filePath);
  // Strip extension for scoring ("invoice.pdf" → "invoice")
  const nameExt = path.extname(name);
  const lowerName = name.toLowerCase();
  const lowerBase = nameExt ? lowerName.slice(0, -nameExt.length) : lowerName;
  let score = 0;

  // ── Name-level scoring ─────────────────────────────────────────
  if (lowerBase === q || lowerName === q) {
    score += 5000; // Perfect match
  } else if (lowerBase.startsWith(q) && q.length >= 2) {
    score += 900;
  } else if (lowerName.startsWith(q)) {
    score += 800;
  } else if (lowerBase.includes(q)) {
    score += lowerBase.length <= q.length + 4 ? 600 : 400;
  } else if (lowerName.includes(q)) {
    score += 350;
  } else {
    // ── Token-level word overlap ────────────────────────────────
    const qWords = splitWords(q);
    const nWords = splitWords(lowerBase);
    const nAcronym = buildAcronym(nWords);

    // Acronym match: "wh" matches whatsapp-halper (w+h)
    if (q.length >= 2 && q.length <= 6 && (nAcronym.startsWith(q) || nAcronym === q)) {
      score += 700;
    } else {
      // Count how many query words appear in name words
      let wordHits = 0;
      for (const qw of qWords) {
        if (qw.length < 2) continue;
        for (const nw of nWords) {
          if (nw.includes(qw) || qw.includes(nw) || nw.startsWith(qw)) { wordHits++; break; }
          if (jaroWinkler(qw, nw) >= 0.82) { wordHits++; break; }
        }
      }
      if (qWords.length > 0 && wordHits >= Math.ceil(qWords.length * 0.5)) {
        score += Math.round(300 * wordHits / Math.max(qWords.length, 1));
      } else {
        // Fallback: Jaro-Winkler on full name
        const jw = jaroWinkler(q, lowerBase);
        if (jw >= 0.82) score += Math.round(jw * 280);
        else {
          const tri = trigramSimilarity(q, lowerBase);
          if (tri >= 0.45) score += Math.round(tri * 200);
          else {
            const phoneQ = doubleMetaphone(q);
            const phoneN = doubleMetaphone(lowerBase);
            if (phoneQ && phoneN && phoneQ === phoneN && q.length >= 3) score += 150;
            // Also try path
            else if (lower.includes(q)) score += 100;
            else if (new RegExp('\\b' + q.replace(/[.+^${}()|\\]/g, '\\$&') + '\\b', 'i').test(lower)) score += 150;
          }
        }
      }
    }
  }

  // ── Structural scoring ─────────────────────────────────────────
  // Directory bonus
  if (isDir) score += 50;

  // Prefer shallower paths
  const depth = filePath.split(/[\\/]/).length;
  score = Math.max(0, score - depth * 6);

  // Penalize very long paths
  if (filePath.length > 200) score = Math.max(0, score - 30);

  // Noise path penalty
  const NOISE_SEGMENTS = ['appdata', 'packages', 'cache', 'temp', 'windowsapps', 'programdata'];
  for (const seg of NOISE_SEGMENTS) {
    if (lower.includes(`\\${seg}\\`) || lower.includes(`/${seg}/`)) {
      score = Math.max(0, score - 400);
      break;
    }
  }

  // Bonus for common user locations (Desktop, Documents, Downloads)
  const USER_BOOST = ['desktop', 'documents', 'downloads', 'pictures', 'videos', 'music'];
  for (const seg of USER_BOOST) {
    if (lower.includes(`\\${seg}\\`) || lower.includes(`/${seg}/`)) {
      score += 80;
      break;
    }
  }

  return score;
}

// ─── NATURAL LANGUAGE DATE PARSER ─────────────────────

function parseDateFilter(dateStr: string): Date | null {
  if (!dateStr) return null;
  const iso = new Date(dateStr);
  if (!isNaN(iso.getTime())) return iso;

  // Relative: "N days/weeks/months/years ago"
  const rel = dateStr.match(/^(\d+)\s+(day|days|week|weeks|month|months|year|years)\s+ago$/i);
  if (rel) {
    const num = parseInt(rel[1]);
    const now = new Date();
    if (rel[2].toLowerCase().startsWith('day')) now.setDate(now.getDate() - num);
    else if (rel[2].toLowerCase().startsWith('week')) now.setDate(now.getDate() - num * 7);
    else if (rel[2].toLowerCase().startsWith('month')) now.setMonth(now.getMonth() - num);
    else if (rel[2].toLowerCase().startsWith('year')) now.setFullYear(now.getFullYear() - num);
    return now;
  }

  // Natural language patterns
  const lower = dateStr.toLowerCase().trim();

  // "yesterday"
  if (/^yesterday$/i.test(lower)) {
    const d = new Date(); d.setDate(d.getDate() - 1); d.setHours(0, 0, 0, 0); return d;
  }
  // "today"
  if (/^today$/i.test(lower)) {
    const d = new Date(); d.setHours(0, 0, 0, 0); return d;
  }
  // "last week"
  if (/^last\s+week$/i.test(lower)) {
    const d = new Date(); d.setDate(d.getDate() - 7); d.setHours(0, 0, 0, 0); return d;
  }
  // "last month"
  if (/^last\s+month$/i.test(lower)) {
    const d = new Date(); d.setMonth(d.getMonth() - 1); d.setHours(0, 0, 0, 0); return d;
  }
  // "last year"
  if (/^last\s+year$/i.test(lower)) {
    const d = new Date(); d.setFullYear(d.getFullYear() - 1); d.setHours(0, 0, 0, 0); return d;
  }
  // "this week" (start of current week — Monday)
  if (/^this\s+week$/i.test(lower)) {
    const d = new Date(); const day = d.getDay(); d.setDate(d.getDate() - ((day + 6) % 7)); d.setHours(0, 0, 0, 0); return d;
  }
  // "this month"
  if (/^this\s+month$/i.test(lower)) {
    const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return d;
  }
  // "last N hours" — for recent files
  const hoursMatch = lower.match(/^last\s+(\d+)\s+hours?$/i);
  if (hoursMatch) {
    const d = new Date(); d.setHours(d.getHours() - parseInt(hoursMatch[1])); return d;
  }
  // "N minutes ago"
  const minMatch = lower.match(/^(\d+)\s+minutes?\s+ago$/i);
  if (minMatch) {
    const d = new Date(); d.setMinutes(d.getMinutes() - parseInt(minMatch[1])); return d;
  }

  return null;
}

function getCategoryExts(category: string): string[] | null {
  const map: Record<string, string[]> = {
    images: ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.svg', '.ico', '.tiff'],
    documents: ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.rtf', '.odt', '.csv'],
    archives: ['.zip', '.rar', '.7z', '.tar', '.gz', '.bz2'],
    videos: ['.mp4', '.mkv', '.avi', '.mov', '.wmv', '.flv', '.webm'],
    music: ['.mp3', '.wav', '.flac', '.aac', '.ogg', '.wma'],
    code: ['.js', '.ts', '.py', '.html', '.css', '.json', '.xml', '.yaml', '.yml', '.sh', '.bat', '.ps1', '.cpp', '.c', '.h', '.java', '.go', '.rs', '.rb', '.php'],
    installers: ['.exe', '.msi', '.dmg', '.apk', '.deb', '.rpm'],
  };
  return map[category.toLowerCase()] || null;
}

async function getCpuLoad(): Promise<number> {
  try {
    const { stdout } = await execAsync(
      'powershell -Command "Get-CimInstance Win32_Processor | Select-Object -ExpandProperty LoadPercentage"',
      { timeout: 5000 }
    );
    const val = parseInt(stdout.trim(), 10);
    return isNaN(val) ? 0 : val;
  } catch {
    // Measure CPU delta over a short interval for an instantaneous reading
    const cpus1 = os.cpus();
    await new Promise(resolve => setTimeout(resolve, 100));
    const cpus2 = os.cpus();
    let totalIdle = 0, totalTick = 0;
    for (let i = 0; i < cpus1.length; i++) {
      const idle = cpus2[i].times.idle - cpus1[i].times.idle;
      const tick =
        (cpus2[i].times.user + cpus2[i].times.nice + cpus2[i].times.sys + cpus2[i].times.idle + cpus2[i].times.irq) -
        (cpus1[i].times.user + cpus1[i].times.nice + cpus1[i].times.sys + cpus1[i].times.idle + cpus1[i].times.irq);
      totalIdle += idle;
      totalTick += tick;
    }
    return totalTick > 0 ? Math.round((1 - totalIdle / totalTick) * 100) : 0;
  }
}

async function getDiskInfo(): Promise<SystemInfo['disk']> {
  try {
    const { stdout } = await execAsync(
      'powershell -Command "Get-PSDrive -PSProvider FileSystem | Where-Object {$_.Used -ne $null} | Select-Object Name,Used,Free | ConvertTo-Json"',
      { timeout: 5000 }
    );
    const parsed = JSON.parse(stdout.trim());
    const drives = Array.isArray(parsed) ? parsed : [parsed];
    return drives.map((d: any) => {
      const total = (d.Used || 0) + (d.Free || 0);
      return {
        drive: d.Name + ':',
        total: formatBytes(total),
        used: formatBytes(d.Used || 0),
        free: formatBytes(d.Free || 0),
        percent: total > 0 ? Math.round(((d.Used || 0) / total) * 100) : 0,
      };
    });
  } catch {
    return [{ drive: 'C:', total: 'Unknown', used: 'Unknown', free: 'Unknown', percent: 0 }] as any;
  }
}

export async function getSystemInfo(): Promise<ToolResult> {
  try {
    const cpus = os.cpus();
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const cpuLoad = await getCpuLoad();
    const disks = await getDiskInfo();

    const info: SystemInfo = {
      cpu: {
        model: cpus[0]?.model?.trim() || 'Unknown',
        cores: cpus.length,
        loadPercent: cpuLoad,
      },
      ram: {
        total: formatBytes(totalMem),
        used: formatBytes(usedMem),
        free: formatBytes(freeMem),
        percent: Math.round((usedMem / totalMem) * 100),
      },
      disk: disks,
      uptime: formatUptime(os.uptime()),
      hostname: os.hostname(),
      os: os.version() || os.release(),
      platform: os.platform(),
    };

    return { success: true, data: info };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to get system info' };
  }
}

export async function getProcesses(): Promise<ToolResult> {
  try {
    const { stdout } = await execAsync(
      'powershell -Command "Get-Process | Select-Object Id,ProcessName,CPU,@{N=\'MemMB\';E={[math]::Round($_.WorkingSet64/1MB,1)}} | ConvertTo-Json"',
      { timeout: 5000 }
    );
    const parsed = JSON.parse(stdout.trim());
    const list: ProcessEntry[] = (Array.isArray(parsed) ? parsed : [parsed]).map((p: any) => ({
      pid: p.Id,
      name: p.ProcessName,
      cpu: p.CPU != null ? p.CPU.toFixed(1) + '%' : undefined,
      memory: p.MemMB != null ? p.MemMB + ' MB' : undefined,
    }));
    return { success: true, data: list };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to get processes' };
  }
}

export async function listFiles(dirPath: string): Promise<ToolResult> {
  try {
    const resolved = path.resolve(dirPath || os.homedir());
    if (!fs.existsSync(resolved)) {
      return { success: false, error: `Directory not found: ${resolved}` };
    }
    const entries = await fsp.readdir(resolved, { withFileTypes: true });
    const files: FileEntry[] = await Promise.all(
      entries.map(async (entry) => {
        const fullPath = path.join(resolved, entry.name);
        let size = 0;
        let modifiedAt = '';
        try {
          const stat = await fsp.stat(fullPath);
          size = stat.size;
          modifiedAt = stat.mtime.toISOString().replace('T', ' ').split('.')[0];
        } catch {}
        return {
          name: entry.name,
          path: fullPath,
          size,
          sizeFormatted: entry.isDirectory() ? '-' : formatBytes(size),
          isDirectory: entry.isDirectory(),
          modifiedAt,
        };
      })
    );
    files.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return { success: true, data: { dir: resolved, files, total: files.length } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to list files' };
  }
}

export async function readFile(filePath: string): Promise<ToolResult> {
  try {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      return { success: false, error: `File not found: ${resolved}` };
    }
    const stat = await fsp.stat(resolved);
    if (stat.isDirectory()) {
      return { success: false, error: `Is a directory: ${resolved}` };
    }
    if (stat.size > 1024 * 1024) {
      return { success: false, error: `File too large (${formatBytes(stat.size)}). Max 1 MB.` };
    }
    let content: string;
    try {
      content = await fsp.readFile(resolved, 'utf-8');
    } catch {
      return { success: true, data: { path: resolved, size: stat.size, lines: 0, binary: true, message: 'Binary file — use sendFileToChat to deliver it' }, filePath: resolved };
    }
    return {
      success: true,
      data: { path: resolved, content, size: stat.size, lines: content.split('\n').length },
      filePath: resolved,
    };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to read file' };
  }
}

export async function writeFile(filePath: string, content?: string): Promise<ToolResult>;
export async function writeFile(params: WriteFileParams): Promise<ToolResult>;
export async function writeFile(pathOrParams: string | WriteFileParams, contentArg?: string): Promise<ToolResult> {
  try {
    const params: WriteFileParams = typeof pathOrParams === 'string'
      ? { path: pathOrParams, content: contentArg || '' }
      : pathOrParams;
    const existing: ExistingMode = params.existing || 'rename';
    const safeMode = params.safeMode !== false;
    const dryRun = params.dryRun === true;

    // Validate
    const validationError = validatePath(params.path);
    if (validationError) return { success: false, error: validationError };

    // Resolve with existing strategy
    const { resolved, existed, skipped } = await resolvePath(params.path, false, existing);
    if (skipped) return { success: true, data: { path: resolved, skipped: true, message: 'File already exists, skipped' } };
    if (existed && existing === 'error') return { success: false, error: `File already exists: ${resolved}` };

    // Safety check
    if (safeMode && isProtectedLocation(resolved)) {
      return { success: false, error: `Cannot write to protected system location: ${resolved}` };
    }

    // Pre-flight checks
    const permError = await checkWritePermission(resolved);
    if (permError) return { success: false, error: permError };
    const spaceError = await checkDiskSpace(resolved);
    if (spaceError) return { success: false, error: spaceError };

    let encoding = params.encoding;
    let writeBuffer: Buffer | string = params.content;

    // Auto-detect base64 if no encoding is explicitly specified
    if (!encoding && typeof params.content === 'string') {
      if (/^data:[a-zA-Z0-9!#$%&'*+.^_`{|}~-]+\/[a-zA-Z0-9!#$%&'*+.^_`{|}~-]+;base64,/.test(params.content)) {
        encoding = 'base64';
      }
    }

    if (encoding === 'base64') {
      const base64Data = params.content.replace(/^data:.*?;base64,/, '');
      writeBuffer = Buffer.from(base64Data, 'base64');
    } else if (encoding === 'hex') {
      writeBuffer = Buffer.from(params.content, 'hex');
    } else if (encoding === 'binary') {
      writeBuffer = Buffer.from(params.content, 'binary');
    }

    const byteSize = Buffer.isBuffer(writeBuffer) ? writeBuffer.length : Buffer.byteLength(writeBuffer, 'utf-8');

    if (dryRun) {
      return { success: true, data: { path: resolved, dryRun: true, size: byteSize, message: 'Dry-run: file would be written' } };
    }

    // Create parent directories if needed
    const parentDir = path.dirname(resolved);
    if (!fs.existsSync(parentDir)) {
      await fsp.mkdir(parentDir, { recursive: true });
    }

    await fsp.writeFile(resolved, writeBuffer, Buffer.isBuffer(writeBuffer) ? undefined : (encoding || 'utf-8'));
    const data: any = { path: resolved, size: byteSize, sizeFormatted: formatBytes(byteSize), existed };

    // Rich metadata
    try {
      const stat = await fsp.stat(resolved);
      data.createdAt = stat.birthtime.toISOString();
      data.modifiedAt = stat.mtime.toISOString();
      data.name = path.basename(resolved);
      data.parentDir = path.dirname(resolved);
    } catch {}

    return { success: true, data };
  } catch (e: any) {
    return { success: false, error: formatError(e, 'write file') };
  }
}

export async function appendFile(filePath: string, content: string): Promise<ToolResult> {
  try {
    const resolved = path.resolve(filePath);

    // Validate path
    const validationError = validatePath(resolved);
    if (validationError) return { success: false, error: validationError };

    // Safety check
    if (isProtectedLocation(resolved)) {
      return { success: false, error: `Cannot append to file in protected system location: ${resolved}` };
    }

    // Pre-flight checks
    const parentDir = path.dirname(resolved);
    if (!fs.existsSync(parentDir)) {
      await fsp.mkdir(parentDir, { recursive: true });
    }
    const permError = await checkWritePermission(resolved);
    if (permError) return { success: false, error: permError };
    const spaceError = await checkDiskSpace(resolved);
    if (spaceError) return { success: false, error: spaceError };

    let needsNewline = true;
    try { const st = await fsp.stat(resolved); if (st.size === 0) needsNewline = false; } catch { needsNewline = false; }
    await fsp.appendFile(resolved, (needsNewline ? '\n' : '') + content, 'utf-8');
    const byteSize = Buffer.byteLength(content, 'utf-8');
    return { success: true, data: { path: resolved, appended: byteSize, totalSize: fs.existsSync(resolved) ? fs.statSync(resolved).size : byteSize } };
  } catch (e: any) {
    return { success: false, error: formatError(e, 'append to file') };
  }
}

interface SearchFilesParams {
  dir?: string;
  pattern?: string;
  fuzzy?: boolean;
  glob?: boolean;
  boolean?: boolean;
  ext?: string;
  category?: string;
  type?: 'files' | 'folders' | 'both';
  minSize?: number;
  maxSize?: number;
  modifiedAfter?: string;
  modifiedBefore?: string;
  maxDepth?: number;
  maxResults?: number;
  followSymlinks?: boolean;
  exclude?: string[];
}

export async function searchFiles(params: SearchFilesParams): Promise<ToolResult> {
  try {
    const dir = params.dir || os.homedir();
    const resolved = path.resolve(dir);
    if (!fs.existsSync(resolved)) {
      return { success: false, error: `Directory not found: ${resolved}` };
    }

    const pattern = (params.pattern || '').trim();
    const useFuzzy = params.fuzzy === true && pattern.length > 0;
    const matchType = params.type || 'both';
    const maxDepth = typeof params.maxDepth === 'number' ? params.maxDepth : 10;
    const maxResults = typeof params.maxResults === 'number' ? params.maxResults : 25;

    // Extension filter
    const allowedExts: string[] = [];
    if (params.ext) {
      for (const e of params.ext.split('|')) {
        const ex = e.trim().toLowerCase();
        if (ex && !ex.startsWith('.')) allowedExts.push('.' + ex);
        else if (ex) allowedExts.push(ex);
      }
    }
    if (params.category) {
      const catExts = getCategoryExts(params.category);
      if (catExts) allowedExts.push(...catExts);
    }

    // Date filters
    const afterDate = parseDateFilter(params.modifiedAfter || '');
    const beforeDate = parseDateFilter(params.modifiedBefore || '');

    const results: { path: string; score: number }[] = [];

    const CRAWL_LIMIT = Math.max(50000, maxResults * 500);
    async function walk(dir: string, depth: number) {
      if (depth > maxDepth || results.length >= CRAWL_LIMIT) return;
      let entries: fs.Dirent[] = [];
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch { return; }

      // First pass: match all entries at this depth (shallow-first: process before recursing)
      const dirsToRecurse: string[] = [];
      for (const entry of entries) {
        if (results.length >= CRAWL_LIMIT) break;
        const fullPath = path.join(dir, entry.name);
        const isDir = entry.isDirectory();

        // Type filter
        if (matchType === 'files' && isDir) continue;
        if (matchType === 'folders' && !isDir) continue;

        // Skip junk / build artifact directories
        if (isDir && (JUNK_DIR_NAMES.has(entry.name) || (params.exclude && params.exclude.includes(entry.name)))) continue;
        // Skip deep noise dirs (AppData, Cache, Temp, etc.)
        if (isDir && depth > 0 && NOISE_CRAWL_DIRS.has(entry.name.toLowerCase())) continue;

        // Extension filter (skip directories for ext filter)
        if (allowedExts.length > 0 && !isDir) {
          const ext = path.extname(entry.name).toLowerCase();
          if (!allowedExts.includes(ext)) continue;
        }

        // Size filter (files only)
        if (!isDir && (params.minSize !== undefined || params.maxSize !== undefined)) {
          try {
            const stat = await fsp.stat(fullPath);
            if (params.minSize !== undefined && stat.size < params.minSize) continue;
            if (params.maxSize !== undefined && stat.size > params.maxSize) continue;
          } catch { continue; }
        }

        // Date filter
        if (afterDate || beforeDate) {
          try {
            const stat = await fsp.stat(fullPath);
            const mtime = stat.mtimeMs;
            if (afterDate && mtime < afterDate.getTime()) continue;
            if (beforeDate && mtime > beforeDate.getTime()) continue;
          } catch { continue; }
        }

        // Skip symlinks when followSymlinks is false
        if (params.followSymlinks === false && !isDir && entry.isSymbolicLink?.()) continue;

        // Pattern matching
        const skipResult = allowedExts.length > 0 && isDir;
        let matched = false;
        if (pattern) {
          const useGlob = params.glob === true && (pattern.includes('*') || pattern.includes('?') || pattern.includes('['));
          if (useGlob) {
            if (matchGlob(pattern, entry.name)) { matched = true; }
          } else if (useFuzzy) {
            const fm = advancedFuzzyMatch(pattern, entry.name);
            if (fm.match) { matched = true; }
          } else {
            const boolQuery = parseBooleanQuery(pattern);
            if (matchBooleanQuery(boolQuery, entry.name)) { matched = true; }
          }
        } else {
          matched = true;
        }

        if (matched && !skipResult) {
          results.push({ path: fullPath, score: scoreSearchResult(pattern, fullPath, isDir) + (useFuzzy && pattern ? (1000 - advancedFuzzyMatch(pattern, entry.name).score) : 0) });
        }

        // Collect dirs for second pass (don't recurse yet)
        if (isDir && (!pattern || !matched || !skipResult)) {
          dirsToRecurse.push(fullPath);
        }
      }

      // Second pass: recurse into subdirectories (after all siblings processed)
      for (const d of dirsToRecurse) {
        if (results.length >= CRAWL_LIMIT) break;
        await walk(d, depth + 1);
      }
    }

    await walk(resolved, 0);

    // Sort by score (best matches first), limit results
    results.sort((a, b) => b.score - a.score);
    const top = results.slice(0, maxResults);

    return {
      success: true,
      data: {
        dir: resolved,
        pattern,
        fuzzy: useFuzzy,
        matches: top.map(r => r.path),
        total: results.length,
      },
    };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to search files' };
  }
}

// ─── SEARCH EVERYTHING (PC-wide by name) ──────────────
interface SearchEverythingParams {
  pattern: string;
  fuzzy?: boolean;
  type?: 'files' | 'folders' | 'both';
  scope?: 'quick' | 'full';
  maxResults?: number;
}

export async function searchEverything(params: SearchEverythingParams): Promise<ToolResult> {
  try {
    const pattern = (params.pattern || '').trim();
    if (!pattern) return { success: false, error: 'Search pattern is required' };
    const useFuzzy = params.fuzzy !== false;
    const matchType = params.type || 'both';
    const scope = params.scope || 'quick';
    const maxResults = typeof params.maxResults === 'number' ? params.maxResults : 20;


    // Try Everything SDK first for instant results
    const esExe = await findEverythingExe();
    if (esExe) {
      const running = await isEverythingRunning();
      if (running) {
        try {
          // ── Step 1: Exact es.exe search ───────────────────────────
          const sdkResult = await searchEverythingSdk({
            pattern,
            type: matchType === 'both' ? undefined : matchType,
            maxResults: maxResults * 5 + 40,
          });

          let rawMatches: any[] = sdkResult.success ? (sdkResult.data.matches as any[]) : [];

          // ── Step 2: If few/no exact results, try fuzzy variants via wildcard ──
          // Build a wildcard pattern from query words so es.exe can do approximate matching
          if (rawMatches.length < Math.max(3, maxResults / 2)) {
            const words = splitWords(pattern);
            const fuzzyVariants: string[] = [];

            // Variant A: intersperse wildcards between each character for short words
            // e.g. "invoce" → "i*n*v*o*c*e" — catches transpositions & insertions
            if (pattern.length <= 12 && !pattern.includes(' ')) {
              fuzzyVariants.push(pattern.split('').join('*'));
            }

            // Variant B: each individual token as a wildcard search
            for (const w of words) {
              if (w.length >= 3) fuzzyVariants.push(`*${w}*`);
            }

            // Variant C: vowel-stripped skeleton with wildcards
            const skelPat = vowelSkeleton(pattern);
            if (skelPat.length >= 3 && skelPat !== pattern) {
              fuzzyVariants.push(skelPat.split('').join('*'));
            }

            // Variant D: first 4 chars prefix wildcard (handles suffix typos)
            if (pattern.length >= 4) {
              fuzzyVariants.push(pattern.slice(0, 4) + '*');
            }

            // Run each variant (de-dup patterns)
            const seenVariants = new Set<string>([pattern]);
            for (const variant of fuzzyVariants) {
              if (seenVariants.has(variant) || variant.length < 2) continue;
              seenVariants.add(variant);
              try {
                const varResult = await searchEverythingSdk({
                  pattern: variant,
                  type: matchType === 'both' ? undefined : matchType,
                  maxResults: maxResults * 3,
                });
                if (varResult.success && Array.isArray(varResult.data.matches)) {
                  rawMatches = rawMatches.concat(varResult.data.matches);
                }
              } catch {}
            }
          }

          if (rawMatches.length > 0) {
            // ── Step 3: Deduplicate, apply fuzzy + score ranking ─────
            const seenPaths = new Set<string>();
            const dedupMatches: any[] = [];
            for (const m of rawMatches) {
              const p = typeof m === 'string' ? m : m.path;
              if (p && !seenPaths.has(p.toLowerCase())) {
                seenPaths.add(p.toLowerCase());
                dedupMatches.push(m);
              }
            }

            const scored = dedupMatches
              .map((m: any) => {
                const filePath = typeof m === 'string' ? m : m.path;
                const isDirectory = typeof m === 'object' ? m.isDirectory : false;
                const name = path.basename(filePath);
                const fm = advancedFuzzyMatch(pattern, name);
                // Combine structural score + fuzzy closeness
                const structScore = scoreSearchResult(pattern, filePath, isDirectory);
                const fuzzyBonus = fm.match ? Math.max(0, 200 - fm.score * 10) : 0;
                return { path: filePath, score: structScore + fuzzyBonus, fuzzyMatch: fm.match };
              })
              // Filter out results with no structural OR fuzzy relevance
              .filter(r => r.score > 0 || r.fuzzyMatch)
              .sort((a, b) => b.score - a.score)
              .slice(0, maxResults);

            if (scored.length > 0) {
              return {
                success: true,
                data: {
                  engine: 'everything-sdk',
                  pattern,
                  fuzzy: useFuzzy,
                  scope,
                  matches: scored.map(r => r.path),
                  total: scored.length,
                  message: `Everything SDK: found ${scored.length} result(s)`,
                },
              };
            }
          }
        } catch {}
        // Fall through to manual crawl if Everything returned nothing
      }
    }


    // Fallback: manual crawl
    const username = os.userInfo().username;
    const userDir = `C:\\Users\\${username}`;
    const roots: string[] = scope === 'full'
      ? [userDir]
      : [
          userDir,
          path.join(userDir, 'Desktop'),
          path.join(userDir, 'Documents'),
          path.join(userDir, 'Downloads'),
          path.join(userDir, 'Pictures'),
          path.join(userDir, 'Music'),
          path.join(userDir, 'Videos'),
        ].filter(r => fs.existsSync(r));

    // Add all fixed drives for full scope
    if (scope === 'full') {
      try {
        const { stdout } = await execAsync(
          'powershell -Command "Get-PSDrive -PSProvider FileSystem | Where-Object {$_.Used -ne $null} | Select-Object -ExpandProperty Root"',
          { timeout: 5000 }
        );
        const allRoots = stdout.trim().split('\n').map(r => r.trim()).filter(r => r);
        for (const r of allRoots) {
          if (r && !roots.some(ex => ex.toLowerCase().startsWith(r.toLowerCase().slice(0, 2)))) {
            roots.push(r);
          }
        }
      } catch {}
    }

    const uniqueRoots = [...new Set(roots.map(r => path.resolve(r)))];

    const results: { path: string; score: number }[] = [];

    const CRAWL_LIMIT = Math.max(50000, maxResults * 500);

    async function walk(dir: string, depth: number) {
      if (results.length >= CRAWL_LIMIT) return;
      if (depth > (scope === 'full' ? 15 : 10)) return;
      let entries: fs.Dirent[] = [];
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch { return; }

      // First pass: match all entries at this depth (shallow-first)
      const dirsToRecurse: string[] = [];
      for (const entry of entries) {
        if (results.length >= CRAWL_LIMIT) break;
        const fullPath = path.join(dir, entry.name);
        const isDir = entry.isDirectory();

        if (matchType === 'files' && isDir) continue;
        if (matchType === 'folders' && !isDir) continue;

        // Skip junk / build artifact directories
        if (isDir && JUNK_DIR_NAMES.has(entry.name)) continue;
        // Skip deep noise dirs (AppData, etc.) for crawl speed
        if (isDir && depth > 0 && NOISE_CRAWL_DIRS.has(entry.name.toLowerCase())) continue;

        // Check if entry matches the pattern
        let matched = false;
        if (useFuzzy) {
          const fm = advancedFuzzyMatch(pattern, entry.name);
          if (fm.match) matched = true;
        } else {
          if (entry.name.toLowerCase().includes(pattern.toLowerCase())) matched = true;
        }

        if (matched) {
          results.push({ path: fullPath, score: scoreSearchResult(pattern, fullPath, isDir) });
        }

        // Collect dirs for second pass
        if (isDir) {
          dirsToRecurse.push(fullPath);
        }
      }

      // Second pass: recurse into subdirectories (after all siblings processed)
      for (const d of dirsToRecurse) {
        if (results.length >= CRAWL_LIMIT) break;
        await walk(d, depth + 1);
      }
    }

    await Promise.all(uniqueRoots.map(r => walk(r, 0)));

    const seen = new Set<string>();
    const unique = results.filter(r => { const k = r.path.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
    unique.sort((a, b) => b.score - a.score);
    const top = unique.slice(0, maxResults);

    return {
      success: true,
      data: {
        engine: 'manual-crawl',
        pattern,
        fuzzy: useFuzzy,
        scope,
        roots: uniqueRoots,
        matches: top.map(r => r.path),
        total: unique.length,
      },
    };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to search PC' };
  }
}

// ─── SEARCH CONTENT (text inside files) ───────────────
interface SearchContentParams {
  query: string;
  dir?: string;
  ext?: string;
  maxResults?: number;
}

export async function searchContent(params: SearchContentParams): Promise<ToolResult> {
  try {
    const query = (params.query || '').trim();
    if (!query) return { success: false, error: 'Search query is required' };

    const dir = params.dir || os.homedir();
    const resolved = path.resolve(dir);
    if (!fs.existsSync(resolved)) {
      return { success: false, error: `Directory not found: ${resolved}` };
    }

    const maxResults = typeof params.maxResults === 'number' ? params.maxResults : 20;

    // Build include extensions for PowerShell Select-String
    const exts = (params.ext || '.txt|.md|.log|.json|.csv|.xml|.yaml|.yml|.env|.ini|.cfg|.ts|.js|.py|.html|.css|.sh|.bat|.ps1')
      .split('|')
      .map(e => e.trim().toLowerCase())
      .filter(Boolean)
      .map(e => e.startsWith('.') ? '*' + e : '*.' + e);

    const includeStr = exts.map(e => `'${e}'`).join(',');

    // Use PowerShell Select-String for fast text search (via temp file to avoid escaping)
    const psScript = `$c=@(${includeStr}); Get-ChildItem -Path '${resolved.replace(/'/g, "''")}' -Recurse -Include $c -ErrorAction SilentlyContinue | Where-Object {!$_.PSIsContainer} | Select-String -Pattern '${query.replace(/'/g, "''")}' -SimpleMatch -CaseSensitive:$false | Select-Object -First ${maxResults} Path,LineNumber,Line | ConvertTo-Json -Compress`;
    const psFile = path.join(os.tmpdir(), `wh_sc_${Date.now()}.ps1`);
    await fsp.writeFile(psFile, psScript, 'utf-8');
    const { stdout } = await execAsync(
      `powershell -NoProfile -ExecutionPolicy Bypass -File "${psFile}"`,
      { timeout: 30000, maxBuffer: 5 * 1024 * 1024 }
    );
    try { await fsp.unlink(psFile); } catch {};
    let matches: { path: string; lineNumber: number; line: string }[] = [];

    if (stdout.trim()) {
      try {
        const parsed = JSON.parse(stdout.trim());
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        matches = arr.map((m: any) => ({
          path: m.Path || '',
          lineNumber: m.LineNumber || 0,
          line: (m.Line || '').trim().slice(0, 200),
        })).filter(m => m.path);
      } catch {}
    }

    return {
      success: true,
      data: {
        query,
        dir: resolved,
        matches: matches.slice(0, maxResults),
        total: matches.length,
      },
    };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to search content' };
  }
}

// ─── EVERYTHING SDK INTEGRATION (es.exe) ────────────────

function getEverythingExePaths(): string[] {
  const programFiles = process.env['ProgramFiles'] || 'C:\\Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  return [
    path.join(programFiles, 'Everything', 'es.exe'),
    path.join(programFilesX86, 'Everything', 'es.exe'),
    path.join(process.env['LOCALAPPDATA'] || '', 'Everything', 'es.exe'),
  ];
}

async function findEverythingExe(): Promise<string | null> {
  for (const p of getEverythingExePaths()) {
    try {
      await fsp.access(p, fs.constants.X_OK);
      return p;
    } catch {}
  }
  // Search PATH
  try {
    const { stdout } = await execAsync('where es.exe 2>nul', { timeout: 3000 });
    const first = stdout.trim().split('\n')[0]?.trim();
    if (first) return first;
  } catch {}
  return null;
}

async function isEverythingRunning(): Promise<boolean> {
  try {
    const { stdout } = await execAsync(
      'powershell -Command "Get-Process Everything -ErrorAction SilentlyContinue | ConvertTo-Json -Compress"',
      { timeout: 3000 }
    );
    return stdout.trim().length > 0 && stdout.trim() !== 'null';
  } catch { return false; }
}

export async function ensureEverythingInstalled(): Promise<ToolResult> {
  const exe = await findEverythingExe();
  if (exe) {
    const running = await isEverythingRunning();
    return {
      success: true,
      data: {
        installed: true,
        running,
        path: exe,
        message: running
          ? `Everything is installed at ${exe} and running.`
          : `Everything is installed at ${exe} but not running. Start it for instant search.`,
      },
    };
  }
  return {
    success: false,
    error: 'Everything by voidtools is not installed. Download from https://www.voidtools.com — it provides instant NTFS file search across your entire PC.',
  };
}

interface SearchEverythingSdkParams {
  pattern: string;
  regex?: boolean;
  path?: string;
  type?: 'files' | 'folders' | 'both';
  maxResults?: number;
  sort?: 'name' | 'path' | 'date' | 'size' | 'extension';
  sortDesc?: boolean;
  minSize?: string;
  maxSize?: string;
  modifiedAfter?: string;
  modifiedBefore?: string;
  attributes?: string;
}

export async function searchEverythingSdk(params: SearchEverythingSdkParams): Promise<ToolResult> {
  try {
    const exe = await findEverythingExe();
    if (!exe) {
      return { success: false, error: 'Everything (es.exe) not found. Install from https://www.voidtools.com or use searchEverything (manual crawl) instead.' };
    }

    const pattern = (params.pattern || '').trim();
    if (!pattern) return { success: false, error: 'Search pattern is required' };

    // Build es.exe arguments
    const args: string[] = [];

    // Pattern: can be plain text, glob, or regex
    if (params.regex) {
      args.push('-regex');
      args.push(pattern);
    } else {
      // es.exe supports wildcards natively — pass the pattern directly
      args.push(pattern);
    }

    // Path filter
    if (params.path) {
      args.push('-path');
      args.push(params.path);
    }

    // Type filter
    if (params.type === 'files') args.push('-file-only');
    else if (params.type === 'folders') args.push('-folder-only');

    // Sort
    if (params.sort) {
      const sortMap: Record<string, string> = { name: '-sort-name', path: '-sort-path', date: '-sort-date-modified', size: '-sort-size', extension: '-sort-extension' };
      const flag = sortMap[params.sort];
      if (flag) args.push(flag);
      if (params.sortDesc) args.push('-descending');
    }

    // Size filters (Everything uses KB/MB/GB suffixes)
    if (params.minSize) { args.push('-size'); args.push(`>${params.minSize}`); }
    if (params.maxSize) { args.push('-size'); args.push(`<${params.maxSize}`); }

    // Date filters
    if (params.modifiedAfter) { args.push('-dm'); args.push(`>${params.modifiedAfter}`); }
    if (params.modifiedBefore) { args.push('-dm'); args.push(`<${params.modifiedBefore}`); }

    // Attributes filter
    if (params.attributes) { args.push('-attributes'); args.push(params.attributes); }

    // Limit results (es.exe uses -limit)
    const maxResults = typeof params.maxResults === 'number' ? params.maxResults : 100;
    args.push('-limit');
    args.push(String(maxResults));

    // Full path output with no header
    args.push('-no-headers');
    args.push('-full-path-and-name');

    console.log(`[Everything] Running: ${exe} ${args.join(' ')}`);

    const quotedCmd = `"${exe}" ${args.map(a => /[ &|<>()@^%!"]/.test(a) ? `"${a}"` : a).join(' ')}`;
    const result = await execAsync(quotedCmd, { timeout: 15000, maxBuffer: 2 * 1024 * 1024, windowsHide: true });

    const stdout = (result.stdout || '') as string;
    const stderr = (result.stderr || '') as string;

    if (stderr.trim()) {
      console.warn(`[Everything] stderr: ${stderr}`);
    }

    const lines = stdout.split('\n')
      .map(l => l.trim())
      .filter(l => l.length > 0 && !l.startsWith('es.exe'));

    const results = lines.slice(0, maxResults);

    // Fetch additional metadata (size, date) if available
    const detailed = results.map(p => {
      try {
        const stat = fs.statSync(p);
        return {
          path: p,
          name: path.basename(p),
          isDirectory: stat.isDirectory(),
          size: stat.size,
          sizeFormatted: formatBytes(stat.size),
          modifiedAt: stat.mtime.toISOString().replace('T', ' ').split('.')[0],
        };
      } catch {
        return { path: p, name: path.basename(p), isDirectory: false, size: 0, sizeFormatted: '?', modifiedAt: '?' };
      }
    });

    return {
      success: true,
      data: {
        engine: 'everything-sdk',
        pattern,
        regex: !!params.regex,
        matches: detailed,
        total: results.length,
        message: results.length === 0
          ? `No results found for "${pattern}". Try a broader pattern or check if Everything is running.`
          : `Found ${results.length} result(s) via Everything SDK`,
      },
    };
  } catch (e: any) {
    return {
      success: false,
      error: `Everything search failed: ${e.message || e}. ${e.code === 'ENOENT' ? 'es.exe not found.' : ''} Install from https://www.voidtools.com`,
    };
  }
}

export async function deleteFile(filePath: string | { path: string; recycleBin?: boolean }): Promise<ToolResult> {
  try {
    const resolved = typeof filePath === 'string' ? path.resolve(filePath) : path.resolve(filePath.path);
    const useRecycle = typeof filePath !== 'string' && filePath.recycleBin === true;
    if (!fs.existsSync(resolved)) {
      return { success: false, error: `Not found: ${resolved}` };
    }
    if (useRecycle) {
      const { stdout } = await execAsync(
        `powershell -Command "$shell = New-Object -ComObject Shell.Application; $shell.NameSpace(0).ParseName('${resolved.replace(/'/g, "''")}').InvokeVerb('delete')"`,
        { timeout: 5000 }
      );
    } else {
      const stat = await fsp.stat(resolved);
      if (stat.isDirectory()) {
        await fsp.rm(resolved, { recursive: true, force: true });
      } else {
        await fsp.unlink(resolved);
      }
    }
    return { success: true, data: { path: resolved, deleted: true, recycleBin: useRecycle } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to delete file' };
  }
}

const JUNK_DIR_NAMES = new Set([
  'node_modules', '.git', '__pycache__', '.cache', 'bower_components',
  'dist', 'build', '.next', '.vscode', '.idea', '.svn', '.hg',
  'target', 'vendor', '.tox', '.eggs', 'egg-info', '.mypy_cache',
  '.pytest_cache', '.npm', '.yarn', '.pnpm-store',
]);

// Noise directories to skip in crawl (deep OS/system dirs rarely relevant for user searches)
const NOISE_CRAWL_DIRS = new Set([
  'appdata', 'packages', 'cache', 'temp', 'tmp', 'windows', 'winnt',
  'programdata', '$recycle.bin', 'system volume information',
]);

const EXTENSION_CATEGORIES: Record<string, string[]> = {
  Images: ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.svg', '.ico', '.tiff'],
  Documents: ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.rtf', '.odt', '.csv'],
  Archives: ['.zip', '.rar', '.7z', '.tar', '.gz', '.bz2'],
  Videos: ['.mp4', '.mkv', '.avi', '.mov', '.wmv', '.flv', '.webm'],
  Music: ['.mp3', '.wav', '.flac', '.aac', '.ogg', '.wma'],
  Code: ['.js', '.ts', '.py', '.html', '.css', '.json', '.xml', '.yaml', '.yml', '.sh', '.bat', '.ps1', '.cpp', '.c', '.h', '.java', '.go', '.rs', '.rb', '.php'],
  Installers: ['.exe', '.msi', '.dmg', '.apk', '.deb', '.rpm'],
};

export async function organizeFolder(dirPath: string): Promise<ToolResult> {
  try {
    const resolved = path.resolve(dirPath);
    if (!fs.existsSync(resolved)) {
      return { success: false, error: `Directory not found: ${resolved}` };
    }
    const entries = await fsp.readdir(resolved, { withFileTypes: true });
    let moved = 0;
    const stats: Record<string, number> = {};

    for (const entry of entries) {
      if (entry.isDirectory()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      let category = 'Other';
      for (const [cat, exts] of Object.entries(EXTENSION_CATEGORIES)) {
        if (exts.includes(ext)) { category = cat; break; }
      }
      const categoryDir = path.join(resolved, category);
      if (!fs.existsSync(categoryDir)) {
        await fsp.mkdir(categoryDir, { recursive: true });
      }
      try {
        await fsp.rename(path.join(resolved, entry.name), path.join(categoryDir, entry.name));
      } catch (renameErr: any) {
        if (renameErr.code === 'EXDEV') {
          await fsp.copyFile(path.join(resolved, entry.name), path.join(categoryDir, entry.name));
          await fsp.unlink(path.join(resolved, entry.name));
        } else {
          throw renameErr;
        }
      }
      moved++;
      stats[category] = (stats[category] || 0) + 1;
    }

    return { success: true, data: { dir: resolved, moved, categories: stats } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to organize folder' };
  }
}

export async function openFile(filePath: string): Promise<ToolResult> {
  try {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      return { success: false, error: `File not found: ${resolved}` };
    }
    await open(resolved);
    return { success: true, data: { opened: resolved } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to open file' };
  }
}

export async function openFolder(folderPath: string): Promise<ToolResult> {
  try {
    let resolved = path.resolve(folderPath);
    // Strip trailing backslash to prevent \" from breaking the shell quote
    if (resolved.endsWith('\\') && resolved !== '\\') resolved = resolved.slice(0, -1);
    if (!fs.existsSync(resolved)) {
      return { success: false, error: `Path not found: ${resolved}` };
    }
    const stat = await fsp.stat(resolved);
    if (stat.isDirectory()) {
      spawn('explorer', [resolved], { detached: true, stdio: 'ignore' }).unref();
      return { success: true, data: { opened: resolved, isFile: false } };
    } else {
      spawn('explorer', [`/select,${resolved}`], { detached: true, stdio: 'ignore' }).unref();
      return { success: true, data: { opened: path.dirname(resolved), isFile: true, selected: resolved }, filePath: resolved };
    }
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to open in Explorer' };
  }
}

export async function runCommand(command: string, workingDir?: string): Promise<ToolResult> {
  try {
    const { stdout, stderr } = await execAsync(command, {
      timeout: 60000,
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true,
      encoding: 'utf8',
      ...(workingDir ? { cwd: path.resolve(workingDir) } : {}),
    });
    const output = stdout.trim() || stderr.trim() || '(no output)';
    const truncated = output.length > 5000 ? output.slice(0, 5000) + '\n... (truncated)' : output;
    return { success: true, data: { command, output: truncated, workingDir: workingDir || process.cwd() } };
  } catch (e: any) {
    const msg = e.stdout || e.stderr || e.message || 'Command failed';
    return { success: false, error: msg.trim().slice(0, 5000) };
  }
}

export async function sendFileToChat(filePath: string): Promise<ToolResult> {
  try {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      return { success: false, error: `File or folder not found: ${resolved}` };
    }
    if (isProtectedLocation(resolved)) {
      return { success: false, error: `Access denied: Protected system location: ${resolved}` };
    }
    const stat = await fsp.stat(resolved);
    if (stat.isDirectory()) {
      return { success: false, error: `"${resolved}" is a directory. Use openFolder + takeScreenshot to show it visually.` };
    }
    const size = stat.size;
    const name = path.basename(resolved);
    return {
      success: true,
      data: {
        path: resolved,
        name,
        size,
        sizeFormatted: formatBytes(size),
        isDirectory: false,
        modifiedAt: stat.mtime.toISOString().replace('T', ' ').split('.')[0],
      },
      filePath: resolved,
    };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to send file' };
  }
}

export async function takeScreenshot(savePath?: string): Promise<ToolResult> {
  try {
    const dir = savePath
      ? path.resolve(savePath)
      : path.join(os.tmpdir(), 'orvix-whatsapp-screenshots');
    if (!fs.existsSync(dir)) {
      await fsp.mkdir(dir, { recursive: true });
    }
    const filename = `screenshot_${Date.now()}.png`;
    const filePath = path.join(dir, filename);
    const screenshot = require('screenshot-desktop');
    await screenshot({ filename: filePath });
    return { success: true, data: { path: filePath, filename }, filePath };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to take screenshot' };
  }
}

// Clean up screenshots older than 1 hour to prevent disk waste
export function cleanupOldScreenshots(): void {
  try {
    const tempDir = path.join(os.tmpdir(), 'orvix-whatsapp-screenshots');
    if (!fs.existsSync(tempDir)) return;
    const oneHour = Date.now() - 3600000;
    const files = fs.readdirSync(tempDir);
    for (const file of files) {
      const filePath = path.join(tempDir, file);
      try {
        const stat = fs.statSync(filePath);
        if (stat.isFile() && stat.mtimeMs < oneHour) {
          fs.unlinkSync(filePath);
        }
      } catch {}
    }
  } catch {}
}

// Run cleanup every 30 minutes
setInterval(cleanupOldScreenshots, 1800000);

export async function clipboardGet(): Promise<ToolResult> {
  try {
    const { stdout } = await execAsync(
      'powershell -Command "Get-Clipboard"',
      { timeout: 5000 }
    );
    return { success: true, data: { content: stdout.trim() || '(empty)' } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to read clipboard' };
  }
}

export async function clipboardSet(text: string): Promise<ToolResult> {
  try {
    // Pass text via Base64 to avoid writing cleartext to disk
    const b64 = Buffer.from(text, 'utf-8').toString('base64');
    await execAsync(
      `powershell -NoProfile -Command "$b = [Convert]::FromBase64String('${b64}'); $t = [System.Text.Encoding]::UTF8.GetString($b); Set-Clipboard -Value $t"`,
      { timeout: 5000 }
    );
    return { success: true, data: { set: text.length > 100 ? text.slice(0, 100) + '...' : text } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to set clipboard' };
  }
}

type PowerAction = 'lock' | 'sleep' | 'shutdown' | 'restart' | 'hibernate';

async function isPowerStateAvailable(action: 'sleep' | 'hibernate'): Promise<string | null> {
  try {
    const { stdout } = await execAsync('powercfg /a', { timeout: 5000 });
    const lower = stdout.toLowerCase();
    if (action === 'sleep') {
      if (lower.includes('standby (s3)') && !lower.includes('standby (s3) is not supported')) {
        if (lower.includes('the following sleep states are available')
          || lower.includes('standby (s3)')
          || /s3\s+supported/i.test(lower)
          || /suspend\s+is\s+not\s+available/i.test(lower) === false) {
          // Check if sleep is explicitly unavailable
          if (lower.includes('sleep state (s3) is not available') || lower.includes('standby (s3) is not available')) {
            return 'Sleep (S3) is not supported by this system';
          }
        }
      }
      if (lower.includes('hibernation') && lower.includes('not available')) {
        // Sleep might still be available even if hibernate is not
      }
      if (lower.includes('sleep state (s3) is not available') || lower.includes('standby (s3) is not available')) {
        return 'Sleep (S3) is not supported by this system';
      }
      // Check modern standby
      if (lower.includes('modern standby') && lower.includes('not available') === false) {
        return null; // Modern standby is available
      }
      return null;
    }
    if (action === 'hibernate') {
      if (lower.includes('hibernation is not available') || lower.includes('hibernate is not available')) {
        return 'Hibernation is not enabled on this system. Run "powercfg /hibernate on" as admin to enable it.';
      }
      if (lower.includes('hibernate') && lower.includes('not supported')) {
        return 'Hibernation is not supported by this system';
      }
      return null;
    }
    return null;
  } catch {
    return null;
  }
}

export async function powerAction(action: PowerAction): Promise<ToolResult> {
  try {
    switch (action) {
      case 'lock':
        await execAsync('powershell -NoProfile -Command "(New-Object -ComObject Shell.Application).WindowsSecurity()"', { timeout: 5000 });
        return { success: true, data: { action: 'lock', message: 'PC locked' } };
      case 'sleep': {
        const stateCheck = await isPowerStateAvailable('sleep');
        if (stateCheck) return { success: false, error: stateCheck };
        // Fire-and-forget: spawn doesn't block while system is suspended
        exec('rundll32.exe powrprof.dll,SetSuspendState 0,1,0');
        return { success: true, data: { action: 'sleep', message: 'PC going to sleep' } };
      }
      case 'hibernate': {
        const stateCheck = await isPowerStateAvailable('hibernate');
        if (stateCheck) return { success: false, error: stateCheck };
        // Fire-and-forget: spawn doesn't block while system is suspended
        exec('rundll32.exe powrprof.dll,SetSuspendState 1,1,0');
        return { success: true, data: { action: 'hibernate', message: 'PC hibernating' } };
      }
      case 'shutdown':
        await execAsync('shutdown /s /t 30 /c "WhatsApp PC Agent: Shutdown initiated by remote command"', { timeout: 5000 });
        return { success: true, data: { action: 'shutdown', message: 'PC shutting down in 30 seconds' } };
      case 'restart':
        await execAsync('shutdown /r /t 30 /c "WhatsApp PC Agent: Restart initiated by remote command"', { timeout: 5000 });
        return { success: true, data: { action: 'restart', message: 'PC restarting in 30 seconds' } };
      default:
        return { success: false, error: `Unknown action: ${action}` };
    }
  } catch (e: any) {
    return { success: false, error: e.message || `Failed to ${action} PC` };
  }
}

export async function cancelShutdown(): Promise<ToolResult> {
  try {
    await execAsync('shutdown /a', { timeout: 5000 });
    return { success: true, data: { message: 'Shutdown cancelled' } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to cancel shutdown' };
  }
}

function uniquePath(targetPath: string, isDir: boolean): string {
  // Synchronous wrapper for backward compatibility
  const resolved = path.resolve(targetPath);
  if (!fs.existsSync(resolved)) return resolved;
  const dir = path.dirname(resolved);
  const ext = isDir ? '' : path.extname(resolved);
  const base = isDir ? path.basename(resolved) : path.basename(resolved, ext);
  let counter = 1;
  while (true) {
    const candidate = isDir
      ? path.join(dir, `${base} (${counter})`)
      : path.join(dir, `${base} (${counter})${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
    counter++;
  }
}

export async function createFolder(dirPath: string): Promise<ToolResult>;
export async function createFolder(params: CreateFolderParams): Promise<ToolResult>;
export async function createFolder(input: string | CreateFolderParams): Promise<ToolResult> {
  try {
    const params: CreateFolderParams = typeof input === 'string' ? { path: input } : input;
    const existing: ExistingMode = params.existing || 'rename';
    const safeMode = params.safeMode !== false;
    const dryRun = params.dryRun === true;
    const type = params.type || 'directory';
    const createdPaths: string[] = [];
    const skippedPaths: string[] = [];
    const dryRunPaths: string[] = [];
    const errors: { path: string; error: string }[] = [];

    // Collect all paths to create
    const allPaths: string[] = [];

    if (params.path) allPaths.push(params.path);
    if (params.paths && Array.isArray(params.paths)) allPaths.push(...params.paths);
    if (params.tree) {
      // Flatten tree recursively: each key becomes a directory
      const flattenTree = (obj: Record<string, any>, prefix: string) => {
        for (const [key, value] of Object.entries(obj)) {
          const fullPath = prefix ? path.join(prefix, key) : key;
          allPaths.push(fullPath);
          if (value && typeof value === 'object' && !Array.isArray(value)) {
            flattenTree(value, fullPath);
          }
        }
      };
      flattenTree(params.tree, '');
    }

    if (allPaths.length === 0) {
      return { success: false, error: 'No path specified. Provide path, paths, or tree.' };
    }

    // Symlink/junction pre-check
    for (const rawPath of allPaths) {
      // Validate path
      const validationError = validatePath(rawPath);
      if (validationError) {
        errors.push({ path: rawPath, error: validationError });
        continue;
      }

      // Resolve with existing strategy
      const { resolved, existed, skipped } = await resolvePath(rawPath, true, existing);
      if (skipped) {
        skippedPaths.push(resolved);
        continue;
      }
      if (existed && existing === 'error') {
        errors.push({ path: rawPath, error: `Already exists: ${resolved}` });
        continue;
      }

      // Safety check
      if (safeMode && isProtectedLocation(resolved)) {
        errors.push({ path: rawPath, error: `Cannot create in protected system location: ${resolved}` });
        continue;
      }

      // Pre-flight checks
      if (!dryRun) {
        const permError = await checkWritePermission(resolved);
        if (permError) { errors.push({ path: rawPath, error: permError }); continue; }

        const spaceError = await checkDiskSpace(resolved);
        if (spaceError) { errors.push({ path: rawPath, error: spaceError }); continue; }
      }

      if (dryRun) {
        dryRunPaths.push(resolved);
        continue;
      }

      // Perform creation
      try {
        if (type === 'junction') {
          const target = path.resolve(params.target!);
          const parentDir = path.dirname(resolved);
          if (!fs.existsSync(parentDir)) {
            await fsp.mkdir(parentDir, { recursive: true });
          }
          const { stdout } = await execAsync(
            `powershell -Command "New-Item -ItemType Junction -Path '${resolved.replace(/'/g, "''")}' -Target '${target.replace(/'/g, "''")}' -Force | Out-Null"`,
            { timeout: 5000 }
          );
        } else if (type === 'symlink') {
          const target = path.resolve(params.target!);
          const parentDir = path.dirname(resolved);
          if (!fs.existsSync(parentDir)) {
            await fsp.mkdir(parentDir, { recursive: true });
          }
          // Determine if target is a directory
          const isTargetDir = fs.existsSync(target) && (await fsp.stat(target)).isDirectory();
          await fsp.symlink(target, resolved, isTargetDir ? 'dir' : 'file');
        } else {
          await fsp.mkdir(resolved, { recursive: true });
        }
        createdPaths.push(resolved);
      } catch (e: any) {
        errors.push({ path: rawPath, error: formatError(e, `create ${type} at ${resolved}`) });
      }
    }

    // Build response
    const data: any = {};
    const now = new Date().toISOString();

    if (createdPaths.length > 0) {
      data.path = createdPaths[0];
      data.created = createdPaths;
      data.count = createdPaths.length;
    }
    if (skippedPaths.length > 0) {
      data.skipped = skippedPaths;
      data.skippedCount = skippedPaths.length;
    }
    if (dryRunPaths.length > 0) {
      data.dryRun = dryRunPaths;
      data.dryRunCount = dryRunPaths.length;
    }
    if (errors.length > 0) {
      data.errors = errors;
      data.errorCount = errors.length;
    }

    // Add rich metadata for single-creation
    if (createdPaths.length === 1 && errors.length === 0) {
      const singlePath = createdPaths[0];
      try {
        const stat = await fsp.stat(singlePath);
        data.createdAt = stat.birthtime.toISOString();
        data.modifiedAt = stat.mtime.toISOString();
        data.name = path.basename(singlePath);
        data.parentDir = path.dirname(singlePath);
      } catch {}
      try {
        const { stdout } = await execAsync(
          `powershell -Command "$d=Get-PSDrive -PSProvider FileSystem | Where-Object {$_.Root -eq '${path.parse(singlePath).root.replace(/\\/g, '\\\\')}'}; if($d){Write-Output ([math]::Round($d.Free/1GB,2))}else{Write-Output '?'}"`,
          { timeout: 3000 }
        );
        data.freeSpaceGB = stdout.trim();
      } catch {}
    }

    if (createdPaths.length > 0) {
      return { success: true, data };
    }
    if (dryRunPaths.length > 0) {
      return { success: true, data: { ...data, message: `Dry-run: would create ${dryRunPaths.length} folder(s)` } };
    }
    return { success: false, error: errors.map(e => e.error).join('; ') || 'No folders created' };
  } catch (e: any) {
    return { success: false, error: formatError(e, 'create folder(s)') };
  }
}

export async function getDrives(): Promise<ToolResult> {
  try {
    const { stdout } = await execAsync(
      'powershell -Command "Get-PSDrive -PSProvider FileSystem | Select-Object Name,Root,@{N=\'FreeGB\';E={[math]::Round($_.Free/1GB,1)}},@{N=\'TotalGB\';E={[math]::Round(($_.Used+$_.Free)/1GB,1)}} | ConvertTo-Json"',
      { timeout: 5000 }
    );
    const parsed = JSON.parse(stdout.trim());
    const drives = (Array.isArray(parsed) ? parsed : [parsed]).map((d: any) => ({
      name: d.Name + ':',
      root: d.Root,
      freeGB: d.FreeGB,
      totalGB: d.TotalGB,
      usedPercent: d.TotalGB > 0 ? Math.round(((d.TotalGB - d.FreeGB) / d.TotalGB) * 100) : 0,
    }));
    return { success: true, data: drives };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to get drives' };
  }
}

export async function downloadFile(url: string, destPath: string): Promise<ToolResult> {
  try {
    // Validate URL — only allow http/https to prevent SSRF
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { success: false, error: `Invalid protocol: ${parsed.protocol}. Only http/https allowed.` };
    }
    const resolved = path.resolve(destPath || path.join(os.homedir(), 'Downloads', path.basename(url.split('?')[0])));
    const parentDir = path.dirname(resolved);
    if (!fs.existsSync(parentDir)) {
      await fsp.mkdir(parentDir, { recursive: true });
    }
    const { default: axios } = await import('axios');
    const response = await axios({
      method: 'GET',
      url,
      responseType: 'stream',
      timeout: 60000,
      validateStatus: () => true,
    });
    if (response.status < 200 || response.status >= 300) {
      return { success: false, error: `Server returned HTTP ${response.status} ${response.statusText}` };
    }
    const writer = fs.createWriteStream(resolved);
    response.data.pipe(writer);
    await new Promise<void>((resolve, reject) => {
      writer.on('finish', resolve);
      writer.on('error', reject);
    });
    const size = (await fsp.stat(resolved)).size;
    return { success: true, data: { path: resolved, size: formatBytes(size), url } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to download file' };
  }
}

// ─── MEDIA & AUDIO ─────────────────────────────────────────

// ─── CORE AUDIO API — PowerShell Script ──────────────────

const VOLUME_PS1 = path.join(os.tmpdir(), 'wh_volume.ps1');
let _volScriptWritten = false;

const VOLUME_PS_SCRIPT = `param([string]$Action, [float]$Value = 0)
Add-Type @"
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator {}
[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int EnumAudioEndpoints(int f, int m, out IntPtr d); int GetDefaultAudioEndpoint(int f, int r, out IntPtr d); int GetDevice(string Id, out IntPtr d); int RegisterEndpointNotificationCallback(IntPtr cb); int UnregisterEndpointNotificationCallback(IntPtr cb); }
[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid iid, int c, IntPtr p, out IntPtr v); int OpenPropertyStore(int access, out IntPtr s); int GetId(out string id); int GetState(out int state); }
[ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume { int RegisterControlChangeNotify(IntPtr p); int UnregisterControlChangeNotify(IntPtr p); int GetMasterVolumeLevel(out float l); int SetMasterVolumeLevel(float l, ref Guid c); int GetMasterVolumeLevelScalar(out float l); int SetMasterVolumeLevelScalar(float l, ref Guid c); int GetMute(out bool m); int SetMute(bool m, ref Guid c); int GetVolumeRange(out float a, out float b, out float c); int GetChannelCount(out int n); int SetChannelVolumeLevel(int ch, float l, ref Guid c); int SetChannelVolumeLevelScalar(int ch, float l, ref Guid c); int GetChannelVolumeLevel(int ch, out float l); int GetChannelVolumeLevelScalar(int ch, out float l); int QueryHardwareSupport(out int s); }
"@
$ctx = [Guid]::Empty
try {
    $e = [IMMDeviceEnumerator][Runtime.InteropServices.Marshal]::CreateWrapperOfType((New-Object MMDeviceEnumerator), [IMMDeviceEnumerator])
    $dp = [IntPtr]::Zero; $e.GetDefaultAudioEndpoint(0, 1, [ref]$dp) | Out-Null
    $dev = [IMMDevice][Runtime.InteropServices.Marshal]::GetObjectForIUnknown($dp)
    $vp = [IntPtr]::Zero; $ag = [Guid]"5CDF2C82-841E-4546-9722-0CF74078229A"; $dev.Activate([ref]$ag, 0, [IntPtr]::Zero, [ref]$vp) | Out-Null
    $vol = [IAudioEndpointVolume][Runtime.InteropServices.Marshal]::GetObjectForIUnknown($vp)
    switch ($Action) {
        "get" { $lv = 0.0; $mt = $false; $vol.GetMasterVolumeLevelScalar([ref]$lv) | Out-Null; $vol.GetMute([ref]$mt) | Out-Null; Write-Output "$([math]::Round($lv*100))|$mt" }
        "set" { $vol.SetMasterVolumeLevelScalar($Value, [ref]$ctx) | Out-Null; Write-Output "ok" }
        "mute" { $vol.SetMute($true, [ref]$ctx) | Out-Null; Write-Output "ok" }
        "unmute" { $vol.SetMute($false, [ref]$ctx) | Out-Null; Write-Output "ok" }
        "up" { $lv = 0.0; $vol.GetMasterVolumeLevelScalar([ref]$lv) | Out-Null; $n = [math]::Min(1.0, $lv+$Value*0.02); $vol.SetMasterVolumeLevelScalar($n, [ref]$ctx) | Out-Null; $vol.SetMute($false, [ref]$ctx) | Out-Null; Write-Output ([math]::Round($n*100)) }
        "down" { $lv = 0.0; $vol.GetMasterVolumeLevelScalar([ref]$lv) | Out-Null; $n = [math]::Max(0.0, $lv-$Value*0.02); $vol.SetMasterVolumeLevelScalar($n, [ref]$ctx) | Out-Null; Write-Output ([math]::Round($n*100)) }
    }
} finally {
    if ($vol) { [Runtime.InteropServices.Marshal]::ReleaseComObject($vol) | Out-Null }
    if ($dev) { [Runtime.InteropServices.Marshal]::ReleaseComObject($dev) | Out-Null }
    if ($e) { [Runtime.InteropServices.Marshal]::ReleaseComObject($e) | Out-Null }
    [GC]::Collect(); [GC]::WaitForPendingFinalizers()
}`;

async function volumeExec(action: string, value?: number): Promise<string> {
  if (!_volScriptWritten) {
    await fsp.writeFile(VOLUME_PS1, VOLUME_PS_SCRIPT, 'utf-8');
    _volScriptWritten = true;
  }
  const cmd = value !== undefined
    ? `powershell -NoProfile -ExecutionPolicy Bypass -File "${VOLUME_PS1}" -Action ${action} -Value ${value}`
    : `powershell -NoProfile -ExecutionPolicy Bypass -File "${VOLUME_PS1}" -Action ${action}`;
  const { stdout } = await execAsync(cmd, { timeout: 5000 });
  return stdout.trim();
}

export async function setVolume(percent: number): Promise<ToolResult> {
  try {
    const val = Math.max(0, Math.min(100, Math.round(percent)));
    await volumeExec('set', val / 100);
    return { success: true, data: { volume: val, message: `Volume set to ${val}%` } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to set volume' };
  }
}

export async function getVolume(): Promise<ToolResult> {
  try {
    const stdout = await volumeExec('get');
    const [volStr, mutedStr] = stdout.split('|');
    const vol = parseInt(volStr, 10);
    const muted = mutedStr === 'True';
    return { success: true, data: { volume: isNaN(vol) ? 0 : vol, muted, message: `Volume ${isNaN(vol) ? 0 : vol}%${muted ? ' (muted)' : ''}` } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to get volume' };
  }
}

export async function muteVolume(): Promise<ToolResult> {
  try {
    await volumeExec('mute');
    return { success: true, data: { muted: true, message: 'Volume muted' } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to mute' };
  }
}

export async function unmuteVolume(): Promise<ToolResult> {
  try {
    await volumeExec('unmute');
    return { success: true, data: { muted: false, message: 'Volume unmuted' } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to unmute' };
  }
}

export async function volumeUp(steps: number = 5): Promise<ToolResult> {
  try {
    const stdout = await volumeExec('up', steps);
    const vol = parseInt(stdout, 10);
    return { success: true, data: { volume: isNaN(vol) ? 0 : vol, message: `Volume increased to ${isNaN(vol) ? 0 : vol}%` } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to increase volume' };
  }
}

export async function volumeDown(steps: number = 5): Promise<ToolResult> {
  try {
    const stdout = await volumeExec('down', steps);
    const vol = parseInt(stdout, 10);
    return { success: true, data: { volume: isNaN(vol) ? 0 : vol, message: `Volume decreased to ${isNaN(vol) ? 0 : vol}%` } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to decrease volume' };
  }
}

export async function getNowPlaying(): Promise<ToolResult> {
  try {
    const psScript = `
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskType = [System.WindowsRuntimeSystemExtensions]
$asTask = $asTaskType.GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
} | Select-Object -First 1

[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.System,ContentType=WindowsRuntime] | Out-Null

try {
  $task = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()
  $manager = $asTask.Invoke($null, @($task)).GetAwaiter().GetResult()
  $session = $manager.GetCurrentSession()
  if (-not $session) { Write-Output 'null'; return }

  $info = $session.TryGetMediaPropertiesAsync().GetAwaiter().GetResult()
  $playback = $session.GetPlaybackInfo()
  $timeline = $session.GetTimelineProperties()
  $status = $playback.PlaybackStatus.ToString()

  $output = @{
    title       = if ($info.Title) { $info.Title } else { 'Unknown' }
    artist      = if ($info.Artist) { $info.Artist } else { '' }
    albumTitle  = if ($info.AlbumTitle) { $info.AlbumTitle } else { '' }
    playbackStatus = $status
    position    = [math]::Round($timeline.Position.TotalSeconds)
    endTime     = [math]::Round($timeline.EndTime.TotalSeconds)
  }
  Write-Output (ConvertTo-Json -Compress $output)
} catch {
  Write-Output 'null'
}
`;
    const tempScript = path.join(os.tmpdir(), `wh_nowplaying_${Date.now()}.ps1`);
    await fsp.writeFile(tempScript, psScript, 'utf-8');
    const { stdout } = await execAsync(
      `powershell -NoProfile -ExecutionPolicy Bypass -File "${tempScript}"`,
      { timeout: 10000 }
    );
    try { await fsp.unlink(tempScript); } catch {}
    const trimmed = stdout.trim();
    if (!trimmed || trimmed === 'null') {
      return { success: true, data: { playing: false, message: 'No media playing' } };
    }
    const data = JSON.parse(trimmed);
    return { success: true, data: { playing: true, ...data } };
  } catch (e: any) {
    return { success: false, error: 'Could not detect media: ' + (e.message || 'Unknown error') + '. Make sure something is playing.' };
  }
}

// ─── MEDIA TRANSPORT — WinRT API ─────────────────────────

const MEDIA_PS1 = path.join(os.tmpdir(), 'wh_media.ps1');
let _medScriptWritten = false;

const MEDIA_PS_SCRIPT = `param([string]$Action)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1
[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.System,ContentType=WindowsRuntime] | Out-Null
try {
    $t = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()
    $m = $asTask.Invoke($null, @($t)).GetAwaiter().GetResult()
    $s = $m.GetCurrentSession()
    if (-not $s) { Write-Output "no_session"; exit 0 }
    switch ($Action) {
        "playpause" { $r = $s.TryTogglePlayPauseAsync(); $asTask.Invoke($null, @($r)).GetAwaiter().GetResult(); Write-Output "ok" }
        "next" { $r = $s.TrySkipNextAsync(); $asTask.Invoke($null, @($r)).GetAwaiter().GetResult(); Write-Output "ok" }
        "previous" { $r = $s.TrySkipPreviousAsync(); $asTask.Invoke($null, @($r)).GetAwaiter().GetResult(); Write-Output "ok" }
    }
} catch { Write-Output "error" }`;

async function mediaExec(action: string): Promise<string> {
  if (!_medScriptWritten) {
    await fsp.writeFile(MEDIA_PS1, MEDIA_PS_SCRIPT, 'utf-8');
    _medScriptWritten = true;
  }
  const { stdout } = await execAsync(
    `powershell -NoProfile -ExecutionPolicy Bypass -File "${MEDIA_PS1}" -Action ${action}`,
    { timeout: 10000 }
  );
  return stdout.trim();
}

export async function mediaPlayPause(): Promise<ToolResult> {
  try {
    const result = await mediaExec('playpause');
    if (result === 'no_session') return { success: true, data: { message: 'No media session active' } };
    return { success: true, data: { message: 'Play/Pause toggled' } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to toggle play/pause' };
  }
}

export async function mediaNext(): Promise<ToolResult> {
  try {
    const result = await mediaExec('next');
    if (result === 'no_session') return { success: true, data: { message: 'No media session active' } };
    return { success: true, data: { message: 'Next track' } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to skip track' };
  }
}

export async function mediaPrevious(): Promise<ToolResult> {
  try {
    const result = await mediaExec('previous');
    if (result === 'no_session') return { success: true, data: { message: 'No media session active' } };
    return { success: true, data: { message: 'Previous track' } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to go to previous track' };
  }
}

export async function captureWebcam(): Promise<ToolResult> {
  try {
    const NodeWebcam = require('node-webcam');
    const tempDir = path.join(os.tmpdir(), 'orvix-whatsapp-webcam');
    if (!fs.existsSync(tempDir)) {
      await fsp.mkdir(tempDir, { recursive: true });
    }
    const filename = `webcam_${Date.now()}`;
    const filePath = path.join(tempDir, filename);

    await new Promise<void>((resolve, reject) => {
      NodeWebcam.capture(filePath, {
        width: 1280,
        height: 720,
        quality: 90,
        output: 'png',
        delay: 1,
        callbackReturn: 'location',
      }, (err: any, data: any) => {
        if (err) reject(new Error(err.message || 'Webcam capture failed'));
        else resolve();
      });
    });

    const resultPath = filePath + '.png';
    if (!fs.existsSync(resultPath)) {
      return { success: false, error: 'Webcam capture produced no output' };
    }
    return { success: true, data: { path: resultPath, filename: filename + '.png' }, filePath: resultPath };
  } catch (e: any) {
    return { success: false, error: 'Webcam capture failed: ' + (e.message || 'Unknown error') + '. Ensure a webcam is connected.' };
  }
}

export async function textToSpeech(text: string): Promise<ToolResult> {
  try {
    const inputFile = path.join(os.tmpdir(), `wh_tts_${Date.now()}.txt`);
    await fsp.writeFile(inputFile, text, 'utf-8');
    const psScript = `$txt = Get-Content '${inputFile}' -Raw
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$synth.Speak($txt)
Remove-Item '${inputFile}' -Force`;
    const tempScript = path.join(os.tmpdir(), `wh_tts_${Date.now()}.ps1`);
    await fsp.writeFile(tempScript, psScript, 'utf-8');
    await execAsync(
      `powershell -NoProfile -ExecutionPolicy Bypass -File "${tempScript}"`,
      { timeout: 30000 }
    );
    try { await fsp.unlink(tempScript); } catch {}
    return { success: true, data: { message: 'Speaking: ' + text.slice(0, 100) } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Text-to-speech failed' };
  }
}

export async function recordAudio(durationSeconds: number): Promise<ToolResult> {
  try {
    if (durationSeconds < 1) durationSeconds = 3;
    if (durationSeconds > 30) durationSeconds = 30;
    const tempDir = path.join(os.tmpdir(), 'orvix-whatsapp-audio');
    if (!fs.existsSync(tempDir)) {
      await fsp.mkdir(tempDir, { recursive: true });
    }
    const filePath = path.join(tempDir, `recording_${Date.now()}.wav`);

    const { stdout } = await execAsync('where ffmpeg', { timeout: 3000 });
    const ffmpegPath = stdout.trim().split('\n')[0];

    if (!ffmpegPath || !fs.existsSync(ffmpegPath)) {
      return { success: false, error: 'ffmpeg not found. Install ffmpeg or use a different recording method.' };
    }

    // Detect microphone device name (handles non-English Windows)
    let micName = 'Microphone';
    try {
      const { stdout: deviceList } = await execAsync(
        `"${ffmpegPath}" -list_devices true -f dshow -i dummy 2>&1`,
        { timeout: 5000 }
      );
      const lines = deviceList.split('\n');
      for (const line of lines) {
        const m = line.match(/"([^"]+)"\s*\(audio\s+in(?:put)?\)/i);
        if (m) { micName = m[1]; break; }
      }
    } catch {}

    const proc = execAsync(
      `"${ffmpegPath}" -f dshow -i audio="${micName}" -t ${durationSeconds} -y "${filePath}"`,
      { timeout: (durationSeconds + 10) * 1000 }
    );

    await proc;
    if (!fs.existsSync(filePath)) {
      return { success: false, error: 'Recording failed - no output file' };
    }
    const size = (await fsp.stat(filePath)).size;
    return { success: true, data: { path: filePath, duration: durationSeconds, size: formatBytes(size) }, filePath };
  } catch (e: any) {
    return {
      success: false,
      error: 'Audio recording failed. Install ffmpeg (winget install ffmpeg) or ensure a microphone is connected. ' + (e.message || '')
    };
  }
}

// ─── SYSTEM TOOLS ──────────────────────────────────────────

export async function listBluetoothDevices(): Promise<ToolResult> {
  try {
    const { stdout } = await execAsync(
      'powershell -Command "Get-PnpDevice -Class Bluetooth | Select-Object FriendlyName,Status,Class | ConvertTo-Json"',
      { timeout: 5000 }
    );
    const parsed = JSON.parse(stdout.trim());
    const devices = (Array.isArray(parsed) ? parsed : [parsed]).map((d: any) => ({
      name: d.FriendlyName || 'Unknown',
      status: d.Status || 'Unknown',
      type: d.Class || 'Bluetooth',
    }));
    return { success: true, data: devices };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to list Bluetooth devices' };
  }
}

export async function getScreenBrightness(): Promise<ToolResult> {
  try {
    const { stdout } = await execAsync(
      'powershell -Command "Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness | Select-Object CurrentBrightness,MaxBrightness | ConvertTo-Json"',
      { timeout: 5000 }
    );
    const trimmed = stdout.trim();
    if (!trimmed) {
      return { success: false, error: 'Brightness info not available on this system' };
    }
    const parsed = JSON.parse(trimmed);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    const data = items[0] || {};
    const max = data.MaxBrightness || 100;
    const cur = data.CurrentBrightness || 0;
    return {
      success: true,
      data: {
        current: cur,
        max: max,
        percent: max > 0 ? Math.round((cur / max) * 100) : 0,
      }
    };
  } catch (e: any) {
    return { success: false, error: 'Brightness control not supported on this system' };
  }
}

export async function setScreenBrightness(percent: number): Promise<ToolResult> {
  try {
    const val = Math.max(0, Math.min(100, Math.round(percent)));
    const { stdout } = await execAsync(
      'powershell -Command "Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods | Select-Object -First 1"',
      { timeout: 5000 }
    );
    if (!stdout.trim()) {
      return { success: false, error: 'Brightness control not supported on this system' };
    }
    await execAsync(
      `powershell -Command "$brightness = ${val}; $monitor = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods -ErrorAction Stop; $monitor.WmiSetBrightness(2000, $brightness)"`,
      { timeout: 5000 }
    );
    return { success: true, data: { percent: val, message: `Brightness set to ${val}%` } };
  } catch (e: any) {
    return { success: false, error: 'Failed to set brightness: ' + (e.message || '') };
  }
}

export async function ejectUsb(driveLetter?: string): Promise<ToolResult> {
  try {
    if (driveLetter) {
      const letter = driveLetter.replace(':', '').toUpperCase();
      const { stdout } = await execAsync(
        `powershell -Command "$shell = New-Object -ComObject Shell.Application; $item = $shell.NameSpace(17).ParseName('${letter}:'); if (-not $item) { Write-Output 'not_found'; exit 1 }; try { $item.InvokeVerb('Eject') } catch { try { $item.InvokeVerb('Safely Remove Hardware') } catch { Write-Output 'eject_failed'; exit 1 } }; Write-Output 'ok'"`,
        { timeout: 10000 }
      );
      const result = stdout.trim();
      if (result === 'not_found') return { success: false, error: `Drive ${letter}: not found` };
      if (result === 'eject_failed') return { success: false, error: `Failed to eject ${letter}: - no eject verb available` };
      return { success: true, data: { message: `Ejected ${letter}:` } };
    } else {
      const { stdout } = await execAsync(
        `powershell -Command "$shell = New-Object -ComObject Shell.Application; $items = $shell.NameSpace(17).Items() | Where-Object { $_.Type -eq 'Removable Disk' }; if (-not $items) { Write-Output 'none_found'; exit 1 }; $count = 0; $items | ForEach-Object { try { $_.InvokeVerb('Eject'); $count++ } catch {} }; Write-Output ('ejected: ' + $count)"`,
        { timeout: 15000 }
      );
      const trimmed = stdout.trim();
      return { success: true, data: { message: trimmed === 'none_found' ? 'No removable drives found' : `Removable drives ejected (${trimmed})` } };
    }
  } catch (e: any) {
    return { success: false, error: 'Failed to eject drive: ' + (e.message || '') };
  }
}

export async function setWallpaper(imagePath: string): Promise<ToolResult> {
  try {
    const resolved = path.resolve(imagePath);
    if (!fs.existsSync(resolved)) {
      return { success: false, error: `Image not found: ${resolved}` };
    }
    const absPath = resolved.replace(/\\/g, '\\\\');
    const psScript = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class Wallpaper {
  [DllImport("user32.dll", CharSet=CharSet.Auto)]
  public static extern int SystemParametersInfo(int uAction, int uParam, string lpvParam, int fuWinIni);
}
"@
[Wallpaper]::SystemParametersInfo(20, 0, '${absPath}', 2)
Write-Output "done"
`;
    const tempScript = path.join(os.tmpdir(), `wh_setwallpaper_${Date.now()}.ps1`);
    await fsp.writeFile(tempScript, psScript, 'utf-8');
    await execAsync(`powershell -NoProfile -ExecutionPolicy Bypass -File "${tempScript}"`, { timeout: 5000 });
    try { await fsp.unlink(tempScript); } catch {}
    return { success: true, data: { message: 'Wallpaper changed', path: resolved } };
  } catch (e: any) {
    return { success: false, error: 'Failed to set wallpaper: ' + (e.message || '') };
  }
}

export async function getWallpaper(): Promise<ToolResult> {
  try {
    const psScript = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class Wallpaper {
  [DllImport("user32.dll", CharSet=CharSet.Auto)]
  public static extern int SystemParametersInfo(int uAction, int uParam, System.Text.StringBuilder lpvParam, int fuWinIni);
}
"@
$sb = New-Object System.Text.StringBuilder(260)
[Wallpaper]::SystemParametersInfo(0x73, 260, $sb, 0)
Write-Output $sb.ToString()
`;
    const tempScript = path.join(os.tmpdir(), `wh_getwallpaper_${Date.now()}.ps1`);
    await fsp.writeFile(tempScript, psScript, 'utf-8');
    const { stdout } = await execAsync(`powershell -NoProfile -ExecutionPolicy Bypass -File "${tempScript}"`, { timeout: 5000 });
    try { await fsp.unlink(tempScript); } catch {}
    return { success: true, data: { path: stdout.trim() } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to get wallpaper' };
  }
}

export async function toggleTheme(): Promise<ToolResult> {
  try {
    const { stdout } = await execAsync(
      'powershell -Command "$reg = Get-ItemProperty -Path \'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize\' -Name AppsUseLightTheme -ErrorAction Stop; $current = $reg.AppsUseLightTheme; $new = if($current -eq 1){0}else{1}; Set-ItemProperty -Path \'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize\' -Name AppsUseLightTheme -Value $new; Set-ItemProperty -Path \'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize\' -Name SystemUsesLightTheme -Value $new; if($new -eq 1){Write-Output \\\"light\\\"}else{Write-Output \\\"dark\\\"}"',
      { timeout: 5000 }
    );
    const theme = stdout.trim().toLowerCase();
    return { success: true, data: { theme, message: `Switched to ${theme} mode` } };
  } catch (e: any) {
    return { success: false, error: 'Failed to toggle theme: ' + (e.message || '') };
  }
}

export async function getTheme(): Promise<ToolResult> {
  try {
    const { stdout } = await execAsync(
      'powershell -Command "$reg = Get-ItemProperty -Path \'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize\' -Name AppsUseLightTheme -ErrorAction Stop; if($reg.AppsUseLightTheme -eq 1){Write-Output \\\"light\\\"}else{Write-Output \\\"dark\\\"}"',
      { timeout: 5000 }
    );
    return { success: true, data: { theme: stdout.trim().toLowerCase() } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to get theme' };
  }
}

// ─── WINDOW & APP MANAGEMENT ──────────────────────────────

export async function listWindows(): Promise<ToolResult> {
  try {
    const psScript = `Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WinAPI {
  [DllImport("user32.dll")] public static extern IntPtr GetDesktopWindow();
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hWnd, int uCmd);
  [DllImport("user32.dll", CharSet=CharSet.Auto)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
}
"@
$results = @()
$hwnd = [WinAPI]::GetDesktopWindow()
$hwnd = [WinAPI]::GetWindow($hwnd, 5)
while ($hwnd -ne 0) {
  if ([WinAPI]::IsWindowVisible($hwnd)) {
    $sb = New-Object System.Text.StringBuilder(256)
    [WinAPI]::GetWindowText($hwnd, $sb, 256) | Out-Null
    $title = $sb.ToString().Trim()
    if ($title -ne "") {
      $pid = 0
      [WinAPI]::GetWindowThreadProcessId($hwnd, [ref]$pid) | Out-Null
      $proc = Get-Process -Id $pid -ErrorAction SilentlyContinue
      $results += @{hwnd=$hwnd.ToString(); title=$title; processName=$proc.ProcessName; pid=$pid}
    }
  }
  $hwnd = [WinAPI]::GetWindow($hwnd, 2)
}
ConvertTo-Json -Compress $results`;
    const tempScript = path.join(os.tmpdir(), `wh_listwindows_${Date.now()}.ps1`);
    await fsp.writeFile(tempScript, psScript, 'utf-8');
    const { stdout } = await execAsync(
      `powershell -NoProfile -ExecutionPolicy Bypass -File "${tempScript}"`,
      { timeout: 10000 }
    );
    try { await fsp.unlink(tempScript); } catch {}
    const parsed = JSON.parse(stdout.trim());
    const windows = (Array.isArray(parsed) ? parsed : [parsed]).map((w: any) => ({
      hwnd: w.hwnd,
      title: w.title,
      process: w.processName || 'Unknown',
      pid: w.pid,
    }));
    return { success: true, data: windows };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to list windows' };
  }
}

export async function focusWindow(titleOrProcess: string): Promise<ToolResult> {
  try {
    const escaped = titleOrProcess.replace(/`/g, '``').replace(/\$/g, '`$').replace(/"/g, '""');
    const psScript = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinAPI {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
}
"@
$target = "${escaped}"
$hWnd = [WinAPI]::FindWindow([null]::ToString(), $target)
if ($hWnd -eq [IntPtr]::Zero) {
  $procs = Get-Process -Name $target -ErrorAction SilentlyContinue
  if ($procs) {
    $hWnd = $procs[0].MainWindowHandle
  }
}
if ($hWnd -ne [IntPtr]::Zero) {
  if ([WinAPI]::IsIconic($hWnd)) { [WinAPI]::ShowWindow($hWnd, 9) }
  [WinAPI]::SetForegroundWindow($hWnd) | Out-Null
  Write-Output "focused"
} else {
  Write-Output "not_found"
}
`;
    const tempScript = path.join(os.tmpdir(), `wh_focus_${Date.now()}.ps1`);
    await fsp.writeFile(tempScript, psScript, 'utf-8');
    const { stdout } = await execAsync(
      `powershell -NoProfile -ExecutionPolicy Bypass -File "${tempScript}"`,
      { timeout: 5000 }
    );
    try { await fsp.unlink(tempScript); } catch {}
    const result = stdout.trim();
    if (result === 'not_found') {
      return { success: false, error: `Window or process "${titleOrProcess}" not found` };
    }
    return { success: true, data: { focused: titleOrProcess } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to focus window' };
  }
}

function getWindowSearchTerms(titleOrProcess: string): string[] {
  const raw = String(titleOrProcess || '').trim().replace(/[\\\/]+$/, '');
  const terms = new Set<string>();
  if (raw) terms.add(raw);

  if (raw.includes('\\') || raw.includes('/')) {
    const base = path.basename(raw);
    const parent = path.basename(path.dirname(raw));
    if (base) terms.add(base);
    if (path.extname(base) && parent) terms.add(parent);
  }

  const noExt = raw ? path.basename(raw, path.extname(raw)) : '';
  if (noExt) terms.add(noExt);
  return Array.from(terms).filter(Boolean);
}

function toPowerShellArray(values: string[]): string {
  return values
    .map(v => `"${v.replace(/`/g, '``').replace(/\$/g, '`$').replace(/"/g, '""')}"`)
    .join(', ');
}

export async function maximizeWindow(titleOrProcess: string): Promise<ToolResult> {
  try {
    const targets = getWindowSearchTerms(titleOrProcess);
    if (targets.length === 0) return { success: false, error: 'Window title or process name is required' };
    const targetArray = toPowerShellArray(targets);
    const psScript = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WinAPI {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int x, int y, int cx, int cy, uint uFlags);
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
}
"@
$targets = @(${targetArray})
$found = [IntPtr]::Zero
$callback = {
  param($hWnd, $lParam)
  if (-not [WinAPI]::IsWindowVisible($hWnd)) { return $true }
  $sb = New-Object System.Text.StringBuilder 256
  [WinAPI]::GetWindowText($hWnd, $sb, 256) | Out-Null
  $title = $sb.ToString().Trim()
  if ($title -ne "") {
    foreach ($target in $script:targets) {
      if ($title -eq $target -or $title -like "*$target*") {
        $script:found = $hWnd
        return $false
      }
    }
  }
  return $true
}
# Retry up to 8 times for window to appear (allows explorer time to open)
for ($retry = 0; $retry -le 8; $retry++) {
  $found = [IntPtr]::Zero
  [WinAPI]::EnumWindows($callback, [IntPtr]::Zero)
  if ($found -eq [IntPtr]::Zero) {
    foreach ($target in $targets) {
      $procs = Get-Process -Name $target -ErrorAction SilentlyContinue
      if ($procs -and $procs[0].MainWindowHandle -ne 0) {
        $found = $procs[0].MainWindowHandle
        break
      }
    }
  }
  if ($found -ne [IntPtr]::Zero) { break }
  Start-Sleep -Milliseconds 500
}
if ($found -ne [IntPtr]::Zero) {
  if ([WinAPI]::IsIconic($found)) { [WinAPI]::ShowWindow($found, 9) }
  [WinAPI]::ShowWindow($found, 3) | Out-Null
  [WinAPI]::SetForegroundWindow($found) | Out-Null
  Write-Output "maximized"
} else {
  Write-Output "not_found"
}
`;
    const tempScript = path.join(os.tmpdir(), `wh_max_${Date.now()}.ps1`);
    await fsp.writeFile(tempScript, psScript, 'utf-8');
    const { stdout } = await execAsync(
      `powershell -NoProfile -ExecutionPolicy Bypass -File "${tempScript}"`,
      { timeout: 5000 }
    );
    try { await fsp.unlink(tempScript); } catch {}
    const result = stdout.trim();
    if (result === 'not_found') {
      return { success: false, error: `Window or process "${titleOrProcess}" not found` };
    }
    return { success: true, data: { maximized: titleOrProcess } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to maximize window' };
  }
}

export async function minimizeWindow(titleOrProcess: string): Promise<ToolResult> {
  try {
    const targets = getWindowSearchTerms(titleOrProcess);
    if (targets.length === 0) return { success: false, error: 'Window title or process name is required' };
    const targetArray = toPowerShellArray(targets);
    const psScript = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WinAPI {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
}
"@
$targets = @(${targetArray})
$found = [IntPtr]::Zero
$callback = {
  param($hWnd, $lParam)
  if (-not [WinAPI]::IsWindowVisible($hWnd)) { return $true }
  $sb = New-Object System.Text.StringBuilder 256
  [WinAPI]::GetWindowText($hWnd, $sb, 256) | Out-Null
  $title = $sb.ToString().Trim()
  if ($title -ne "") {
    foreach ($target in $script:targets) {
      if ($title -eq $target -or $title -like "*$target*") {
        $script:found = $hWnd
        return $false
      }
    }
  }
  return $true
}
[WinAPI]::EnumWindows($callback, [IntPtr]::Zero)
if ($found -eq [IntPtr]::Zero) {
  foreach ($target in $targets) {
    $procs = Get-Process -Name $target -ErrorAction SilentlyContinue
    if ($procs -and $procs[0].MainWindowHandle -ne 0) {
      $found = $procs[0].MainWindowHandle
      break
    }
  }
}
if ($found -ne [IntPtr]::Zero) {
  [WinAPI]::ShowWindow($found, 6) | Out-Null
  Write-Output "minimized"
} else {
  Write-Output "not_found"
}
`;
    const tempScript = path.join(os.tmpdir(), `wh_min_${Date.now()}.ps1`);
    await fsp.writeFile(tempScript, psScript, 'utf-8');
    const { stdout } = await execAsync(
      `powershell -NoProfile -ExecutionPolicy Bypass -File "${tempScript}"`,
      { timeout: 5000 }
    );
    try { await fsp.unlink(tempScript); } catch {}
    const result = stdout.trim();
    if (result === 'not_found') {
      return { success: false, error: `Window or process "${titleOrProcess}" not found` };
    }
    return { success: true, data: { minimized: titleOrProcess } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to minimize window' };
  }
}

export async function closeApp(name: string): Promise<ToolResult> {
  try {
    const cfgFile = path.join(os.tmpdir(), `wh_ca_${Date.now()}.json`);
    await fsp.writeFile(cfgFile, JSON.stringify({ n: name }), 'utf-8');
    const psScript = `$c = Get-Content '${cfgFile}' | ConvertFrom-Json
$procs = Get-Process -Name $c.n -ErrorAction SilentlyContinue
if(-not $procs){ Write-Output 'not_found'; return }
$count = 0
foreach($p in $procs){ if($p.CloseMainWindow()){$count++} else{ $p.Kill(); $count++ } }
Write-Output "closed: $count"
Remove-Item '${cfgFile}' -Force`;
    const tempScript = path.join(os.tmpdir(), `wh_ca_${Date.now()}.ps1`);
    await fsp.writeFile(tempScript, psScript, 'utf-8');
    const { stdout } = await execAsync(
      `powershell -NoProfile -ExecutionPolicy Bypass -File "${tempScript}"`,
      { timeout: 5000 }
    );
    try { await fsp.unlink(tempScript); } catch {}
    try { await fsp.unlink(cfgFile); } catch {}
    const trimmed = stdout.trim();
    if (trimmed === 'not_found') {
      return { success: false, error: `No running process found for "${name}"` };
    }
    return { success: true, data: { message: `Closed ${name}`, details: trimmed } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to close app' };
  }
}

export async function minimizeAllWindows(): Promise<ToolResult> {
  try {
    const psScript = `
Add-Type @"
using System.Runtime.InteropServices;
public class WinKey {
    [DllImport("user32.dll")]
    static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    const byte VK_LWIN = 0x5B;
    const byte VK_M = 0x4D;
    const uint KEYEVENTF_KEYUP = 0x0002;
    public static void MinimizeAll() {
        keybd_event(VK_LWIN, 0, 0, UIntPtr.Zero);
        keybd_event(VK_M, 0, 0, UIntPtr.Zero);
        keybd_event(VK_M, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
        keybd_event(VK_LWIN, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    }
}
"@
[WinKey]::MinimizeAll()`;
    const tempScript = path.join(os.tmpdir(), `wh_minall_${Date.now()}.ps1`);
    await fsp.writeFile(tempScript, psScript, 'utf-8');
    await execAsync(`powershell -NoProfile -ExecutionPolicy Bypass -File "${tempScript}"`, { timeout: 5000 });
    try { await fsp.unlink(tempScript); } catch {}
    return { success: true, data: { message: 'All windows minimized' } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to minimize windows' };
  }
}

export async function restoreAllWindows(): Promise<ToolResult> {
  try {
    const psScript = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinAPI {
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
}
"@
$count = 0
$callback = {
    param($hWnd, $lParam)
    if ([WinAPI]::IsWindowVisible($hWnd) -and [WinAPI]::IsIconic($hWnd)) {
        [WinAPI]::ShowWindow($hWnd, 9)
        $script:count++
    }
    return $true
}
[WinAPI]::EnumWindows($callback, [IntPtr]::Zero)
Write-Output "restored: $count"
`;
    const tempScript = path.join(os.tmpdir(), `wh_restore_${Date.now()}.ps1`);
    await fsp.writeFile(tempScript, psScript, 'utf-8');
    const { stdout } = await execAsync(
      `powershell -NoProfile -ExecutionPolicy Bypass -File "${tempScript}"`,
      { timeout: 10000 }
    );
    try { await fsp.unlink(tempScript); } catch {}
    const result = stdout.trim();
    const match = result.match(/restored:\s*(\d+)/);
    const count = match ? parseInt(match[1], 10) : 0;
    return { success: true, data: { message: `Restored ${count} window(s)`, count } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to restore windows' };
  }
}

export async function showDesktop(): Promise<ToolResult> {
  try {
    const psScript = `
Add-Type @"
using System.Runtime.InteropServices;
public class WinKey {
    [DllImport("user32.dll")]
    static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    const byte VK_LWIN = 0x5B;
    const byte VK_D = 0x44;
    const uint KEYEVENTF_KEYUP = 0x0002;
    public static void ShowDesktop() {
        keybd_event(VK_LWIN, 0, 0, UIntPtr.Zero);
        keybd_event(VK_D, 0, 0, UIntPtr.Zero);
        keybd_event(VK_D, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
        keybd_event(VK_LWIN, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    }
}
"@
[WinKey]::ShowDesktop()`;
    const tempScript = path.join(os.tmpdir(), `wh_desktop_${Date.now()}.ps1`);
    await fsp.writeFile(tempScript, psScript, 'utf-8');
    await execAsync(`powershell -NoProfile -ExecutionPolicy Bypass -File "${tempScript}"`, { timeout: 5000 });
    try { await fsp.unlink(tempScript); } catch {}
    return { success: true, data: { message: 'Desktop shown' } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to show desktop' };
  }
}

export async function setWindowPosition(titleOrProcess: string, x: number, y: number, width: number, height: number): Promise<ToolResult> {
  try {
    const escaped = titleOrProcess.replace(/`/g, '``').replace(/\$/g, '`$').replace(/"/g, '""');
    const psScript = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinAPI {
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
}
"@
$target = "${escaped}"
$hWnd = [WinAPI]::FindWindow([null]::ToString(), $target)
if ($hWnd -eq [IntPtr]::Zero) {
  $procs = Get-Process -Name $target -ErrorAction SilentlyContinue
  if ($procs) { $hWnd = $procs[0].MainWindowHandle }
}
if ($hWnd -ne [IntPtr]::Zero) {
  $rect = New-Object WinAPI+RECT
  $gotRect = [WinAPI]::GetWindowRect($hWnd, [ref]$rect)
  [WinAPI]::SetWindowPos($hWnd, 0, ${x}, ${y}, ${width}, ${height}, 0x0040) | Out-Null
  if ($gotRect) { Write-Output "moved" } else { Write-Output "moved_unknown_size" }
} else {
  Write-Output "not_found"
}
`;
    const tempScript = path.join(os.tmpdir(), `wh_winpos_${Date.now()}.ps1`);
    await fsp.writeFile(tempScript, psScript, 'utf-8');
    const { stdout } = await execAsync(
      `powershell -NoProfile -ExecutionPolicy Bypass -File "${tempScript}"`,
      { timeout: 5000 }
    );
    try { await fsp.unlink(tempScript); } catch {}
    const result = stdout.trim();
    if (result === 'not_found') {
      return { success: false, error: `Window or process "${titleOrProcess}" not found` };
    }
    const msg = result === 'moved_unknown_size' ? `Window repositioned (previous size unknown)` : `Window repositioned to ${x},${y} (${width}x${height})`;
    return { success: true, data: { message: msg } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to set window position' };
  }
}

export interface StartupEntry {
  name: string;
  command: string;
  location: 'HKCU' | 'HKLM' | 'StartupFolder';
  enabled: boolean;
}

export async function listStartupPrograms(): Promise<ToolResult> {
  try {
    const { stdout } = await execAsync(
      'powershell -Command "$results = @(); $hkcu = Get-ItemProperty -Path \\\"HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\\\" -ErrorAction SilentlyContinue; $hklm = Get-ItemProperty -Path \\\"HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\\\" -ErrorAction SilentlyContinue; $sf = [Environment]::GetFolderPath(\\\"Startup\\\"); if($hkcu){ $hkcu.PSObject.Properties | Where-Object {$_.Name -ne \\\"PSPath\\\" -and $_.Name -ne \\\"PSParentPath\\\" -and $_.Name -ne \\\"PSChildName\\\" -and $_.Name -ne \\\"PSDrive\\\" -and $_.Name -ne \\\"PSProvider\\\"} | ForEach-Object { $results += @{name=$_.Name; command=$_.Value; location=\\\"HKCU\\\"; enabled=\\\"true\\\"} } }; if($hklm){ $hklm.PSObject.Properties | Where-Object {$_.Name -ne \\\"PSPath\\\" -and $_.Name -ne \\\"PSParentPath\\\" -and $_.Name -ne \\\"PSChildName\\\" -and $_.Name -ne \\\"PSDrive\\\" -and $_.Name -ne \\\"PSProvider\\\"} | ForEach-Object { $results += @{name=$_.Name; command=$_.Value; location=\\\"HKLM\\\"; enabled=\\\"true\\\"} } }; Get-ChildItem $sf -Filter *.lnk -ErrorAction SilentlyContinue | ForEach-Object { $results += @{name=$_.BaseName; command=$_.FullName; location=\\\"StartupFolder\\\"; enabled=\\\"true\\\"} }; ConvertTo-Json -Compress $results"',
      { timeout: 10000 }
    );
    const parsed = JSON.parse(stdout.trim());
    const entries: StartupEntry[] = (Array.isArray(parsed) ? parsed : [parsed]).map((e: any) => ({
      name: e.name || 'Unknown',
      command: e.command || '',
      location: e.location || 'Unknown',
      enabled: e.enabled === 'true',
    }));
    return { success: true, data: entries };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to list startup programs' };
  }
}

export async function disableStartupProgram(name: string): Promise<ToolResult> {
  try {
    const cfgFile = path.join(os.tmpdir(), `wh_dsp_${Date.now()}.json`);
    await fsp.writeFile(cfgFile, JSON.stringify({ n: name }), 'utf-8');
    const psScript = `$c = Get-Content '${cfgFile}' | ConvertFrom-Json
$hkcu = Get-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" -ErrorAction SilentlyContinue
$found = $false
if($hkcu){ $hkcu.PSObject.Properties | Where-Object {$_.Name -eq $c.n} | ForEach-Object { Remove-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" -Name $c.n -ErrorAction SilentlyContinue; $found = $true } }
$sf = [Environment]::GetFolderPath("Startup")
$lnk = Join-Path $sf "$($c.n).lnk"
if(Test-Path $lnk){ Remove-Item $lnk -Force; $found = $true }
if($found){ Write-Output "removed" } else { Write-Output "not_found" }
Remove-Item '${cfgFile}' -Force`;
    const tempScript = path.join(os.tmpdir(), `wh_dsp_${Date.now()}.ps1`);
    await fsp.writeFile(tempScript, psScript, 'utf-8');
    const { stdout } = await execAsync(
      `powershell -NoProfile -ExecutionPolicy Bypass -File "${tempScript}"`,
      { timeout: 5000 }
    );
    try { await fsp.unlink(tempScript); } catch {}
    try { await fsp.unlink(cfgFile); } catch {}
    const result = stdout.trim();
    if (result === 'not_found') {
      return { success: false, error: `Startup entry "${name}" not found` };
    }
    return { success: true, data: { message: `Removed "${name}" from startup` } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to remove startup program' };
  }
}

export async function enableStartupProgram(name: string, command: string): Promise<ToolResult> {
  try {
    const cfgFile = path.join(os.tmpdir(), `wh_esp_${Date.now()}.json`);
    await fsp.writeFile(cfgFile, JSON.stringify({ n: name, c: command }), 'utf-8');
    const psScript = `$cfg = Get-Content '${cfgFile}' | ConvertFrom-Json
New-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" -Name $cfg.n -Value $cfg.c -PropertyType String -Force | Out-Null
Write-Output "added"
Remove-Item '${cfgFile}' -Force`;
    const tempScript = path.join(os.tmpdir(), `wh_esp_${Date.now()}.ps1`);
    await fsp.writeFile(tempScript, psScript, 'utf-8');
    await execAsync(
      `powershell -NoProfile -ExecutionPolicy Bypass -File "${tempScript}"`,
      { timeout: 5000 }
    );
    try { await fsp.unlink(tempScript); } catch {}
    try { await fsp.unlink(cfgFile); } catch {}
    return { success: true, data: { message: `Added "${name}" to startup` } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to add startup program' };
  }
}

// ─── TIMER STORE ──────────────────────────────────────────

const activeTimers = new Map<string, { remaining: number; label: string; endTime: number }>();

// ─── OPEN URL ─────────────────────────────────────────────

export async function openUrl(url: string): Promise<ToolResult> {
  try {
    const parsed = new URL(url);
    const allowed = ['http:', 'https:', 'mailto:', 'tel:'];
    if (!allowed.includes(parsed.protocol)) {
      return { success: false, error: `Invalid protocol: ${parsed.protocol}. Allowed: http, https, mailto, tel.` };
    }
    await open(url);
    return { success: true, data: { opened: url } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to open URL' };
  }
}

// ─── BATTERY STATUS ───────────────────────────────────────

export async function batteryStatus(): Promise<ToolResult> {
  try {
    const { stdout } = await execAsync(
      'powershell -Command "$b = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue; if(-not $b){Write-Output \\\"no_battery\\\"; return}; Write-Output (\\\"$($b.EstimatedChargeRemaining)%|$($b.BatteryStatus)|$($b.EstimatedRunTime)|$($b.Chemistry)\\\")"',
      { timeout: 5000 }
    );
    const trimmed = stdout.trim();
    if (trimmed === 'no_battery') {
      return { success: true, data: { hasBattery: false, message: 'No battery detected' } };
    }
    const [percent, status, runTime, chemistry] = trimmed.split('|');
    const statusMap: Record<number, string> = { 1: 'Discharging', 2: 'AC Power', 3: 'Fully Charged', 4: 'Low', 5: 'Critical', 6: 'Charging', 7: 'Charging High', 8: 'Charging Low', 9: 'Undefined', 10: 'Partially Charged' };
    return {
      success: true,
      data: {
        hasBattery: true,
        percent: Number(percent),
        status: Number(status),
        statusText: statusMap[Number(status)] || 'Unknown',
        estimatedRunTime: Number(runTime),
        chemistry: chemistry || 'Unknown'
      }
    };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to get battery status' };
  }
}

// ─── SPEED TEST ────────────────────────────────────────────

export async function speedTest(): Promise<ToolResult> {
  try {
    const pingResult = await execAsync(
      'powershell -Command "$ping = Test-Connection -ComputerName 8.8.8.8 -Count 3 -ErrorAction SilentlyContinue; if($ping){$avg = ($ping | Measure-Object -Property ResponseTime -Average).Average; Write-Output \\\"latency_ms:$([math]::Round($avg,1))\\\"} else {Write-Output \\\"latency_ms:0\\\"}; $adapters = Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object Status -eq \\\"Up\\\" | ForEach-Object { Write-Output (\\\"adapter: $($_.Name) @ $($_.LinkSpeed)\\\") }"',
      { timeout: 15000 }
    );
    const lines = pingResult.stdout.trim().split('\n').filter((l: string) => l.trim());
    const latency = lines.find((l: string) => l.startsWith('latency_ms:'));
    const adapters = lines.filter((l: string) => l.startsWith('adapter:'));
    const latencyMs = latency ? parseFloat(latency.split(':')[1]) : null;

    // Quick download speed estimate
    let speedMbps: number | null = null;
    try {
      const dlResult = await execAsync(
        'powershell -Command "$url = \\\"https://speedtest.tele2.net/1MB.zip\\\"; try{$wc = New-Object System.Net.WebClient; $sw = [System.Diagnostics.Stopwatch]::StartNew(); $data = $wc.DownloadData($url); $sw.Stop(); $mbps = [math]::Round(($data.Length / 1MB) * 8 / $sw.Elapsed.TotalSeconds, 2); Write-Output \\\"dl_speed_mbps:$mbps\\\"} catch{Write-Output \\\"dl_speed_mbps:0\\\"}"',
        { timeout: 20000 }
      );
      const dlLine = dlResult.stdout.trim().split('\n').find((l: string) => l.startsWith('dl_speed_mbps:'));
      if (dlLine) {
        const val = parseFloat(dlLine.split(':')[1]);
        if (val > 0) speedMbps = val;
      }
    } catch {}

    return { success: true, data: { latencyMs, speedMbps, adapters: adapters.map((a: string) => a.replace('adapter: ', '')), internet: latencyMs !== null } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to run speed test' };
  }
}

// ─── SEND EMAIL ────────────────────────────────────────────

export async function sendEmail(params: {
  to: string;
  subject: string;
  body: string;
  smtpServer?: string;
  smtpPort?: number;
  from?: string;
  username?: string;
  password?: string;
}): Promise<ToolResult> {
  try {
    // Pass config as Base64 to avoid writing credentials to disk
    const cfgJson = JSON.stringify({
      server: params.smtpServer || 'smtp.gmail.com',
      port: params.smtpPort || 587,
      from: params.from || params.username || 'you@example.com',
      user: params.username || '',
      pass: params.password || '',
      to: params.to,
      subject: params.subject,
      body: params.body,
    });
    const b64 = Buffer.from(cfgJson, 'utf-8').toString('base64');
    const psScript = `$json = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')); $cfg = $json | ConvertFrom-Json; $smtp = New-Object System.Net.Mail.SmtpClient($cfg.server, $cfg.port); $smtp.EnableSsl = $true; if ($cfg.user -and $cfg.pass) { $smtp.Credentials = New-Object System.Net.NetworkCredential($cfg.user, $cfg.pass) }; $smtp.Send($cfg.from, $cfg.to, $cfg.subject, $cfg.body); Write-Output "sent"`;
    const tempScript = path.join(os.tmpdir(), `wh_se_${Date.now()}.ps1`);
    await fsp.writeFile(tempScript, psScript, 'utf-8');
    await execAsync(`powershell -NoProfile -ExecutionPolicy Bypass -File "${tempScript}"`, { timeout: 20000 });
    try { await fsp.unlink(tempScript); } catch {}
    return { success: true, data: { message: `Email sent to ${params.to}`, to: params.to, subject: params.subject } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to send email. Check SMTP settings.' };
  }
}

// ─── TIMER / REMINDER ──────────────────────────────────────

export async function setTimer(seconds: number, label: string): Promise<ToolResult> {
  try {
    const id = `timer_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const endTime = Date.now() + seconds * 1000;
    activeTimers.set(id, { remaining: seconds, label: label || `Timer (${seconds}s)`, endTime });

    setTimeout(async () => {
      const entry = activeTimers.get(id);
      if (entry) {
        console.log(`[TIMER] "${entry.label}" expired!`);
        try {
          const title = '⏰ Timer';
          const msg = entry.label;
          await execAsync(
            `powershell -NoProfile -Command "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] >` + `$null; $template = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02); $textNodes = $template.GetElementsByTagName('text'); $textNodes.Item(0).AppendChild($template.CreateTextNode('${title.replace(/'/g, "''")}')) | Out-Null; $textNodes.Item(1).AppendChild($template.CreateTextNode('${msg.replace(/'/g, "''")}')) | Out-Null; $toast = [Windows.UI.Notifications.ToastNotification]::new($template); [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('WhatsApp Halper').Show($toast)"`,
            { timeout: 5000 }
          );
        } catch {}
        activeTimers.delete(id);
      }
    }, seconds * 1000);

    return { success: true, data: { id, label: label || `Timer (${seconds}s)`, seconds, endTime: new Date(endTime).toISOString(), message: `Timer set for ${seconds}s: "${label || 'Timer'}"` } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to set timer' };
  }
}

export async function listTimers(): Promise<ToolResult> {
  const now = Date.now();
  const timers = Array.from(activeTimers.entries()).map(([id, t]) => ({
    id,
    label: t.label,
    remainingSeconds: Math.max(0, Math.round((t.endTime - now) / 1000)),
    endTime: new Date(t.endTime).toISOString(),
  }));
  return { success: true, data: { timers, active: timers.length } };
}

export async function cancelTimer(id: string): Promise<ToolResult> {
  if (activeTimers.has(id)) {
    activeTimers.delete(id);
    return { success: true, data: { message: `Timer ${id} cancelled` } };
  }
  return { success: false, error: `Timer ${id} not found` };
}

// ─── RUN CODE ──────────────────────────────────────────────

export async function runCode(filePath: string, args?: string): Promise<ToolResult> {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    return { success: false, error: `File not found: ${resolved}` };
  }
  const ext = path.extname(resolved).toLowerCase();
  let cmd: string;
  let cmdArgs: string[];
  const userArgs = args ? args.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)?.map(a => a.replace(/^["']|["']$/g, '')) || [] : [];
  switch (ext) {
    case '.py': cmd = 'python'; cmdArgs = [resolved, ...userArgs]; break;
    case '.js': cmd = 'node'; cmdArgs = [resolved, ...userArgs]; break;
    case '.ts': cmd = 'npx'; cmdArgs = ['tsx', resolved, ...userArgs]; break;
    case '.sh': cmd = 'bash'; cmdArgs = [resolved, ...userArgs]; break;
    case '.ps1': cmd = 'powershell'; cmdArgs = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', resolved, ...userArgs]; break;
    case '.bat':
    case '.cmd': cmd = 'cmd.exe'; cmdArgs = ['/c', resolved, ...userArgs]; break;
    case '.go': cmd = 'go'; cmdArgs = ['run', resolved, ...userArgs]; break;
    case '.rs': return { success: false, error: 'Rust files require a Cargo project structure. Use runCommand for cargo run.' };
    default: return { success: false, error: `Unsupported file extension: ${ext}. Supported: .py, .js, .ts, .sh, .ps1, .bat, .cmd, .go` };
  }
  try {
    const { stdout, stderr } = await execFileAsync(cmd, cmdArgs, { timeout: 60000, maxBuffer: 1024 * 1024, windowsHide: true });
    const output = (stdout || '').trim() + (stderr ? '\n' + stderr.trim() : '');
    return { success: true, data: { file: resolved, output: output.slice(0, 5000) || '(no output)' } };
  } catch (e: any) {
    const output = (e.stdout || e.stderr || e.message || '').trim().slice(0, 5000);
    return { success: false, error: output || 'Execution failed' };
  }
}

// ─── GIT STATUS ────────────────────────────────────────────

export async function gitStatus(dir?: string): Promise<ToolResult> {
  const cwd = dir || process.cwd();
  try {
    const { stdout } = await execAsync('git status --short --branch', { cwd, timeout: 10000 });
    const lines = stdout.trim().split('\n');
    const branchLine = lines[0] || '';
    const branch = branchLine.replace('## ', '').split('...')[0];
    const changes = lines.slice(1).filter((l: string) => l.trim()).length;
    return { success: true, data: { dir: cwd, branch, changes, status: stdout.trim(), aheadBehind: branchLine.includes('...') ? branchLine.split('...')[1] || '' : '' } };
  } catch (e: any) {
    return { success: false, error: 'Not a git repository or git not installed' };
  }
}

export async function gitRun(args: string, dir?: string): Promise<ToolResult> {
  const cwd = dir || process.cwd();
  try {
    const gitArgs = args.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)?.map(a => a.replace(/^["']|["']$/g, '')) || [args];
    const { stdout, stderr } = await execFileAsync('git', gitArgs, { cwd, timeout: 30000, windowsHide: true });
    const output = (stdout || stderr || '').trim();
    return { success: true, data: { command: `git ${args}`, output: output.slice(0, 5000) || '(no output)' } };
  } catch (e: any) {
    const output = (e.stdout || e.stderr || e.message || '').trim().slice(0, 5000);
    return { success: false, error: output || 'Git command failed' };
  }
}

// ─── OCR (Optical Character Recognition) ───────────────────

export async function ocr(imagePath: string): Promise<ToolResult> {
  const resolved = path.resolve(imagePath);
  if (!fs.existsSync(resolved)) {
    return { success: false, error: `Image not found: ${resolved}` };
  }
  try {
    const { stdout: tesseractCheck } = await execAsync('powershell -Command "Get-Command tesseract -ErrorAction SilentlyContinue; if($?){Write-Output \\\"found\\\"}else{Write-Output \\\"not_found\\\"}"', { timeout: 5000 });
    if (tesseractCheck.trim() !== 'found') {
      return { success: false, error: 'Tesseract OCR not installed. Install it with: winget install TesseractOCR.Tesseract' };
    }
    const { stdout } = await execAsync(`tesseract "${resolved}" stdout -l eng 2>nul`, { timeout: 30000 });
    const text = stdout.trim() || '(no text detected)';
    return { success: true, data: { text, source: resolved, lines: text.split('\n').length } };
  } catch (e: any) {
    return { success: false, error: e.message || 'OCR failed. Install Tesseract: winget install TesseractOCR.Tesseract' };
  }
}

// ─── NEW POWER TOOLS ────────────────────────────────

export async function getInstalledApps(): Promise<ToolResult> {
  try {
    const { stdout } = await execAsync(
      `powershell -Command "Get-ItemProperty HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*, HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*, HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\* 2>$null | Where-Object {$_.DisplayName} | Select-Object DisplayName, DisplayVersion, Publisher, InstallDate | Sort-Object DisplayName | ConvertTo-Json -Compress"`,
      { timeout: 15000, maxBuffer: 2 * 1024 * 1024 }
    );
    const apps = stdout.trim() ? JSON.parse(stdout.trim()) : [];
    return { success: true, data: { apps: Array.isArray(apps) ? apps : [apps], total: Array.isArray(apps) ? apps.length : 1 } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to list installed apps' };
  }
}

export async function getNetworkInfo(): Promise<ToolResult> {
  try {
    const { stdout } = await execAsync(
      `powershell -Command "$adapters = Get-NetAdapter -Physical | Where-Object {$_.Status -eq 'Up'}; $result = @(); foreach($a in $adapters){ $ip = Get-NetIPAddress -InterfaceIndex $a.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue | Select-Object -First 1; $dns = Get-DnsClientServerAddress -InterfaceIndex $a.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue; $wifi = if($a.Name -match 'Wi-Fi|WLAN|Wireless'){ (netsh wlan show interfaces) -match 'SSID' -replace '.*:\\s*','' }else{ $null }; $result += @{ interface = $a.Name; status = $a.Status; ip = $ip.IPAddress; subnet = $ip.PrefixLength; gateway = (Get-NetRoute -InterfaceIndex $a.ifIndex -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Select-Object -First 1).NextHop; dns = ($dns.ServerAddresses -join ', '); ssid = $wifi; mac = $a.MacAddress } }; ConvertTo-Json -Compress $result"`,
      { timeout: 10000 }
    );
    const data = stdout.trim() ? JSON.parse(stdout.trim()) : [];
    return { success: true, data: { adapters: Array.isArray(data) ? data : [data] } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to get network info' };
  }
}

export async function makeToastNotification(title: string, message: string): Promise<ToolResult> {
  try {
    const escaped = title.replace(/'/g, "''") + message.replace(/'/g, "''");
    await execAsync(
      `powershell -Command "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] >$null; $template = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02); $textNodes = $template.GetElementsByTagName('text'); $textNodes.Item(0).AppendChild($template.CreateTextNode('${title.replace(/'/g, "''")}')) | Out-Null; $textNodes.Item(1).AppendChild($template.CreateTextNode('${message.replace(/'/g, "''")}')) | Out-Null; $toast = [Windows.UI.Notifications.ToastNotification]::new($template); [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('WhatsApp Halper').Show($toast)"`,
      { timeout: 5000 }
    );
    return { success: true, data: { title, message } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to show notification' };
  }
}

export async function lockWorkstation(): Promise<ToolResult> {
  return powerAction('lock');
}

export async function getServiceStatus(serviceName?: string): Promise<ToolResult> {
  try {
    const filter = serviceName ? ` -Name '${serviceName.replace(/'/g, "''")}'` : '';
    const { stdout } = await execAsync(
      `powershell -Command "Get-Service${filter} | Select-Object Name, DisplayName, Status, StartType, CanStop, CanPauseAndContinue | Sort-Object Name | ConvertTo-Json -Compress"`,
      { timeout: 10000 }
    );
    const data = stdout.trim() ? JSON.parse(stdout.trim()) : [];
    return { success: true, data: { services: Array.isArray(data) ? data : [data] } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to list services' };
  }
}

export async function getWifiNetworks(): Promise<ToolResult> {
  try {
    const { stdout } = await execAsync('netsh wlan show networks mode=Bssid', { timeout: 15000 });
    const networks: { ssid: string; signal: string; security: string; channel: string }[] = [];
    let current: any = {};
    for (const line of stdout.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('SSID')) {
        const m = trimmed.match(/:\s*(.+)/);
        if (m) { if (current.ssid) networks.push(current); current = { ssid: m[1].trim() }; }
      } else if (trimmed.match(/^\s*Signal\s*:/)) {
        const m = trimmed.match(/:\s*(.+)/);
        if (m) current.signal = m[1].trim();
      } else if (trimmed.match(/^\s*Authentication\s*:/)) {
        const m = trimmed.match(/:\s*(.+)/);
        if (m) current.security = m[1].trim();
      } else if (trimmed.match(/^\s*Channel\s*:/)) {
        const m = trimmed.match(/:\s*(.+)/);
        if (m) current.channel = m[1].trim();
      }
    }
    if (current.ssid) networks.push(current);
    return { success: true, data: { networks, total: networks.length } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Wi-Fi not available or no adapters found' };
  }
}

export async function getEventLogs(logName: string = 'System', maxEntries: number = 20): Promise<ToolResult> {
  try {
    const safeLog = logName.replace(/[^a-zA-Z0-9]/g, '');
    const { stdout } = await execAsync(
      `powershell -Command "Get-WinEvent -LogName ${safeLog} -MaxEvents ${Math.min(maxEntries, 100)} -ErrorAction SilentlyContinue | Select-Object TimeCreated, Id, LevelDisplayName, ProviderName, Message | ConvertTo-Json -Compress"`,
      { timeout: 15000, maxBuffer: 2 * 1024 * 1024 }
    );
    const entries = stdout.trim() ? JSON.parse(stdout.trim()) : [];
    return { success: true, data: { log: safeLog, entries: Array.isArray(entries) ? entries : [entries], total: Array.isArray(entries) ? entries.length : (entries.Id ? 1 : 0) } };
  } catch (e: any) {
    return { success: false, error: e.message || `Failed to read '${logName}' event log` };
  }
}

export async function getFileChecksum(filePath: string, algorithm: 'MD5' | 'SHA1' | 'SHA256' = 'SHA256'): Promise<ToolResult> {
  try {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      return { success: false, error: `File not found: ${resolved}` };
    }
    const { stdout } = await execAsync(
      `powershell -Command "(Get-FileHash -Path '${resolved.replace(/'/g, "''")}' -Algorithm ${algorithm}).Hash.ToLower()"`,
      { timeout: 30000 }
    );
    const hash = stdout.trim();
    return { success: true, data: { file: resolved, algorithm, hash } };
  } catch (e: any) {
    return { success: false, error: e.message || 'Failed to compute file hash' };
  }
}

export const toolList: Record<string, { description: string; params: Record<string, string>; dangerous: boolean }> = {
  browserNavigate: { description: 'Navigate Chrome to a URL and wait for it to load. Params: { url }', params: { url: 'Full URL to navigate to (e.g., https://...)' }, dangerous: false },
  browserSearch: { description: 'Search Google and return result snippets (title, URL, snippet). Params: { query }', params: { query: 'Search query' }, dangerous: false },
  browserClick: { description: 'Click an element on the page by CSS selector or visible text. Params: { selector }', params: { selector: 'CSS selector or visible text of element to click' }, dangerous: false },
  browserType: { description: 'Type text into an input field (clears existing content first). Params: { selector, text }', params: { selector: 'CSS selector of input field', text: 'Text to type' }, dangerous: false },
  browserExtract: { description: 'Extract all visible text from the current page. No params.', params: {}, dangerous: false },
  browserScreenshot: { description: 'Take a screenshot of the current browser page (not the whole screen). No params.', params: {}, dangerous: false },
  browserPlayYoutube: { description: 'Search YouTube, open the best matching real video, force playback, and verify it is playing. Use this for any request to play/open a YouTube/yt video, song, music, or clip instead of using browserSearch/browserNavigate/browserClick manually. Params: { query }', params: { query: 'YouTube video/song search query or YouTube URL' }, dangerous: false },
  browserEvaluate: { description: 'Run JavaScript code in the browser page context and get the result. Params: { code }', params: { code: 'JavaScript code to execute' }, dangerous: false },
  browserClose: { description: 'Close the current browser tab. No params.', params: {}, dangerous: false },
  getSystemInfo: { description: 'Get PC system info: CPU, RAM, disk, uptime, OS', params: {}, dangerous: false },
  getProcesses: { description: 'List running processes', params: {}, dangerous: false },
  listFiles: { description: 'List files in a directory', params: { dir: 'Directory path' }, dangerous: false },
  readFile: { description: 'Read a text file (max 1MB)', params: { path: 'File path' }, dangerous: false },
  writeFile: { description: 'Create or overwrite a file with validation, safety checks, dry-run, and existing-mode handling', params: { path: 'File path', content: 'File content', existing: '"rename"|"skip"|"overwrite"|"error" (default rename)', safeMode: 'true/false — prevent writing to system locations (default true)', dryRun: 'true/false — validate without writing (default false)' }, dangerous: false },
  appendFile: { description: 'Append text to a file (good for notes), with validation and safety checks', params: { path: 'File path', content: 'Text to append' }, dangerous: false },
  searchFiles: { description: 'Search files/folders with advanced fuzzy matching (trigram, Jaro-Winkler, phonetic), glob/wildcard, boolean operators (AND/OR/NOT/quoted phrases), natural date parsing', params: { dir: 'Directory path', pattern: 'Name to search for', fuzzy: 'true/false — advanced fuzzy/typo-tolerant matching (default false)', glob: 'true — enable glob/wildcard matching (*, ?, [])', boolean: 'true — enable boolean operators AND/OR/NOT/"exact phrase"', ext: 'File extension filter: ".txt|.pdf"', category: 'Preset: images|documents|archives|videos|music|code|installers', type: 'files|folders|both (default both)', minSize: 'Minimum file size in bytes', maxSize: 'Maximum file size in bytes', modifiedAfter: 'Date, "7 days ago", "yesterday", "last week", "last month"', modifiedBefore: 'Date or natural language', maxDepth: 'Max folder depth (default 10)', maxResults: 'Max results (default 25)', followSymlinks: 'false to skip symbolic links (default true)' }, dangerous: false },
  searchEverything: { description: 'Search entire PC for files/folders by name — tries Everything SDK first (instant), falls back to manual crawl. Advanced fuzzy, natural date filters.', params: { pattern: 'Name to find (REQUIRED)', fuzzy: 'true/false (default true)', type: 'files|folders|both (default both)', scope: 'quick|full (default quick — common folders + all drives on full)', maxResults: 'Max results (default 20)' }, dangerous: false },
  searchContent: { description: 'Search text inside files for a word/phrase', params: { query: 'Text to find (REQUIRED)', dir: 'Directory to search (default user home)', ext: 'File extensions: ".txt|.md|.log" (default: txt,md,log,json,csv,code)', maxResults: 'Max results (default 20)' }, dangerous: false },
  deleteFile: { description: 'Delete a file or folder (optionally to Recycle Bin)', params: { path: 'File/folder path', recycleBin: 'true to send to Recycle Bin instead of permanent delete' }, dangerous: true },
  createFolder: { description: 'Create folder(s) with validation, safety checks, dry-run, symlink/junction, and existing-mode handling. Supports single path, array of paths, or nested tree.', params: { path: 'Single folder path', paths: 'Array of folder paths (JSON array)', tree: 'Nested tree object: {"src":{"components":{},"utils":{}}}', existing: '"rename"|"skip"|"overwrite"|"error" (default rename)', safeMode: 'true/false — prevent creating in system locations (default true)', dryRun: 'true/false — validate without creating (default false)', type: '"directory"|"junction"|"symlink" (default directory)', target: 'Target path for junction/symlink' }, dangerous: false },
  organizeFolder: { description: 'Organize files into folders by type', params: { dir: 'Folder path' }, dangerous: false },
  openFile: { description: 'Open a file with its default app', params: { path: 'File path' }, dangerous: false },
  openFolder: { description: 'Open a folder in Windows File Explorer, or open a file\'s parent folder with the file selected', params: { path: 'File or folder path' }, dangerous: false },
  openUrl: { description: 'Open a URL in the default browser', params: { url: 'Full URL (e.g., https://...)' }, dangerous: false },
  runCommand: { description: 'Run any PowerShell/CMD command', params: { command: 'Shell command (REQUIRED)', workingDir: 'Working directory (optional, defaults to server dir)' }, dangerous: true },
  takeScreenshot: { description: 'Take a screenshot of the screen', params: { savePath: 'Optional directory path to save the screenshot in (defaults to temp folder)' }, dangerous: false },
  screenshot: { description: 'Take a screenshot of the screen (alias for takeScreenshot)', params: { savePath: 'Optional directory path to save the screenshot in (defaults to temp folder)' }, dangerous: false },
  clipboardGet: { description: 'Read text from clipboard', params: {}, dangerous: false },
  clipboardSet: { description: 'Copy text to clipboard', params: { text: 'Text to copy' }, dangerous: false },
  powerAction: { description: 'Power action: lock, sleep, shutdown, restart, hibernate', params: { action: 'lock|sleep|shutdown|restart|hibernate' }, dangerous: true },
  cancelShutdown: { description: 'Cancel a pending shutdown', params: {}, dangerous: false },
  getDrives: { description: 'List all drives', params: {}, dangerous: false },
  downloadFile: { description: 'Download a file from a URL', params: { url: 'Download URL', dest: 'Destination path (optional)' }, dangerous: false },
  setVolume: { description: 'Set volume level 0-100', params: { percent: '0-100' }, dangerous: false },
  getVolume: { description: 'Get current volume level', params: {}, dangerous: false },
  muteVolume: { description: 'Mute system volume', params: {}, dangerous: false },
  unmuteVolume: { description: 'Unmute system volume', params: {}, dangerous: false },
  volumeUp: { description: 'Increase volume', params: { steps: 'Number of steps (default 5)' }, dangerous: false },
  volumeDown: { description: 'Decrease volume', params: { steps: 'Number of steps (default 5)' }, dangerous: false },
  getNowPlaying: { description: 'Get currently playing media info (title, artist, album, playback status)', params: {}, dangerous: false },
  mediaPlayPause: { description: 'Toggle play/pause for current media', params: {}, dangerous: false },
  mediaNext: { description: 'Skip to next track', params: {}, dangerous: false },
  mediaPrevious: { description: 'Go to previous track', params: {}, dangerous: false },
  captureWebcam: { description: 'Take a photo from the webcam and send it', params: {}, dangerous: false },
  textToSpeech: { description: 'Make the PC speak text out loud', params: { text: 'Text to speak' }, dangerous: false },
  recordAudio: { description: 'Record audio from microphone for N seconds', params: { duration: 'Recording duration in seconds (3-30)' }, dangerous: false },
  listBluetoothDevices: { description: 'List paired Bluetooth devices', params: {}, dangerous: false },
  getScreenBrightness: { description: 'Get current screen brightness', params: {}, dangerous: false },
  setScreenBrightness: { description: 'Set screen brightness 0-100', params: { percent: '0-100' }, dangerous: false },
  ejectUsb: { description: 'Eject a USB drive safely', params: { drive: 'Drive letter (optional, e.g. D)' }, dangerous: false },
  setWallpaper: { description: 'Set desktop wallpaper from an image file', params: { path: 'Full path to image file' }, dangerous: false },
  getWallpaper: { description: 'Get current wallpaper file path', params: {}, dangerous: false },
  toggleTheme: { description: 'Toggle between light and dark mode', params: {}, dangerous: false },
  getTheme: { description: 'Get current theme (light/dark)', params: {}, dangerous: false },
  listWindows: { description: 'List all open windows with titles and process names', params: {}, dangerous: false },
  focusWindow: { description: 'Bring a window to front by title or process name', params: { titleOrProcess: 'Window title or process name' }, dangerous: false },
  maximizeWindow: { description: 'Maximize a window by title or process name', params: { titleOrProcess: 'Window title or process name' }, dangerous: false },
  minimizeWindow: { description: 'Minimize a specific window by title or process name', params: { titleOrProcess: 'Window title or process name' }, dangerous: false },
  closeApp: { description: 'Gracefully close an application by process name', params: { name: 'Process name (e.g., notepad, chrome)' }, dangerous: false },
  minimizeAllWindows: { description: 'Minimize all open windows', params: {}, dangerous: false },
  restoreAllWindows: { description: 'Restore all minimized windows to their previous state', params: {}, dangerous: false },
  showDesktop: { description: 'Show the desktop (toggle)', params: {}, dangerous: false },
  setWindowPosition: { description: 'Move and resize a window by title or process', params: { titleOrProcess: 'Window title/process', x: 'X position', y: 'Y position', width: 'Width', height: 'Height' }, dangerous: false },
  listStartupPrograms: { description: 'List programs that run at system startup', params: {}, dangerous: false },
  disableStartupProgram: { description: 'Remove a program from startup', params: { name: 'Startup program name' }, dangerous: false },
  enableStartupProgram: { description: 'Add a program to startup', params: { name: 'Display name', command: 'Full command path' }, dangerous: false },
  batteryStatus: { description: 'Get battery charge level and status (laptops)', params: {}, dangerous: false },
  speedTest: { description: 'Test internet speed (latency + download)', params: {}, dangerous: false },
  sendEmail: { description: 'Send an email via SMTP', params: { to: 'Recipient email', subject: 'Subject', body: 'Body text', smtpServer: 'SMTP server (optional)', smtpPort: 'Port (optional)', from: 'From address (optional)', username: 'SMTP username (optional)', password: 'SMTP password (optional)' }, dangerous: false },
  setTimer: { description: 'Set a timer/reminder', params: { seconds: 'Seconds from now', label: 'Reminder label' }, dangerous: false },
  listTimers: { description: 'List all active timers', params: {}, dangerous: false },
  cancelTimer: { description: 'Cancel a running timer by ID', params: { id: 'Timer ID from listTimers' }, dangerous: false },
  runCode: { description: 'Run a code file (.py, .js, .ts, .sh, .ps1, .bat, .go)', params: { filePath: 'Full path to script file', args: 'Arguments to pass (optional)' }, dangerous: false },
  gitStatus: { description: 'Show git branch and uncommitted changes', params: { dir: 'Git repo directory (optional, defaults to project root)' }, dangerous: false },
  gitRun: { description: 'Run any git command', params: { args: 'Git arguments (e.g., log --oneline -5)', dir: 'Git repo directory (optional)' }, dangerous: false },
  ocr: { description: 'Extract text from an image using OCR (requires Tesseract)', params: { imagePath: 'Full path to image file' }, dangerous: false },
  getInstalledApps: { description: 'List installed software/applications', params: {}, dangerous: false },
  getNetworkInfo: { description: 'Get network adapters, IP, gateway, DNS, Wi-Fi SSID', params: {}, dangerous: false },
  makeToastNotification: { description: 'Show a Windows toast notification', params: { title: 'Notification title', message: 'Notification message body' }, dangerous: false },
  lockWorkstation: { description: 'Lock the workstation (Win+L)', params: {}, dangerous: false },
  getServiceStatus: { description: 'List or query Windows services', params: { serviceName: 'Service name (optional — all services if omitted)' }, dangerous: false },
  getWifiNetworks: { description: 'Scan for nearby Wi-Fi networks with signal strength', params: {}, dangerous: false },
  getEventLogs: { description: 'Read Windows Event Log entries', params: { logName: 'Log name: System, Application, Security (default System)', maxEntries: 'Max entries (default 20, max 100)' }, dangerous: false },
  getFileChecksum: { description: 'Compute file hash (MD5, SHA1, SHA256)', params: { path: 'File path', algorithm: 'MD5|SHA1|SHA256 (default SHA256)' }, dangerous: false },
  searchEverythingSdk: { description: 'Search files instantly using Everything SDK (es.exe) — fastest file search on NTFS. Supports regex, path, size, date, type filters.', params: { pattern: 'Name or pattern to search (REQUIRED)', regex: 'true for regex mode', path: 'Limit search to a specific path', type: 'files|folders|both', maxResults: 'Max results (default 100)', sort: 'name|path|date|size|extension', sortDesc: 'true to sort descending', minSize: 'Min size (e.g. "100KB", "1MB")', maxSize: 'Max size', modifiedAfter: 'Modified after date', modifiedBefore: 'Modified before date', attributes: 'File attributes filter' }, dangerous: false },
  ensureEverythingInstalled: { description: 'Check if Everything by voidtools is installed and running. If not, provides download link.', params: {}, dangerous: false },
  sendFileToChat: { description: 'Send a file or folder directly to the chat interface. Call this after searching or locating the file that the user requested.', params: { filePath: 'Absolute path of the file or folder to send (REQUIRED)' }, dangerous: false },
};

export const TOOL_NAMES = Object.keys(toolList);

export async function executeTool(tool: string, params: any): Promise<ToolResult> {
  switch (tool) {
    case 'getSystemInfo': return getSystemInfo();
    case 'getProcesses': return getProcesses();
    case 'listFiles': return listFiles(params?.dir || params?.path || os.homedir());
    case 'readFile': return readFile(params?.path || '');
    case 'writeFile': return writeFile({ path: params?.path || '', content: params?.content || '', existing: params?.existing, safeMode: params?.safeMode !== false, dryRun: params?.dryRun === true });
    case 'appendFile': return appendFile(params?.path || '', params?.content || '');
    case 'searchFiles': return searchFiles(params || {});
    case 'searchEverything': return searchEverything(params || {});
    case 'searchContent': return searchContent(params || {});
    case 'deleteFile': return deleteFile({ path: params?.path || '', recycleBin: params?.recycleBin === true });
    case 'createFolder': return createFolder({
      path: params?.path,
      paths: params?.paths,
      tree: params?.tree,
      existing: params?.existing || 'rename',
      safeMode: params?.safeMode !== false,
      dryRun: params?.dryRun === true,
      type: params?.type || 'directory',
      target: params?.target,
    });
    case 'organizeFolder': return organizeFolder(params?.dir || params?.path || '');
    case 'openFile': return openFile(params?.path || '');
    case 'openFolder': return openFolder(params?.path || '');
    case 'runCommand': return runCommand(params?.command || '', params?.workingDir);
    case 'takeScreenshot': return takeScreenshot(params?.savePath);
    case 'screenshot': return takeScreenshot(params?.savePath);
    case 'clipboardGet': return clipboardGet();
    case 'clipboardSet': return clipboardSet(params?.text || '');
    case 'powerAction': return powerAction(params?.action as PowerAction);
    case 'cancelShutdown': return cancelShutdown();
    case 'getDrives': return getDrives();
    case 'downloadFile': return downloadFile(params?.url || '', params?.dest || '');
    case 'setVolume': return setVolume(Number(params?.percent ?? params?.volume ?? 50));
    case 'getVolume': return getVolume();
    case 'muteVolume': return muteVolume();
    case 'unmuteVolume': return unmuteVolume();
    case 'volumeUp': return volumeUp(Number(params?.steps ?? 5));
    case 'volumeDown': return volumeDown(Number(params?.steps ?? 5));
    case 'getNowPlaying': return getNowPlaying();
    case 'mediaPlayPause': return mediaPlayPause();
    case 'mediaNext': return mediaNext();
    case 'mediaPrevious': return mediaPrevious();
    case 'captureWebcam': return captureWebcam();
    case 'textToSpeech': return textToSpeech(params?.text || '');
    case 'recordAudio': return recordAudio(Number(params?.duration ?? 5));
    case 'listBluetoothDevices': return listBluetoothDevices();
    case 'getScreenBrightness': return getScreenBrightness();
    case 'setScreenBrightness': return setScreenBrightness(Number(params?.percent ?? 50));
    case 'ejectUsb': return ejectUsb(params?.drive || '');
    case 'setWallpaper': return setWallpaper(params?.path || '');
    case 'getWallpaper': return getWallpaper();
    case 'toggleTheme': return toggleTheme();
    case 'getTheme': return getTheme();
    case 'openUrl': return openUrl(params?.url || '');
    case 'listWindows': return listWindows();
    case 'focusWindow': return focusWindow(params?.titleOrProcess || params?.name || '');
    case 'maximizeWindow': return maximizeWindow(params?.titleOrProcess || params?.name || '');
    case 'minimizeWindow': return minimizeWindow(params?.titleOrProcess || params?.name || '');
    case 'closeApp': return closeApp(params?.name || '');
    case 'minimizeAllWindows': return minimizeAllWindows();
    case 'restoreAllWindows': return restoreAllWindows();
    case 'showDesktop': return showDesktop();
    case 'setWindowPosition': return setWindowPosition(params?.titleOrProcess || '', Number(params?.x ?? 0), Number(params?.y ?? 0), Number(params?.width ?? 800), Number(params?.height ?? 600));
    case 'listStartupPrograms': return listStartupPrograms();
    case 'disableStartupProgram': return disableStartupProgram(params?.name || '');
    case 'enableStartupProgram': return enableStartupProgram(params?.name || '', params?.command || '');
    case 'batteryStatus': return batteryStatus();
    case 'speedTest': return speedTest();
    case 'sendEmail': return sendEmail(params);
    case 'setTimer': return setTimer(Number(params?.seconds ?? 60), params?.label || '');
    case 'listTimers': return listTimers();
    case 'cancelTimer': return cancelTimer(params?.id || '');
    case 'runCode': return runCode(params?.filePath || params?.path || '', params?.args || '');
    case 'gitStatus': return gitStatus(params?.dir || '');
    case 'gitRun': return gitRun(params?.args || '', params?.dir || '');
    case 'ocr': return ocr(params?.imagePath || params?.path || '');
    case 'getInstalledApps': return getInstalledApps();
    case 'getNetworkInfo': return getNetworkInfo();
    case 'makeToastNotification': return makeToastNotification(params?.title || '', params?.message || '');
    case 'lockWorkstation': return lockWorkstation();
    case 'getServiceStatus': return getServiceStatus(params?.serviceName || '');
    case 'getWifiNetworks': return getWifiNetworks();
    case 'getEventLogs': return getEventLogs(params?.logName || 'System', Number(params?.maxEntries ?? 20));
    case 'getFileChecksum': return getFileChecksum(params?.path || '', (params?.algorithm || 'SHA256').toUpperCase() as any);
    case 'searchEverythingSdk': return searchEverythingSdk(params || {});
    case 'ensureEverythingInstalled': return ensureEverythingInstalled();
    case 'sendFileToChat': return sendFileToChat(params?.filePath || params?.path || '');
    case 'browserNavigate': return browserNavigate(params?.url || '');
    case 'browserSearch': return browserSearch(params?.query || '');
    case 'browserClick': return browserClick(params?.selector || '');
    case 'browserType': return browserType(params?.selector || '', params?.text || '');
    case 'browserExtract': return browserExtract();
    case 'browserScreenshot': return browserScreenshot();
    case 'browserPlayYoutube': return browserPlayYoutube(params?.query || '');
    case 'browserEvaluate': return browserEvaluate(params?.code || '');
    case 'browserClose': return browserClose();
    default: return { success: false, error: `Unknown tool: ${tool}` };
  }
}
