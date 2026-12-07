const { redactApiKeys } = require('./api-key-check.cjs');

let fallbackStore = null;
function resolveTaskStore(store) {
  if (store && typeof store.read === 'function') return store;
  if (!fallbackStore) {
    try {
      const { app } = require('electron');
      const { createTaskStore } = require('./task-store.cjs');
      if (app) fallbackStore = createTaskStore(app);
    } catch {}
  }
  return fallbackStore;
}

// In-memory store for synced home chat conversations
let syncedHomeConversations = [];

function setSyncedHomeConversations(conversations) {
  if (Array.isArray(conversations)) {
    syncedHomeConversations = conversations;
  }
}

function getSyncedHomeConversations() {
  return syncedHomeConversations;
}

/**
 * Normalizes session title / mention target for fuzzy matching.
 * Handles inputs like: '@["Restaurant"]', '[Restaurant]', '@Restaurant', 'Restaurant'
 */
function cleanSessionTarget(target) {
  if (typeof target !== 'string') return '';
  return target
    .replace(/^@+/, '')
    .replace(/^\[["']?/, '')
    .replace(/["']?\]$/, '')
    .replace(/^["']/, '')
    .replace(/["']$/, '')
    .trim()
    .toLowerCase();
}

/**
 * Lists all available sessions (Agent tasks and Home conversations).
 */
function listSessions({ taskStore, homeConversations = syncedHomeConversations, excludeId = null } = {}) {
  const sessions = [];

  // 1. Agent Tasks
  const store = resolveTaskStore(taskStore);
  const readTasks = store && (typeof store.peekAll === 'function' ? store.peekAll : typeof store.read === 'function' ? store.read : null);
  if (readTasks) {
    try {
      const tasks = readTasks() || [];
      for (const task of tasks) {
        if (!task || task.id === excludeId) continue;
        const firstTurn = task.turns?.[0];
        const lastTurn = task.turns?.at(-1);
        sessions.push({
          id: task.id,
          title: task.title || 'Untitled task',
          kind: 'agent_task',
          updatedAt: task.updatedAt || task.createdAt || Date.now(),
          turnCount: Array.isArray(task.turns) ? task.turns.length : 0,
          preview: (firstTurn?.prompt || task.title || '').slice(0, 120),
          lastReply: (lastTurn?.reply || '').slice(0, 140),
        });
      }
    } catch (err) {
      console.warn('[Cross-Session] Failed reading agent tasks:', err.message);
    }
  }

  // 2. Home Conversations
  const homeList = Array.isArray(homeConversations) ? homeConversations : syncedHomeConversations;
  for (const conv of homeList) {
    if (!conv || conv.id === excludeId) continue;
    const messages = Array.isArray(conv.messages) ? conv.messages : [];
    const firstUserMsg = messages.find(m => m.role === 'user');
    const lastAssistantMsg = [...messages].reverse().find(m => m.role === 'assistant');
    sessions.push({
      id: conv.id,
      title: conv.title || 'Earlier chat',
      kind: 'home_chat',
      profile: conv.profile || 'Fast',
      updatedAt: conv.updatedAt || conv.createdAt || Date.now(),
      turnCount: messages.length,
      preview: (firstUserMsg?.text || conv.title || '').slice(0, 120),
      lastReply: (lastAssistantMsg?.text || '').slice(0, 140),
    });
  }

  // Sort by most recently active first
  return sessions.sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * Tokenizes text into lowercase normalized terms and character n-grams.
 */
function tokenize(text) {
  if (typeof text !== 'string') return new Set();
  const words = text.toLowerCase().match(/[a-z0-9_]{2,}/g) || [];
  return new Set(words);
}

/**
 * Calculates similarity score between query tokens and target text tokens.
 * Incorporates word overlap and token containment.
 */
function calculateRelevanceScore(queryTokens, targetText, recencyMs = 0) {
  if (!queryTokens.size || typeof targetText !== 'string') return 0;
  const targetLower = targetText.toLowerCase();
  let matches = 0;
  for (const token of queryTokens) {
    if (targetLower.includes(token)) {
      matches += 1;
    }
  }
  const termScore = matches / Math.max(1, queryTokens.size);
  // Optional slight boost for recency within 7 days
  const dayDecay = Math.max(0, 1 - (recencyMs / (7 * 24 * 3600 * 1000)));
  return termScore + (dayDecay * 0.1);
}

/**
 * Finds a session by ID, title, or semantic similarity.
 */
function findSession(target, { taskStore, homeConversations = syncedHomeConversations } = {}) {
  if (!target) return null;
  const rawTarget = String(target).trim();
  const cleanedTarget = cleanSessionTarget(rawTarget);
  const store = resolveTaskStore(taskStore);

  const now = Date.now();
  let candidateSessions = [];

  // 1. Check Agent Tasks
  if (store && typeof store.read === 'function') {
    try {
      const tasks = store.read() || [];
      // Exact ID match
      const byId = tasks.find(t => t.id === rawTarget);
      if (byId) return { session: byId, kind: 'agent_task' };

      // Exact title match
      const byTitle = tasks.find(t => t.title && t.title.toLowerCase() === cleanedTarget);
      if (byTitle) return { session: byTitle, kind: 'agent_task' };

      // Substring match
      const bySub = tasks.find(t => t.title && t.title.toLowerCase().includes(cleanedTarget));
      if (bySub) return { session: bySub, kind: 'agent_task' };

      candidateSessions.push(...tasks.map(t => ({
        session: t,
        kind: 'agent_task',
        text: `${t.title || ''} ${(t.turns || []).map(turn => `${turn.prompt || ''} ${turn.reply || ''}`).join(' ')}`,
        age: now - (t.updatedAt || t.createdAt || now),
      })));
    } catch {}
  }

  // 2. Check Home Conversations
  const homeList = Array.isArray(homeConversations) ? homeConversations : syncedHomeConversations;
  const byHomeId = homeList.find(c => c.id === rawTarget);
  if (byHomeId) return { session: byHomeId, kind: 'home_chat' };

  const byHomeTitle = homeList.find(c => c.title && c.title.toLowerCase() === cleanedTarget);
  if (byHomeTitle) return { session: byHomeTitle, kind: 'home_chat' };

  const byHomeSub = homeList.find(c => c.title && c.title.toLowerCase().includes(cleanedTarget));
  if (byHomeSub) return { session: byHomeSub, kind: 'home_chat' };

  candidateSessions.push(...homeList.map(c => ({
    session: c,
    kind: 'home_chat',
    text: `${c.title || ''} ${(c.messages || []).map(m => m.text || '').join(' ')}`,
    age: now - (c.updatedAt || now),
  })));

  // 3. Fallback: Semantic token similarity matching
  const queryTokens = tokenize(cleanedTarget);
  if (queryTokens.size > 0 && candidateSessions.length > 0) {
    let bestMatch = null;
    let highestScore = 0;

    for (const cand of candidateSessions) {
      const score = calculateRelevanceScore(queryTokens, cand.text, cand.age);
      if (score > highestScore && score >= 0.4) {
        highestScore = score;
        bestMatch = { session: cand.session, kind: cand.kind };
      }
    }

    if (bestMatch) return bestMatch;
  }

  return null;
}

/**
 * Summarizes an agent task into a compact, high-value knowledge digest.
 */
function summarizeAgentTask(task) {
  if (!task) return 'Session not found.';
  const turns = Array.isArray(task.turns) ? task.turns : [];
  const goal = turns[0]?.prompt || task.title || 'No prompt recorded';
  const changedFiles = Array.from(new Set(
    turns.flatMap(t => (t.turnReport?.changes || []).map(c => c.path))
  ));

  // Extract key conclusions / decisions from assistant replies
  const highlights = [];
  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i];
    if (!turn.reply) continue;
    const promptSummary = (turn.prompt || '').trim().slice(0, 60);
    // Take the final conclusion / overview paragraphs
    const replyClean = redactApiKeys(turn.reply).trim();
    const paragraphs = replyClean.split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
    const summaryPiece = paragraphs.length > 2
      ? `${paragraphs[0].slice(0, 200)}...\n${paragraphs[paragraphs.length - 1].slice(0, 250)}`
      : replyClean.slice(0, 350);

    highlights.push(`- **Turn ${i + 1} ("${promptSummary}")**: ${summaryPiece}`);
  }

  const lines = [
    `### Knowledge Digest: ${task.title}`,
    `**Session Type:** Agent Task (${turns.length} turn${turns.length === 1 ? '' : 's'})`,
    `**Core Goal:** ${redactApiKeys(goal)}`,
    changedFiles.length ? `**Artifacts & Files Created/Modified:**\n${changedFiles.map(f => `- \`${f}\``).join('\n')}` : '',
    highlights.length ? `**Key Decisions, Answers & Progress:**\n${highlights.slice(-5).join('\n')}` : '',
    task.turns?.at(-1)?.status ? `**Status:** ${task.turns.at(-1).status}` : '',
  ].filter(Boolean);

  return lines.join('\n\n');
}

/**
 * Summarizes a home conversation into a compact knowledge digest.
 */
function summarizeHomeConversation(conv) {
  if (!conv) return 'Conversation not found.';
  const messages = Array.isArray(conv.messages) ? conv.messages : [];
  const highlights = [];

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (msg.role === 'user') {
      const nextAssistant = messages[i + 1]?.role === 'assistant' ? messages[i + 1].text : '';
      if (nextAssistant) {
        highlights.push(`- **Q: ${msg.text.slice(0, 80)}**\n  **A:** ${nextAssistant.slice(0, 220)}...`);
      }
    }
  }

  const lines = [
    `### Knowledge Digest: ${conv.title || 'Chat Session'}`,
    `**Session Type:** Home Chat (${messages.length} message${messages.length === 1 ? '' : 's'})`,
    highlights.length ? `**Discussion Highlights:**\n${highlights.slice(-5).join('\n')}` : '',
  ].filter(Boolean);

  return lines.join('\n\n');
}

/**
 * Queries a session for specific information or returns a summary if query is empty.
 */
function querySession(target, query, { taskStore, homeConversations = syncedHomeConversations } = {}) {
  const match = findSession(target, { taskStore, homeConversations });
  if (!match) {
    const available = listSessions({ taskStore, homeConversations })
      .map(s => `- "${s.title}" (${s.kind})`)
      .slice(0, 10);
    return `Session "${target}" was not found. Available sessions:\n${available.join('\n')}`;
  }

  const { session, kind } = match;
  const q = String(query ?? '').trim().toLowerCase();

  // If query is empty or asking for a general summary, return structured digest
  if (!q || ['summary', 'summarize', 'overview', 'all', 'what is this', 'about'].includes(q)) {
    return kind === 'agent_task' ? summarizeAgentTask(session) : summarizeHomeConversation(session);
  }

  // Specific query: search turns/messages for relevant information
  const keywords = q.split(/\s+/).filter(w => w.length > 2 && !['what', 'was', 'the', 'in', 'and', 'for', 'with', 'from', 'this', 'that'].includes(w));
  
  if (kind === 'agent_task') {
    const turns = Array.isArray(session.turns) ? session.turns : [];
    const scoredTurns = turns.map((turn, index) => {
      const content = `${turn.prompt || ''} ${turn.reply || ''} ${(turn.turnReport?.changes || []).map(c => c.path).join(' ')}`.toLowerCase();
      let score = 0;
      for (const kw of keywords) {
        if (content.includes(kw)) score += 1;
      }
      return { turn, index, score };
    }).filter(item => item.score > 0).sort((a, b) => b.score - a.score);

    if (scoredTurns.length === 0) {
      // Fallback: provide summary with a notice that exact query keywords were not found
      return `No direct mentions of "${query}" found in session "${session.title}". Here is the overall session digest:\n\n${summarizeAgentTask(session)}`;
    }

    const matchingExcerpts = scoredTurns.slice(0, 3).map(({ turn, index }) => {
      const files = (turn.turnReport?.changes || []).map(c => c.path).join(', ');
      return [
        `#### Turn ${index + 1}: "${(turn.prompt || '').slice(0, 100)}"`,
        turn.reply ? `**Reply:**\n${redactApiKeys(turn.reply).slice(0, 1500)}` : '',
        files ? `**Files:** \`${files}\`` : '',
      ].filter(Boolean).join('\n\n');
    });

    return [
      `### Information from Session: "${session.title}" (Matched query: "${query}")`,
      matchingExcerpts.join('\n\n---\n\n'),
    ].join('\n\n');
  } else {
    const messages = Array.isArray(session.messages) ? session.messages : [];
    const matched = messages.filter(m => {
      const text = (m.text || '').toLowerCase();
      return keywords.some(kw => text.includes(kw));
    });

    if (matched.length === 0) {
      return `No direct mentions of "${query}" found in conversation "${session.title}". Here is the summary:\n\n${summarizeHomeConversation(session)}`;
    }

    const excerpts = matched.slice(0, 4).map(m => `**${m.role === 'user' ? 'User' : 'Assistant'}:** ${m.text.slice(0, 600)}`);
    return [
      `### Information from Chat: "${session.title}" (Matched query: "${query}")`,
      excerpts.join('\n\n'),
    ].join('\n\n');
  }
}

module.exports = {
  listSessions,
  findSession,
  summarizeAgentTask,
  summarizeHomeConversation,
  querySession,
  setSyncedHomeConversations,
  getSyncedHomeConversations,
  cleanSessionTarget,
};
