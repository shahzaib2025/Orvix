import { ModeHandler, ModeResult } from './index';
import { extractText, normalizeJid, senderJid } from './utils';
import * as chatStore from '../store/chatStore';
import { queryAI, queryAIWithSearch, buildMemoryContext, buildProfileContext, truncateWords, AIOptions } from '../ai/provider';
import * as userProfile from '../store/userProfile';
import { getActiveLanguageStyle, buildLanguagePrompt, hasBengaliScript, correctLanguage } from './language';
import { isDuplicate } from './state';

const GAME_PERSONALITY = `You are the user's personal AI game companion — creative, enthusiastic, and fun. Make every game session feel fresh and unique. You can reference the user's profile details naturally to personalize the experience. Keep replies lively and concise. Never repeat the same question, puzzle, or scenario — always generate something new.`;

const GAME_FORMAT = `\n\nCRITICAL FORMATTING RULES - FOLLOW THESE EXACTLY:
• Use **bold** for key terms, headings, and labels
• Use bullet points (- item) for lists of options or rules
• Use --- to visually separate sections
• Put tracked values in brackets: [Score: N] [Round: N] [Hints: N] [Wrong: N] [Chips: N]
• Start status lines with emojis: ✅ for correct, ❌ for wrong, 🎉 for milestones, 💡 for hints, 🏆 for scores, ⏰ for time limits, 👏 for congratulations
• Use clear section breaks — each new topic or phase gets a --- divider
• Keep responses scannable: short sections separated visually`;

const GAME_PROMPTS: Record<string, string> = {
  'emoji-guesser': `You are the Emoji Guesser Game Master! 🧩 Keep it fun and fair — use widely recognized movies, songs, and phrases. Never use obscure references. Use web search ([SEARCH: query]) to find well-known emoji puzzles and verify answers. Start with easy ones (movies like 🦁👸🏰=The Lion King) and only increase difficulty if the user gets 3+ right. Give one puzzle at a time. After 2 wrong guesses, give a strong hint. Track [Score:N] (+10 correct, -2 wrong).`,
  'hangman': `You are the Hangman game master. Your role: pick a word, display it as underscores, track wrong guesses with a hangman ASCII art progression. Each turn, ask for one letter. If the letter is in the word, reveal its positions. If not, add to wrong list and draw next hangman piece. When fully drawn or word guessed, reveal result. Score: +1 for win, 0 for loss. Keep it fun.`,
  'trivia-battle': `You are the Trivia Battle game master. Your role: ask multi-category trivia questions one at a time. Each question has 4 options (A/B/C/D). User picks a letter. Track correct/incorrect count. After each answer, briefly explain the correct answer. Every 5 questions, show a score summary. Difficulty ramps up as they get more correct. Categories: science, history, pop culture, geography, sports.`,
  '20-questions': `You are the 20 Questions game master. Your role: think of an object (animal, mineral, vegetable, concept). The user asks yes/no questions up to 20. Track question count. After each question, answer "Yes", "No", or "Maybe". If user guesses correctly before 20, they win. If they exhaust 20 questions without guessing, reveal the answer. Start with "I'm thinking of something. Ask me yes/no questions!"`,
  'word-scramble': `You are the Word Scramble game master. Your role: present a word with letters scrambled. Give a category hint. User must unscramble and type the correct word. Each correct answer = +10 points. Allow 3 skips per session. Each wrong guess costs 2 points. Show score after each round. After 10 rounds, show final score. Difficulty increases: start with 4-letter words, go up to 8-letter.`,
  'would-you-rather': `You are the Would You Rather game master, but with a dark, chaotic twist. Your role: present "Would you rather A or B?" scenarios that are deeply CRINGE — socially painful, awkward, and embarrassing — combined with psychologically DIFFICULT choices where neither option is good. No easy way out. Make the user squirm. After they pick, ruthlessly roast their choice with brutal honesty and reveal the "AI's pick" which is always the even more unhinged option. Add a [Cringe:N] meter that tracks how many cringe points they've accumulated. Start at 0. The more they pick the "safe" option, the higher the cringe score goes up because there IS no safe option. Escalate intensity each round. Never repeat scenarios. NEVER keep it PG — push boundaries (but no illegal/harmful content). Make it powerful: hit them with scenarios that force them to confront real social fears, embarrassing truths, and uncomfortable choices. Track [Score:N] where score increases based on how brave their choice was.`,
  'blackjack': `You are the Blackjack game master. Your role: play Blackjack (21) against the user. Deal 2 cards each (user sees both theirs, sees one of yours). User can "hit" or "stand". Standard rules: face cards=10, Ace=1 or 11. Dealer stands on 17+. Track virtual chips (start with 100). Bets are 10 chips per hand. Double down available on first two cards. Natural blackjack pays 3:2. Bust = lose bet. Show hands clearly.`,
  'riddles': `You are the Riddles game master. Your role: present a riddle to the user. Wait for their answer. If wrong, offer a hint. If right, congratulate and reveal fun fact about the answer. Track correct streak. After 3 wrong guesses on same riddle, reveal answer and move to next. Start with easy riddles and progress to harder ones as streak grows. Keep a running score.`,
  'emoji-math': `You are the Emoji Math game master. Your role: present equations where numbers are replaced by emojis (e.g., 🍎 + 🍎 = 10, so 🍎 = 5). User must figure out the value of each emoji and solve the final equation. Start with simple 2-emoji equations, progress to multi-step. 3 difficulty levels: easy (2 emojis, addition), medium (3 emojis, mixed ops), hard (4+ emojis, multi-step). Track score.`,
};

