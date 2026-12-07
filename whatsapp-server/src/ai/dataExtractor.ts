import { queryAI } from './provider';
import type { AIOptions } from './provider';
import type { AnalyticsField } from '../store/dataAnalytics';

export interface ExtractionResult {
  values: Record<string, string>;
  confidence: 'high' | 'medium' | 'low';
  error?: string;
}

/**
 * Build a prompt instructing the AI to extract field values from a conversation.
 * Returns the system prompt and user prompt.
 */
function buildExtractionPrompts(
  fields: AnalyticsField[],
  conversation: { role: 'user' | 'assistant'; content: string }[],
  customerName: string,
): { systemPrompt: string; userPrompt: string } {
  const fieldDescriptions = fields
    .filter(f => f.enabled)
    .sort((a, b) => a.order - b.order)
    .map(f => {
      const typeHint = f.type === 'select' && f.options?.length
        ? ` (choose from: ${f.options.join(', ')})`
        : ` (${f.type})`;
      return `  "${f.id}": "${f.aiPrompt}"${typeHint}`;
    })
    .join('\n');

  const conversationText = conversation
    .map(m => `${m.role === 'user' ? 'Customer' : 'Seller (AI)'}: ${m.content}`)
    .join('\n');

  const systemPrompt = `You are a data extraction assistant. Your job is to extract structured information from sales conversations between a seller and a customer.

Extract ONLY information that is explicitly stated or clearly implied in the conversation. Do not invent or guess values. If a piece of information is not found in the conversation, leave the value as an empty string.

For "select" type fields, only use values from the provided options list.

Return ONLY a valid JSON object with field IDs as keys and extracted values as strings. No explanation, no markdown, no code blocks — just raw JSON.`;

  const userPrompt = `Extract the following fields from this sales conversation with "${customerName}":

Fields to extract:
${fieldDescriptions}

Conversation:
${conversationText}

Return only a JSON object like: { "field_id": "extracted value", ... }`;

  return { systemPrompt, userPrompt };
}

/**
 * Parse the AI response into a structured result.
 * Handles JSON wrapped in markdown code blocks or raw JSON.
 */
function parseExtractionResponse(response: string): Record<string, string> {
  if (!response || !response.trim()) return {};

  let cleaned = response.trim();

  // Strip markdown code fences
  const jsonBlockMatch = cleaned.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/);
  if (jsonBlockMatch) {
    cleaned = jsonBlockMatch[1].trim();
  }

  // Try to extract a top-level JSON object
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    cleaned = jsonMatch[0];
  }

  try {
    const parsed = JSON.parse(cleaned);
    if (typeof parsed !== 'object' || parsed === null) return {};
    const result: Record<string, string> = {};
    for (const [key, val] of Object.entries(parsed)) {
      result[key] = val === null || val === undefined ? '' : String(val);
    }
    return result;
  } catch {
    // If JSON parsing fails, try to extract key-value pairs with regex
    const result: Record<string, string> = {};
    const pairRegex = /["']([^"']+)["']\s*:\s*["']([^"']*)["']/g;
    let match;
    while ((match = pairRegex.exec(cleaned)) !== null) {
      result[match[1]] = match[2];
    }
    return result;
  }
}

/**
 * Extract field values from a conversation using the AI provider.
 */
export async function extractFromConversation(
  conversation: { role: 'user' | 'assistant'; content: string }[],
  fields: AnalyticsField[],
  customerName: string,
  aiOpts: AIOptions,
): Promise<ExtractionResult> {
  if (!conversation || conversation.length === 0) {
    return { values: {}, confidence: 'low' };
  }

  const enabledFields = fields.filter(f => f.enabled);
  if (enabledFields.length === 0) {
    return { values: {}, confidence: 'low', error: 'No enabled fields to extract' };
  }

  try {
    const { systemPrompt, userPrompt } = buildExtractionPrompts(enabledFields, conversation, customerName);

    const response = await queryAI(userPrompt, {
      ...aiOpts,
      systemPrompt,
      temperature: 0.1,
      maxTokens: 1024,
      wordLimit: undefined,
    });

    if (!response) {
      return { values: {}, confidence: 'low', error: 'AI returned empty response' };
    }

    const values = parseExtractionResponse(response);

    // Determine confidence based on how many fields were filled
    const filledCount = Object.values(values).filter(v => v && v.trim().length > 0).length;
    const totalCount = enabledFields.length;
    const ratio = totalCount > 0 ? filledCount / totalCount : 0;

    let confidence: 'high' | 'medium' | 'low' = 'low';
    if (ratio >= 0.7) confidence = 'high';
    else if (ratio >= 0.3) confidence = 'medium';

    return { values, confidence };
  } catch (e: any) {
    return {
      values: {},
      confidence: 'low',
      error: e.message || 'Extraction failed',
    };
  }
}

/**
 * Extract field values from a single text message (for quick extraction).
 */
export async function extractFromMessage(
  message: string,
  fields: AnalyticsField[],
  customerName: string,
  aiOpts: AIOptions,
): Promise<ExtractionResult> {
  const conversation = [{ role: 'user' as const, content: message }];
  return extractFromConversation(conversation, fields, customerName, aiOpts);
}
