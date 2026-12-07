const CODE_FENCE = /```[\s\S]*?```/g;
const LONG_INLINE_CODE = /`([^`]{80,})`/g;
const HTML_TAG = /<[^>]+>/g;
const MARKDOWN_LINK = /\[([^\]]+)\]\([^)]+\)/g;
const BARE_URL = /https?:\/\/\S+/gi;
const WINDOWS_PATH = /\b[A-Za-z]:\\(?:[^\\\s,;:]+\\?)+/g;
const UNIX_HOME_PATH = /\/(?:Users|home)\/[^/\s]+\/\S*/g;
const API_KEY = /\b(?:sk|pk|rk|api|key|token)[-_][A-Za-z0-9_-]{12,}\b/gi;
const GOOGLE_KEY = /\bAIza[0-9A-Za-z_-]{20,}\b/g;
const GITHUB_TOKEN = /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g;
const AWS_KEY = /\bAKIA[0-9A-Z]{16}\b/g;
const SLACK_TOKEN = /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+\/=-]{12,}\b/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

function truncateAtSentence(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const sentenceEnd = Math.max(
    cut.lastIndexOf(". "),
    cut.lastIndexOf("! "),
    cut.lastIndexOf("? "),
    cut.lastIndexOf("। "),
  );
  const body = sentenceEnd > max * 0.55 ? cut.slice(0, sentenceEnd + 1) : cut;
  return `${body.trim()} …`;
}

/**
 * The Live model receives a report, not a repository dump. Remove code,
 * credentials, contact details, and machine-specific paths before the report
 * becomes speech. Keep the operational result and verification evidence.
 */
export function sanitizeVoiceReport(value: string, maxChars = 1200): string {
  let text = String(value || "");
  text = text.replace(CODE_FENCE, " [code omitted] ");
  text = text.replace(LONG_INLINE_CODE, "[code omitted]");
  text = text.replace(HTML_TAG, " ");
  text = text.replace(MARKDOWN_LINK, "$1");
  text = text.replace(BARE_URL, "[link]");
  text = text.replace(WINDOWS_PATH, "[path]");
  text = text.replace(UNIX_HOME_PATH, "[path]");
  text = text.replace(API_KEY, "[redacted]");
  text = text.replace(GOOGLE_KEY, "[redacted]");
  text = text.replace(GITHUB_TOKEN, "[redacted]");
  text = text.replace(AWS_KEY, "[redacted]");
  text = text.replace(SLACK_TOKEN, "[redacted]");
  text = text.replace(BEARER, "[redacted]");
  text = text.replace(JWT, "[redacted]");
  text = text.replace(EMAIL, "[redacted]");
  text = text.replace(/^#{1,6}\s*/gm, "");
  text = text.replace(/[ \t]+/g, " ");
  text = text.replace(/\n{3,}/g, "\n\n").trim();
  return truncateAtSentence(text, Math.max(120, maxChars));
}

export function buildVoiceTaskSummary(input: {
  status: string;
  verification?: string;
  changes?: number;
  report?: string;
  maxReportChars?: number;
}): string {
  const status = String(input.status || "unknown");
  const verification = String(input.verification || "not reported");
  const changes = Number.isFinite(input.changes) ? Number(input.changes) : 0;
  const report = sanitizeVoiceReport(input.report || "", input.maxReportChars ?? 1200) || "No written report.";
  return `Agent task status: ${status}. Verification: ${verification}. Changed files: ${changes}. Report: ${report}`;
}