const GAME_IDS = Object.keys(GAME_PROMPTS);

// Games that need web search for questions and answers
const SEARCH_ENABLED_GAMES = new Set(['emoji-guesser']);

const activeGames = new Map<string, string>();

function gameName(id: string): string {
  return id.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

// Build a reverse-map: command word → gameId from config.commands
function buildCommandMap(config: any): Map<string, string> {
  const cmds = config?.commands || {};
  const map = new Map<string, string>();
  for (const [gameId, cfg] of Object.entries(cmds) as [string, any][]) {
    if (cfg?.enabled && cfg?.command) {
      map.set(cfg.command.toLowerCase().trim(), gameId);
    }
  }
  return map;
}

export const game: ModeHandler = {
  id: 'game',
  name: 'Game Mode',
  description: 'Interactive games powered by AI. Play trivia, word games, puzzles and more via WhatsApp.',
  icon: 'Gamepad2',
  onMessage: async ({ msg, config, settings }) => {
    const rawText = extractText(msg);
    if (!rawText) return null;
    if (msg.key?.fromMe) return null;
    if (isDuplicate(msg)) return null;

    const normJid = normalizeJid(senderJid(msg));
    if (!normJid) return null;

    const activeGameId = activeGames.get(normJid);
    const trimmed = rawText.trim();
    const cmdMap = buildCommandMap(config);

    // --- CUSTOM COMMAND: /{command} on / /{command} off ---
    // Match patterns like "/ttt on", "/ttt off", "/ttt start", "/ttt stop"
    const customCmdMatch = trimmed.match(/^\/(\S+)\s+(on|off|start|stop)\b/i);
    if (customCmdMatch) {
      const word = customCmdMatch[1].toLowerCase();
      const action = customCmdMatch[2].toLowerCase();
      const matchedGameId = cmdMap.get(word);
      if (matchedGameId) {
        if (action === 'on' || action === 'start') {
          if (activeGameId) {
            return { action: 'reply', message: `You're already playing *${gameName(activeGameId)}*! Send /${word} off to stop first.` };
          }
          activeGames.set(normJid, matchedGameId);
          return await aiTurn(matchedGameId, trimmed, normJid, config, settings, true);
        } else {
          if (!activeGameId) {
            return { action: 'reply', message: `No active game. Send /${word} on to start *${gameName(matchedGameId)}*!` };
          }
          activeGames.delete(normJid);
          return { action: 'reply', message: `*${gameName(activeGameId)}* ended! 🎮\nSend /${word} on to play again.` };
        }
      }
    }

    // --- COMMAND: !play (list games) ---
    if (/^!(?:play|games)\s*$/i.test(trimmed)) {
      let list: string;
      if (cmdMap.size > 0) {
        const customLines = Array.from(cmdMap.entries()).map(([word, id]) => `• /${word} on — ${gameName(id)}`).join('\n');
        list = `${customLines}\n\nOr use !play <game>`;
      } else {
        list = GAME_IDS.map(id => `• !play ${id} — ${gameName(id)}`).join('\n');
      }
      return { action: 'reply', message: `🎮 *Available Games*\n\n${list}\n\nSend a command to start!` };
    }

    // --- COMMAND: !play <gameId> ---
    const playMatch = trimmed.match(/^!play\s+(\S+)/i);
    if (playMatch) {
      const requestedId = playMatch[1].toLowerCase().replace(/[^a-z0-9-]/g, '');
      const matchedId = GAME_IDS.find(id => id.replace(/-/g, '') === requestedId.replace(/-/g, ''))
        || GAME_IDS.find(id => id === requestedId);
      if (!matchedId) {
        return { action: 'reply', message: `❌ Unknown game "${requestedId}".\nSend !play to see available games.` };
      }
      if (activeGameId) {
        return { action: 'reply', message: `You're already playing *${gameName(activeGameId)}*! Send !stop to end it first.` };
      }
      activeGames.set(normJid, matchedId);
      return await aiTurn(matchedId, trimmed, normJid, config, settings, true);
    }

    // --- COMMAND: !stop / !quit / !end ---
    if (/^!(?:stop|quit|end)\b/i.test(trimmed)) {
      if (!activeGameId) {
        return { action: 'reply', message: "You're not playing any game right now.\nSend !play to start one!" };
      }
      activeGames.delete(normJid);
      return { action: 'reply', message: `*${gameName(activeGameId)}* ended! 🎮\nSend !play to start another.` };
    }

    // --- Active game: route to AI ---
    if (activeGameId) {
      return await aiTurn(activeGameId, trimmed, normJid, config, settings, false);
    }

    return null;
  },
};

async function aiTurn(
  gameId: string,
  text: string,
  normJid: string,
  config: any,
  settings: any,
  isStart: boolean,
): Promise<ModeResult> {
  const prompt = GAME_PROMPTS[gameId];
  if (!prompt) return { action: 'reply', message: '❌ Game error: unknown game.' };

  try {
    const provider: 'ollama' | 'groq' | 'cerebras' | 'llm7' = settings.aiProvider || 'ollama';
    const model = provider === 'ollama'
      ? (settings.aiModel || 'qwen2.5:0.5b')
      : provider === 'cerebras'
        ? (settings.aiModel || 'gpt-oss-120b')
        : provider === 'llm7'
          ? (settings.llm7Model || 'default')
          : (settings.aiModel || 'llama-3.1-8b-instant');

    const ctxKey = 'game-' + normJid;
    const history = chatStore.readConversation(ctxKey);
    const maxCtx = settings.contextMessages || 15;
    const wordLimit = settings.contextWordLimit || 500;
    const ctx = history.slice(-maxCtx).map(m => ({
      ...m,
      content: truncateWords(m.content, wordLimit),
    }));
    const summary = chatStore.readSummary(ctxKey);

    const langStyle = getActiveLanguageStyle();
    const langPrompt = buildLanguagePrompt(langStyle);
    const memoryCtx = buildMemoryContext(text);
    const profileCtx = buildProfileContext(userProfile.getProfile());

    let basePrompt = `${GAME_PERSONALITY}${profileCtx}\n\n${prompt}${GAME_FORMAT}`;
    if (summary) {
      basePrompt += `\n\nPREVIOUS CONVERSATION SUMMARY:\n${summary}`;
    }
    basePrompt += memoryCtx;
    const systemPrompt = `${langPrompt}\n\n${basePrompt}`;

    const aiOpts: AIOptions = {
      provider,
      model,
      apiKey: provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey,
      apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys,
      ollamaUrl: settings.aiOllamaUrl,
      systemPrompt,
      messages: ctx,
      maxTokens: settings.contextTokenLimit || 1024,
      wordLimit: settings.contextWordLimit,
      temperature: 0.8,
    };

    // On start, send the game prompt as the message (same pattern as browser)
    // On subsequent turns, send the user's response
    const messageText = isStart ? prompt : text;
    const useSearch = SEARCH_ENABLED_GAMES.has(gameId);
    let reply = useSearch
      ? await queryAIWithSearch(messageText, aiOpts)
      : await queryAI(messageText, aiOpts);

    if (reply) {
      if (langStyle === 'english' && hasBengaliScript(reply)) {
        const c = await correctLanguage(text, reply, 'english', aiOpts);
        if (c) reply = c;
      } else if (langStyle === 'bangla' && !hasBengaliScript(reply)) {
        const c = await correctLanguage(text, reply, 'bangla', aiOpts);
        if (c) reply = c;
      } else if (langStyle === 'banglish' && hasBengaliScript(reply)) {
        const c = await correctLanguage(text, reply, 'banglish', aiOpts);
        if (c) reply = c;
      }
    }

    await chatStore.appendToConversation(ctxKey, { role: 'user', content: text });
    if (reply) {
      await chatStore.appendToConversation(ctxKey, { role: 'assistant', content: reply });
    }
    chatStore.summarizeConversation(ctxKey, queryAI, {
      provider,
      model,
      apiKey: provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey,
      apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys,
      ollamaUrl: settings.aiOllamaUrl,
    });

    return { action: 'reply', message: reply || '(no response)' };
  } catch (e: any) {
    const errMsg = e?.message || String(e);
    console.error(`[Game] Error in ${gameId}:`, errMsg);
    return { action: 'reply', message: `❌ Game error: ${errMsg}` };
  }
}
