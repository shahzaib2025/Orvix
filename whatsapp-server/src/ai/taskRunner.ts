import * as db from '../store/db';
import { queryAI, queryAIWithSearch, truncateWords } from './provider';
import type { AIOptions } from './provider';
import * as memoryStore from '../store/memoryStore';
import * as chatStore from '../store/chatStore';

export interface TaskTemplate {
  id: string;
  name: string;
  icon: string;
  instruction: string;
  description: string;
  schedule: { time: string; days: number[] };
  contextSources: { recentMessages: boolean; memoryArchive: boolean; webSearch: boolean; conversationHistory: boolean };
  category: string;
}

export const TASK_TEMPLATES: TaskTemplate[] = [
  {
    id: 'daily-digest',
    name: 'Daily Digest',
    icon: '📰',
    description: 'Summarize the most important messages from the last 24 hours',
    instruction: 'Summarize the most important messages, decisions, and action items from today. Group by topic. Highlight anything urgent.',
    schedule: { time: '08:00', days: [] },
    contextSources: { recentMessages: true, memoryArchive: false, webSearch: false, conversationHistory: false },
    category: 'Summaries',
  },
  {
    id: 'morning-briefing',
    name: 'Morning Briefing',
    icon: '☀️',
    description: 'Weather + news + today\'s agenda',
    instruction: 'Give me a morning briefing: check the weather for my area, search for top tech/AI news, and remind me of any pending topics from recent conversations.',
    schedule: { time: '07:00', days: [1, 2, 3, 4, 5] },
    contextSources: { recentMessages: true, memoryArchive: false, webSearch: true, conversationHistory: false },
    category: 'Briefings',
  },
  {
    id: 'weekly-recap',
    name: 'Weekly Recap',
    icon: '📊',
    description: 'Key discussions and decisions from this week',
    instruction: 'Create a weekly recap of all group discussions. List key decisions made, action items assigned, and important topics discussed. Format as a clean summary.',
    schedule: { time: '18:00', days: [5] },
    contextSources: { recentMessages: true, memoryArchive: true, webSearch: false, conversationHistory: false },
    category: 'Summaries',
  },
  {
    id: 'ai-news',
    name: 'AI News Daily',
    icon: '🤖',
    description: 'Latest AI and tech news delivered daily',
    instruction: 'Search for the latest AI, machine learning, and technology news from today. Give me the top 5 most important stories with brief summaries and why they matter.',
    schedule: { time: '09:00', days: [1, 2, 3, 4, 5] },
    contextSources: { recentMessages: false, memoryArchive: false, webSearch: true, conversationHistory: false },
    category: 'Research',
  },
  {
    id: 'meeting-prep',
    name: 'Meeting Prep',
    icon: '📋',
    description: 'Prepare context before a meeting',
    instruction: 'Review recent conversations and extract all topics, questions, and action items related to upcoming meetings or deadlines. Create a preparation checklist.',
    schedule: { time: '08:30', days: [1, 2, 3, 4, 5] },
    contextSources: { recentMessages: true, memoryArchive: true, webSearch: false, conversationHistory: true },
    category: 'Briefings',
  },
  {
    id: 'action-items',
    name: 'Action Items Tracker',
    icon: '✅',
    description: 'Find pending action items from conversations',
    instruction: 'Scan recent messages and group archives for action items, tasks, deadlines, and commitments. List who is responsible and what is pending.',
    schedule: { time: '17:00', days: [1, 2, 3, 4, 5] },
    contextSources: { recentMessages: true, memoryArchive: true, webSearch: false, conversationHistory: false },
    category: 'Summaries',
  },
  {
    id: 'mood-check',
    name: 'Sentiment Check',
    icon: '💭',
    description: 'Analyze conversation mood and tone',
    instruction: 'Analyze the overall mood and sentiment of recent conversations. Are people happy, stressed, excited? What topics are generating the most engagement? Keep it brief.',
    schedule: { time: '20:00', days: [0, 3, 6] },
    contextSources: { recentMessages: true, memoryArchive: true, webSearch: false, conversationHistory: false },
    category: 'Analysis',
  },
  {
    id: 'knowledge-digest',
    name: 'Knowledge Digest',
    icon: '🧠',
    description: 'Extract useful info and facts from chats',
    instruction: 'Extract key facts, information, links, and useful knowledge shared in recent conversations. Organize them as a reference list. Include who shared what.',
    schedule: { time: '19:00', days: [0] },
    contextSources: { recentMessages: true, memoryArchive: true, webSearch: false, conversationHistory: false },
    category: 'Analysis',
  },
];

