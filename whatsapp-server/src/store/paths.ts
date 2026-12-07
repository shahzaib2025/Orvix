import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';

function getDataDir(): string {
  if (process.env.WH_DATA_DIR) {
    return path.resolve(process.env.WH_DATA_DIR);
  }
  // For pkg/SEA standalone exe, data lives next to the executable
  if ((process as any).pkg || path.basename(process.execPath).toLowerCase() === 'orvix-whatsapp.exe') {
    return path.join(path.dirname(process.execPath), 'data');
  }
  return path.resolve(__dirname, '../../data');
}

export const DATA_DIR = getDataDir();
export const SESSION_DIR = path.join(DATA_DIR, 'auth_session');
export const MEMORY_DIR = path.join(DATA_DIR, 'memory');
export const CONVERSATIONS_DIR = path.join(DATA_DIR, 'conversations');

const dirs = [DATA_DIR, SESSION_DIR, MEMORY_DIR, CONVERSATIONS_DIR];
for (const dir of dirs) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

// Atomic JSON write: write to temp file, then rename (crash-safe)
export function writeJSONAtomic(filePath: string, data: any): void {
  const tmpPath = filePath + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmpPath, filePath);
  } catch (e: any) {
    // Clean up orphaned temp file on failure
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
    throw e;
  }
}
