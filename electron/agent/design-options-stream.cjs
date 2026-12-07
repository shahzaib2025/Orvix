// Only public option prose and the public storyboard field enter this stream.
// Reasoning, other tool arguments and tool results must never be passed here.
const LIMIT = 64000;
const optionStart = /(?:^|\n|[.!?|;]\s*|\b)[ \t]*(?:[-*•+]\s*|\d+[.)]\s*)?(?:#{1,6}\s*)?(?:\*\*)?(?:(?:SELECTED|CHOSEN)\s*[-—–:,]\s*)?(?:option|direction|prompt|concept|design|approach|variation|alternative)\s*[:—–-]?[ \t]*[AB12]\b(?!['’])/i;
const briefTool = /^(?:orvix_visual_)?(?:set_)?design_brief$/;

// "Option A / Option B / Selected: A" in ordinary commentary is not a design
// card. Require a real description after the first option label before
// promoting public prose to the design-options stream. Tool arguments are
// exempt because the tool name itself establishes that this is a brief.
function optionDescription(text, match) {
  const rest = text.slice(match.index + match[0].length);
  const next = optionStart.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}
function optionDescriptionLength(text, match) {
  return optionDescription(text, match).replace(/[\s\-—–:|/•*#]+/g, '').length;
}
function optionLooksLikeStatus(text, match) {
  const description = optionDescription(text, match).replace(/^[\s:—–-]+/, '').trim();
  return /^(?:is\s+)?(?:selected|chosen)\s*(?:[),.:;—-]|$)/i.test(description);
}
function formatOptionCardText(value) {
  return String(value ?? '').replace(/\s*\|\s*(?=(?:option|direction|prompt|concept|design|approach|variation|alternative)\s*[AB12]\b|selection\s*[:—–-]|selection reason|selection rationale|selected\s*[:—–-]|selected\s+(?:layout\s+)?blueprint)/gi, '\n\n');
}
function storyboardFromPartialJson(raw) {
  // Decode only complete JSON string characters. A trailing escape or partial
  // unicode escape stays buffered until the next real provider chunk arrives.
  const match = /"storyboard"\s*:\s*"/.exec(raw);
  if (!match) return '';
  let result = '';
  for (let index = match.index + match[0].length; index < raw.length && result.length < LIMIT; index++) {
    const character = raw[index];
    if (character === '"') break;
    if (character !== '\\') { result += character; continue; }
    const escaped = raw[++index];
    if (escaped === undefined) break;
    if (escaped === 'u') {
      const code = raw.slice(index + 1, index + 5);
      if (!/^[a-f\d]{4}$/i.test(code)) break;
      result += String.fromCharCode(parseInt(code, 16)); index += 4;
    } else {
      const escapes = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '"': '"', '\\': '\\', '/': '/' };
      if (!Object.hasOwn(escapes, escaped)) break;
      result += escapes[escaped];
    }
  }
  return result;
}

function createDesignOptionsStream({ enabled, emit, signal }) {
  const send = typeof emit === 'function' ? emit : () => {};
  const texts = new Map(), tools = new Map();
  let active = null, recorded = false, timer = null, last = '', disposed = false;
  const publish = (phase = 'update', suffix = '') => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!enabled || disposed || signal?.aborted && phase !== 'complete' || !active) return;
    // Name the current brief phase on the card so the loop is visible:
    // drafting A, then B, then comparing. Explicit statuses (needs-fix notes,
    // comparison/outcome suffixes) always win over the derived label.
    let label = suffix;
    if (!label && phase === 'update' && active.kind === 'text') {
      const draft = active.text;
      const hasA = /\boption\s*A\b/i.test(draft), hasB = /\boption\s*B\b/i.test(draft);
      const hasSelection = /\bselected\s+option\s*:\s*[AB]\b/i.test(draft)
        || /\bselected\s*:\s*option\s*[AB]\b/i.test(draft)
        || /\b(?:selected|chosen)\b[^\n]{0,40}\boption\s*[AB]\b/i.test(draft);
      label = hasSelection ? 'Comparing the options…' : hasA && hasB ? 'Drafting Option B…' : hasA ? 'Drafting Option A…' : '';
    }
    const text = ['Design options and selection', active.text, label].filter(Boolean).join('\n\n');
    if (text === last && phase !== 'complete') return;
    last = text;
    send({ type: 'model_progress', progressKind: 'agent_update', progressId: 'website-design-options', phase, text });
  };
  const accept = (id, kind, value) => {
    if (!enabled || disposed || signal?.aborted || typeof value !== 'string') return false;
    const match = optionStart.exec(value);
    if (!match) return false;
    if (kind === 'text' && (optionDescriptionLength(value, match) < 5 || optionLooksLikeStatus(value, match))) return false;
    const text = value.slice(match.index).trimStart().slice(0, LIMIT);
    if (active?.id === id && active.text === text) return true;
    const first = !active || active.id !== id;
    active = { id, kind, text }; recorded = false;
    if (first) publish();
    else if (!timer) timer = setTimeout(() => publish(), 75);
    return true;
  };
  const remember = (map, id, value) => {
    map.set(id, value);
    if (map.size > 16) map.delete(map.keys().next().value);
  };
  return {
    text(id, value, delta = false) {
      if (!enabled || typeof value !== 'string') return false;
      // A recorded brief owns the card. Later commentary that merely mentions
      // an option label must stay prose; otherwise a final report sentence
      // re-opens the card and the turn-end finish stamps it "interrupted".
      if (recorded) return false;
      const previous = texts.get(id) ?? '';
      // Ignore replayed older snapshots, but accept an explicit replacement.
      if (!delta && previous.startsWith(value)) return Boolean(optionStart.test(previous));
      const next = (delta ? previous + value : value).slice(0, LIMIT);
      remember(texts, id, next);
      return accept(id, 'text', next);
    },
    tool({ id, name, input, arguments: raw, delta = false }) {
      if (!enabled) return;
      // Same recorded-card protection as text(): a new tool digest must not
      // resurrect drafting once the brief is recorded. Revisions update the
      // card through checking()/record(), not through live digests.
      if (recorded) return;
      const previous = tools.get(id) ?? { name: '', raw: '' };
      if (typeof raw === 'string' && !delta && raw.length < previous.raw.length && previous.raw.startsWith(raw)) return;
      const next = { name: name || previous.name, raw: typeof raw === 'string' ? (delta ? previous.raw + raw : raw).slice(0, LIMIT * 2) : previous.raw };
      remember(tools, id, next);
      if (!briefTool.test(next.name)) return;
      // Full public prose has more detail than its compact tool digest.
      if (active?.kind === 'text' && !recorded) return;
      const storyboard = typeof input?.storyboard === 'string' ? input.storyboard : storyboardFromPartialJson(next.raw);
      accept(id, 'tool', storyboard);
    },
    checking(summary) {
      if (recorded || !active) accept('recorded-brief', 'tool', formatOptionCardText(summary));
      publish('update', 'Comparing the selected direction…');
    },
    record(summary, outcome) {
      const summaryText = formatOptionCardText(summary).trim().slice(0, LIMIT);
      // A successful brief is authoritative. Replace any live commentary that
      // merely mentioned an option label, so the final card cannot keep a fake
      // draft such as "Option A selected), ...".
      const hasBothOptions = /\boption\s*A\b/i.test(summaryText) && /\boption\s*B\b/i.test(summaryText);
      if (hasBothOptions) active = { id: 'recorded-brief', kind: 'tool', text: summaryText };
      else if (!active && enabled) active = { id: 'recorded-brief', kind: 'tool', text: summaryText };
      // The submitted brief owns the final choice, even if drafting changed it.
      // Exactly one selection header is kept: any copies already inside the
      // summary are removed first, then the authoritative line is prepended.
      const selected = /\bselected\s+option\s*:\s*([AB])\b/i.exec(summaryText)?.[1];
      if (active && selected) {
        const body = active.text.replace(/^[ \t]*Selected option:\s*[AB12]\s*(?:\r?\n|$)/gim, '').trim();
        active.text = `Selected option: ${selected}\n\n${body}`;
      }
      publish('complete', outcome);
      recorded = true;
    },
    finish(interrupted = false) {
      if (!recorded) publish('complete', interrupted ? 'Option generation interrupted; this draft is incomplete.' : '');
      if (timer) clearTimeout(timer);
      timer = null;
    },
    needsFix(note) {
      // A rejected brief keeps its draft on the card with the fix instruction,
      // so the next attempt resumes from it instead of starting over.
      if (!active || recorded) return;
      publish('update', note);
    },
    dropDraft() {
      // A rejected brief must not leave its failed draft on the card. The
      // retry publishes its own draft; a recorded card is authoritative and
      // stays untouched.
      if (recorded) return;
      if (timer) clearTimeout(timer);
      timer = null;
      if (active) send({ type: 'model_progress', progressId: 'website-design-options', phase: 'remove' });
      texts.clear(); tools.clear(); active = null; last = '';
    },
    reset() {
      if (timer) clearTimeout(timer);
      timer = null;
      if (active && !recorded) send({ type: 'model_progress', progressId: 'website-design-options', phase: 'remove' });
      texts.clear(); tools.clear(); active = null; recorded = false; last = '';
    },
    dispose() { if (timer) clearTimeout(timer); timer = null; disposed = true; },
  };
}

module.exports = { createDesignOptionsStream, storyboardFromPartialJson };