export interface TaskRunResult {
  success: boolean;
  result: string;
  error?: string;
  durationMs?: number;
}

export async function executeAITask(
  task: db.AITask,
  aiOpts: Pick<AIOptions, 'provider' | 'model' | 'apiKey' | 'apiKeys' | 'ollamaUrl'>,
  recentMessages: any[],
): Promise<TaskRunResult> {
  const startTime = Date.now();
  try {
    const contextParts: string[] = [];

    // Gather recent messages — filter by target conversation if a specific JID is set
    if (task.contextSources.recentMessages && recentMessages.length > 0) {
      const count = task.recentMessagesCount || 50;
      let msgs = recentMessages.filter(m => !m.key?.fromMe);
      // If task targets a specific conversation, scope context to that conversation
      if (task.targetJid) {
        msgs = msgs.filter(m => m.key?.remoteJid === task.targetJid);
        if (msgs.length === 0) {
          // Fall back to all messages if no target-specific ones found (e.g., targets "Me")
          msgs = recentMessages.filter(m => !m.key?.fromMe);
        }
      }
      msgs = msgs.slice(0, count);
      if (msgs.length > 0) {
        const formatted = msgs.map((m: any) => {
          const text = m.message?.conversation || m.message?.extendedTextMessage?.text || '(media)';
          const sender = m.pushName || m.key?.participant?.split('@')[0] || 'Unknown';
          const time = m.messageTimestamp ? new Date(m.messageTimestamp * 1000).toLocaleString() : '';
          return `[${time}] ${sender}: ${text}`;
        }).join('\n');
        contextParts.push(`RECENT MESSAGES (last ${msgs.length}):\n${formatted}`);
      }
    }

    // Gather memory archive — scope to target conversation if available
    if (task.contextSources.memoryArchive) {
      try {
        let results = memoryStore.searchArchives({ limit: 30 });
        if (task.targetJid) {
          const targetGroup = results.filter(r => r.groupJid === task.targetJid);
          if (targetGroup.length > 0) results = targetGroup;
        }
        if (results.length > 0) {
          const archiveText = results.map(r => {
            const msgs = r.messages.slice(0, 15).map((m: any) =>
              `[${m.timestampISO}] ${m.sender}: ${m.text}`
            ).join('\n');
            return `--- ${r.groupName} (${r.totalMatches} matches) ---\n${msgs}`;
          }).join('\n\n');
          contextParts.push(`MEMORY ARCHIVE:\n${archiveText}`);
        }
      } catch (e) {
        console.error('[AITask] Memory archive read error:', e);
      }
    }

    // Gather conversation history
    if (task.contextSources.conversationHistory) {
      try {
        const history = chatStore.readConversation('ai-task-' + task.id);
        if (history.length > 0) {
          const formatted = history.slice(-20).map(m =>
            `${m.role === 'user' ? 'User' : 'AI'}: ${m.content}`
          ).join('\n');
          contextParts.push(`PREVIOUS TASK HISTORY:\n${formatted}`);
        }
      } catch (e) {
        console.error('[AITask] Conversation history read error:', e);
      }
    }

    // Build the full prompt
    const contextBlock = contextParts.length > 0
      ? `\n\nAVAILABLE CONTEXT:\n${contextParts.join('\n\n')}`
      : '';

    const prompt = `TASK: ${task.instruction}${contextBlock}

Execute the task above using the available context. Be concise and actionable. Send the result directly — no preamble like "Here is" or "Sure!". Just the output.`;

    const fullAiOpts: AIOptions = {
      ...aiOpts,
      systemPrompt: 'You are an AI task assistant. Execute tasks precisely and return concise, useful output. No fluff, no introductions.',
      maxTokens: 1024,
      wordLimit: 300,
    };

    let result: string;
    if (task.contextSources.webSearch) {
      result = await queryAIWithSearch(prompt, fullAiOpts);
    } else {
      result = await queryAI(prompt, fullAiOpts);
    }

    if (!result || !result.trim()) {
      return { success: false, result: '', error: 'AI returned empty response', durationMs: Date.now() - startTime };
    }

    const trimmed = truncateWords(result.trim(), 300);

    // Save to conversation history and summarize if needed
    if (task.contextSources.conversationHistory) {
      const ctxKey = 'ai-task-' + task.id;
      await chatStore.appendToConversation(ctxKey, { role: 'user', content: task.instruction });
      await chatStore.appendToConversation(ctxKey, { role: 'assistant', content: trimmed });
      chatStore.summarizeConversation(ctxKey, queryAI, aiOpts);
    }

    return { success: true, result: trimmed, durationMs: Date.now() - startTime };
  } catch (e: any) {
    const errMsg = e?.message || String(e);
    console.error(`[AITask] Execution failed for "${task.name}":`, errMsg);
    return { success: false, result: '', error: errMsg, durationMs: Date.now() - startTime };
  }
}

