export type PendingVoiceSteer = {
  taskId: string;
  instruction: string;
  createdAt: number;
};

export type PendingSteerDecision = "confirm" | "decline" | "ignore";

export const VOICE_PENDING_STEER_TTL_MS = 120_000;

const NEGATIVE = /(?:\bno\b|\bnope\b|\bnot now\b|\bdon't\b|\bdo not\b|\bcancel\b|\bstop\b|\bleave it\b|\bnever mind\b|না|না করো|থাক|বাদ|লাগবে না|করব না)/i;
const ADD_CONTEXT = /(?:add|steer|append|current task|যোগ|যুক্ত|সংযোজন)/i;
const ADD_ACTION = /(?:\badd it\b|\badd this\b|\badd that\b|\badd to (?:the )?current\b|যোগ করো|যোগ করে দাও|যুক্ত করো)/i;
const GENERIC_YES = /^(?:yes|yeah|yep|sure|okay|ok|haan|han|hyan|হ্যাঁ|হা|ঠিক আছে|আচ্ছা|go ahead|do it|confirm|proceed)[\s.!?]*$/i;
const SHORT_NO = /^(?:no|nope|na|naa|না|থাক|leave it)[\s.!?]*$/i;

function normalize(value: string): string {
  return String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The pending steer is deliberately confirmed from the user's actual voice
 * transcript. The live model can still confirm with a tool call, but this
 * deterministic path prevents a "yes" from being followed by a false claim
 * that work was added when the model forgot to call the tool.
 */
export function pendingSteerDecision(text: string, assistantQuestion?: string): PendingSteerDecision {
  const reply = normalize(text);
  if (!reply) return "ignore";
  if (NEGATIVE.test(reply) || SHORT_NO.test(reply)) return "decline";
  if (ADD_ACTION.test(reply)) return "confirm";
  const question = normalize(assistantQuestion || "");
  if (GENERIC_YES.test(reply) && question.includes("?") && ADD_CONTEXT.test(question)) return "confirm";
  return "ignore";
}

export function createPendingVoiceSteer(taskId: string, instruction: string, now = Date.now()): PendingVoiceSteer {
  return { taskId, instruction: String(instruction || "").trim(), createdAt: now };
}

export function pendingVoiceSteerExpired(pending: Pick<PendingVoiceSteer, "createdAt"> | null | undefined, now = Date.now()): boolean {
  if (!pending) return true;
  return now - pending.createdAt > VOICE_PENDING_STEER_TTL_MS;
}

export type VoiceRequestMemory = { text: string; at: number };
export const VOICE_REQUEST_MEMORY_TTL_MS = 180_000;

const AGENT_MENTION = /(?:\b(?:orvix\s+)?agent\b|এজেন্ট)/i;
const HANDOFF_ACTION = /(?:\b(?:give|send|pass|hand|forward|delegate)\b|দাও|দিয়ে|পাঠাও|হস্তান্তর|সোঁপে|সঁপে)/i;
const GREETING = /^(?:hello|hi|hey|good morning|good evening|হ্যালো|আসসালামু|সালাম)\b/i;
const REQUEST_MARKER = /(?:\?|\b(?:check|find|look|research|search|investigate|status|news|model|course|build|make|create|fix|update|change|add|remove|delete|write|review|openai|chatgpt)\b|খোঁজ|দেখো|করো|বানাও|তৈরি|ঠিক|যোগ|পরিবর্তন|খুঁজে|জানতে|কি|কী|কোর্স)/i;

/**
 * A deterministic fallback for the exact handoff failure seen in the live log:
 * "Orvix Agent টাকে দাও" after a previous request. The Live model should do this
 * itself, but the controller can guarantee it when the address is explicit.
 */
export function isExplicitAgentHandoff(text: string): boolean {
  const value = String(text || "").trim();
  if (!value || !AGENT_MENTION.test(value)) return false;
  return HANDOFF_ACTION.test(value);
}

export function isVoiceWorkRequest(text: string): boolean {
  const value = String(text || "").trim();
  if (value.length < 12 || GREETING.test(value) || isExplicitAgentHandoff(value)) return false;
  return REQUEST_MARKER.test(value);
}

export function rememberVoiceRequest(
  previous: VoiceRequestMemory | null | undefined,
  text: string,
  now = Date.now(),
): VoiceRequestMemory | null {
  if (!isVoiceWorkRequest(text)) return previous ?? null;
  return { text: String(text).trim(), at: now };
}

export function takeVoiceRequest(
  previous: VoiceRequestMemory | null | undefined,
  now = Date.now(),
  ttl = VOICE_REQUEST_MEMORY_TTL_MS,
): VoiceRequestMemory | null {
  if (!previous?.text) return null;
  return now - previous.at <= ttl ? previous : null;
}