// Quick test without sending — returns the AI result only
export async function testAITask(
  task: db.AITask,
  aiOpts: Pick<AIOptions, 'provider' | 'model' | 'apiKey' | 'apiKeys' | 'ollamaUrl'>,
  recentMessages: any[],
): Promise<TaskRunResult> {
  return executeAITask(task, aiOpts, recentMessages);
}

// Track which tasks have already run this minute to prevent double-sends
const ranThisMinute = new Map<string, string>();
const LAST_RUN_CLEANUP_INTERVAL = 120000; // Clean up stale entries every 2 minutes
let lastCleanupTime = 0;

export async function checkAITasks(
  whatsapp: any,
  io: any,
  recentMessages: any[],
): Promise<void> {
  const modes = db.getModes();
  const aiSchedulerCfg = modes.find(m => m.id === 'ai-scheduler');
  if (!aiSchedulerCfg?.enabled) return;

  const tasks = db.getAITasks();
  if (tasks.length === 0) return;

  // Periodic cleanup of ranThisMinute map — remove entries for inactive tasks
  const now = Date.now();
  if (now - lastCleanupTime > LAST_RUN_CLEANUP_INTERVAL) {
    lastCleanupTime = now;
    const activeIds = new Set(tasks.filter(t => t.enabled).map(t => t.id));
    for (const key of ranThisMinute.keys()) {
      if (!activeIds.has(key)) ranThisMinute.delete(key);
    }
  }

  const currentDate = new Date();
  const currentTime = currentDate.getHours().toString().padStart(2, '0') + ':' + currentDate.getMinutes().toString().padStart(2, '0');
  const currentDay = currentDate.getDay();
  const minuteKey = `${currentTime}-${currentDay}`;

  if (!whatsapp.sock) return;

  const settings = db.getSettings();
  const aiOpts = {
    provider: (settings.aiProvider || 'ollama') as 'ollama' | 'groq' | 'cerebras' | 'llm7',
    model: settings.aiProvider === 'ollama'
      ? (settings.aiModel || 'qwen2.5:0.5b')
      : settings.aiProvider === 'cerebras'
        ? (settings.aiModel || 'gpt-oss-120b')
        : settings.aiProvider === 'llm7'
          ? (settings.llm7Model || 'default')
          : (settings.aiModel || 'llama-3.1-8b-instant'),
    apiKey: settings.aiProvider === 'cerebras' ? settings.aiCerebrasApiKey : settings.aiProvider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey,
    apiKeys: settings.aiProvider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys,
    ollamaUrl: settings.aiOllamaUrl,
  };

  for (const task of tasks) {
    if (!task.enabled) continue;
    if (task.schedule.days.length > 0 && !task.schedule.days.includes(currentDay)) continue;
    if (task.schedule.time !== currentTime) continue;

    // Prevent double-send using in-memory dedup (same-minute guard)
    const lastRanKey = ranThisMinute.get(task.id);
    if (lastRanKey === minuteKey) continue;
    ranThisMinute.set(task.id, minuteKey);

    console.log(`[AITask] Executing: "${task.name}" → ${task.targetJid}`);

    try {
      const runResult = await executeAITask(task, aiOpts, recentMessages);

      if (runResult.success && runResult.result) {
        await whatsapp.sendMessageQueued(task.targetJid, { text: runResult.result }, { showComposing: false });
      }

      // Record history
      db.addAITaskRun({
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        taskId: task.id,
        taskName: task.name,
        success: runResult.success,
        result: runResult.success ? runResult.result.substring(0, 500) : '',
        error: runResult.error,
        durationMs: runResult.durationMs || 0,
        executedAt: new Date().toISOString(),
        manual: false,
      });

      // Update task state
      db.updateAITask(task.id, {
        lastRun: new Date().toISOString(),
        lastResult: runResult.success
          ? runResult.result.substring(0, 200)
          : `Error: ${runResult.error}`,
      });

      io.emit('ai-task-completed', {
        taskId: task.id,
        taskName: task.name,
        result: runResult.success ? runResult.result.substring(0, 200) : `Error: ${runResult.error}`,
        success: runResult.success,
        timestamp: new Date().toISOString(),
      });
    } catch (e: any) {
      console.error(`[AITask] Unexpected error for "${task.name}":`, e);
      db.addAITaskRun({
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        taskId: task.id,
        taskName: task.name,
        success: false,
        result: '',
        error: e.message || 'Unknown error',
        durationMs: Date.now() - Date.now(),
        executedAt: new Date().toISOString(),
        manual: false,
      });
      db.updateAITask(task.id, {
        lastRun: new Date().toISOString(),
        lastResult: `Error: ${e.message || 'Unknown error'}`,
      });
      io.emit('ai-task-failed', {
        taskId: task.id,
        taskName: task.name,
        error: e.message || 'Unknown error',
        timestamp: new Date().toISOString(),
      });
    }
  }
}

export async function runAITaskNow(
  taskId: string,
  whatsapp: any,
  io: any,
  recentMessages: any[],
): Promise<TaskRunResult> {
  const tasks = db.getAITasks();
  const task = tasks.find(t => t.id === taskId);
  if (!task) return { success: false, result: '', error: 'Task not found' };

  const settings = db.getSettings();
  const aiOpts = {
    provider: (settings.aiProvider || 'ollama') as 'ollama' | 'groq' | 'cerebras' | 'llm7',
    model: settings.aiProvider === 'ollama'
      ? (settings.aiModel || 'qwen2.5:0.5b')
      : settings.aiProvider === 'cerebras'
        ? (settings.aiModel || 'gpt-oss-120b')
        : settings.aiProvider === 'llm7'
          ? (settings.llm7Model || 'default')
          : (settings.aiModel || 'llama-3.1-8b-instant'),
    apiKey: settings.aiProvider === 'cerebras' ? settings.aiCerebrasApiKey : settings.aiProvider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey,
    apiKeys: settings.aiProvider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys,
    ollamaUrl: settings.aiOllamaUrl,
  };

  const runResult = await executeAITask(task, aiOpts, recentMessages);

  if (runResult.success && runResult.result && whatsapp.sock) {
    try {
      await whatsapp.sendMessageQueued(task.targetJid, { text: runResult.result }, { showComposing: false });
    } catch (e: any) {
      console.error(`[AITask] Manual send failed for "${task.name}":`, e);
    }
  }

  // Record history
  db.addAITaskRun({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    taskId: task.id,
    taskName: task.name,
    success: runResult.success,
    result: runResult.success ? runResult.result.substring(0, 500) : '',
    error: runResult.error,
    durationMs: runResult.durationMs || 0,
    executedAt: new Date().toISOString(),
    manual: true,
  });

  db.updateAITask(task.id, {
    lastRun: new Date().toISOString(),
    lastResult: runResult.success
      ? runResult.result.substring(0, 200)
      : `Error: ${runResult.error}`,
  });

  io.emit('ai-task-completed', {
    taskId: task.id,
    taskName: task.name,
    result: runResult.success ? runResult.result.substring(0, 200) : `Error: ${runResult.error}`,
    success: runResult.success,
    timestamp: new Date().toISOString(),
  });

  return runResult;
}
