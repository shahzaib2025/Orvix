// Storyboards are public prose, not a rigid model response schema. Preserve the
// complete source as a fallback when two clearly labelled options are absent.

export type DesignOptionItem = {
  label: 'A' | 'B';
  title?: string;
  body: string;
  selected: boolean;
};

export type DesignOptionsPresentationResult = {
  options: [DesignOptionItem, DesignOptionItem];
  selected?: 'A' | 'B';
  reason?: string;
  status?: string;
  streaming?: boolean;
  incomplete?: boolean;
  sourceId?: string;
  blueprint?: string;
  prefaceText?: string;
  afterText?: string;
};

export function normalizeStoryboardText(text: string): string {
  if (!text || typeof text !== 'string') return text;
  let s = text;
  const sectionPatterns = [
    // Option markers
    /(?:[-*•+]|\d+[.)])?[ \t]*(?:#{1,6}[ \t]*)?(?:\*\*)?(?:(?:SELECTED|CHOSEN)\s*[-—–:,]\s*)?(?:option|direction|prompt|concept|design|approach|variation|alternative)\s*[:—–-]?[ \t]*[AB12]\b(?!['’])(?:\s*[:—–-]|\s*\*\*|\s*\([^)]*\)|\s*["'“‘])/i,
    // Selection reason
    /(?:#{1,6}[ \t]*)?(?:\*\*)?(?:selection reason|selection rationale|reason chosen|rationale|reason for (?:selection|choosing)|chosen direction reason)\b\s*[:—–-]?/i,
    // Structural difference
    /(?:#{1,6}[ \t]*)?(?:\*\*)?structural\s*(?:&|and)\s*(?:conceptual\s+)?difference\b\s*[:—–-]?/i,
    // Layout blueprint
    /(?:#{1,6}[ \t]*)?(?:\*\*)?(?:selected\s+(?:layout\s+)?blueprint|layout\s+blueprint|chosen\s+(?:layout\s+)?blueprint|selected\s+blueprint|selected\s+layout|section\s+plan|layout\s+plan)\b\s*[:—–-]?/i,
    // Outcome status lines
    /(?:Revision needed before building\.|Selected direction can proceed\.|Comparing the selected direction…|Option generation interrupted; this draft is incomplete\.)/i,
  ];

  for (const pattern of sectionPatterns) {
    const globalPattern = new RegExp('(?:([.!?])\\s+|([|;])\\s*)(' + pattern.source + ')', 'gi');
    s = s.replace(globalPattern, (_match, punct, _sep, header) => {
      const prefix = punct ? punct + '\n\n' : '\n\n';
      return prefix + header;
    });
  }
  return s;
}

export function designOptionsPresentation(rawText: string, streaming = false): DesignOptionsPresentationResult | null {
  if (!rawText || typeof rawText !== 'string') return null;
  const text = normalizeStoryboardText(rawText);
  const interrupted = /Option generation interrupted; this draft is incomplete\./i.test(text);
  const partial = streaming || interrupted;

  // Matches option headers like:
  // "Option A", "Option B", "Option 1", "Option 2", "Direction A"
  // "### Option A: Clean Grid", "**Option B - Editorial Flow**"
  // "1. **Option A**", "- Option A:", "SELECTED: Option A"
  // "**Option B — The Ledger** *(not for construction)*"
  // "Design A", "Approach B", "Alternative 1", "Variation 2"
  // Leave the line ending unconsumed. Otherwise matchAll starts searching after
  // the newline and misses an immediately following option heading that needs
  // that same newline as its line-start anchor.
  const markerRegex = /(?:^|\n)[ \t]*(?:[-*•+]|\d+[.)])?[ \t]*(?:#{1,6}[ \t]*)?(?:\*\*)?(?:(SELECTED|CHOSEN)\s*[-—–:,]\s*)?(?:option|direction|prompt|concept|design|approach|variation|alternative)\s*[:—–-]?[ \t]*([AB12])\b(?!['’])([ \t]*[:—–-][ \t]*)?([^\r\n]*?)(?=\r?\n|$)/gi;

  const rawMatches = [...text.matchAll(markerRegex)];
  if (rawMatches.length < (partial ? 1 : 2)) return null;

  // Map 1 -> A, 2 -> B
  const markers = rawMatches.map(match => {
    let rawLabel = match[2].toUpperCase();
    if (rawLabel === '1') rawLabel = 'A';
    else if (rawLabel === '2') rawLabel = 'B';
    const separator = match[3]?.trim() ?? '';
    let tail = match[4] ? match[4].trim() : '';
    tail = tail.replace(/^\*+/, '').replace(/\*+$/, '').trim();
    tail = tail.replace(/\s*(?:\*|_)?\((?:not for construction|selected|chosen|build this)[^)]*\)(?:\*|_)?\s*$/i, '').trim();
    tail = tail.replace(/^\s*(?:\*|_)?\((?:not for construction|selected|chosen|build this)[^)]*\)(?:\*|_)?\s*/i, '').trim();
    tail = tail.replace(/^[-—–:,][ \t]*/, '').replace(/[-—–:,][ \t]*$/, '').trim();
    tail = tail.replace(/^\*+/, '').replace(/\*+$/, '').trim();

    let title = '';
    let inlineBody = '';
    const colonSplit = tail.match(/^([^:]{1,80})\s*:\s*(.+)$/);
    const isHeading = /[#*]/.test(match[0].slice(0, 15));
    if (colonSplit) {
      title = colonSplit[1].replace(/^[-—–:]\s*/, '').replace(/^(?:not for construction|selected|chosen|build this)\s*[,—–-]?\s*/i, '').replace(/\*+$/, '').trim();
      inlineBody = colonSplit[2].replace(/^\*+/, '').trim();
      inlineBody = colonSplit[2].trim();
    } else if (isHeading && tail.length <= 80 && !/[.!?]\s/.test(tail)) {
      title = tail;
    } else if (separator.startsWith(':')) {
      // The colon after the label introduces the option copy, as in
      // "Option A: a centered product composition".
      inlineBody = tail;
    } else if (/^[:—–-]\s*/.test(tail)) {
      inlineBody = tail.replace(/^[:—–-]\s*/, '').trim();
    } else if (tail.length > 100) {
      // Long prose after the label is usually a same-line option description,
      // not a usable card title.
      inlineBody = tail;
    } else {
      title = tail;
    }

    title = title.replace(/^\*+/, '').replace(/\*+$/, '').trim();
    const isAnnouncement = Boolean(match[1]) || /^(?:selected|chosen|winner|build this)\b/i.test(match[0].trim());

    return {
      index: match.index!,
      endIndex: match.index! + match[0].length,
      label: rawLabel as 'A' | 'B',
      title: title || undefined,
      selectedTag: Boolean(match[1]) || /\((?:selected|chosen|build this)[^)]*\)/i.test(match[4] || ''),
      isAnnouncement,
      inlineBody,
    };
  });

  // Intelligently select the true definition marker for each option.
  // Announcements like "SELECTED — Option B" or "SELECTED: Option A" can appear
  // before the options or after them. Score candidate markers by body substance
  // so that short announcement lines never replace detailed card content.
  const placeholder = (label: 'A' | 'B') => ({ index: text.length, endIndex: text.length, label, title: undefined, selectedTag: false, isAnnouncement: false, inlineBody: '' });

  function selectBestMarker(label: 'A' | 'B') {
    const matching = markers.filter(m => m.label === label);
    if (!matching.length) {
      return partial ? placeholder(label) : undefined;
    }
    if (matching.length === 1) {
      return matching[0];
    }
    const scored = matching.map(m => {
      let nextPos = text.length;
      for (const other of markers) {
        if (other.index > m.index && other.index < nextPos) {
          nextPos = other.index;
        }
      }
      const rawChunk = text.slice(m.endIndex, nextPos).trim();
      const bodyLen = (m.inlineBody ? m.inlineBody.length : 0) + rawChunk.length;
      const penalty = m.isAnnouncement ? 10000 : 0;
      return { marker: m, score: bodyLen - penalty, bodyLen };
    });
    scored.sort((a, b) => b.score - a.score || b.bodyLen - a.bodyLen || a.marker.index - b.marker.index);
    return scored[0].marker;
  }

  const markerA = selectBestMarker('A');
  const markerB = selectBestMarker('B');
  if (!markerA || !markerB) return null;

  // Delimiters that mark the end of an option block (when appearing strictly AFTER that option's start)
  const delimiterRegex = /(?:^|\n)[ \t]*(?:[-*•+]|\d+[.)])?[ \t]*(?:#{1,6}[ \t]*)?(?:\*\*)?(?:(?:SELECTED|CHOSEN)\s*[-—–:,]\s*)?(?:option|direction|prompt|concept|design|approach|variation|alternative)\s*[:—–-]?[ \t]*[AB12]\b(?!['’])|(?:^|\n)[ \t]*(?:#{1,6}[ \t]*)?(?:\*\*)?\b(?:structural\s*(?:&|and)\s*(?:conceptual\s+)?difference|selection reason|reason for (?:selection|choosing)|reason chosen|next\s+steps?|recommendations?|summary|conclusion)\b\s*[:—–-]?(?:\*\*)?|(?:^|\n)[ \t]*(?:#{1,6}[ \t]*)?(?:\*\*)?(?:selections?|selected|chosen)\s*[:—–-]|(?:^|\n)[ \t]*(?:#{1,6}[ \t]*)?(?:\*\*)?(?:selected\s+(?:layout\s+)?blueprint|layout\s+blueprint|chosen\s+direction|selected\s+option\s*:\s*[AB12])(?:\*\*)?(?:\s*[:—–-]|\r?\n|$)|(?:^|\n)[ \t]*(?:Revision needed before building\.|Selected direction can proceed\.)/gi;

  function extractBody(currentMarker: NonNullable<typeof markerA>, otherMarker: NonNullable<typeof markerB>): { body: string; endIndex: number } {
    const start = currentMarker.endIndex;
    let end = text.length;

    delimiterRegex.lastIndex = start;
    let delimMatch: RegExpExecArray | null;
    while ((delimMatch = delimiterRegex.exec(text)) !== null) {
      if (delimMatch.index >= start) {
        end = delimMatch.index;
        break;
      }
    }

    if (otherMarker.index > currentMarker.index && otherMarker.index < end) {
      end = otherMarker.index;
    }

    const followingBody = text.slice(start, end)
      .replace(/^\*\*/, '')
      .replace(/\*\*$/, '')
      .replace(/^\s*[:—–-]\s*/, '')
      .trim();
    return {
      body: [currentMarker.inlineBody, followingBody].filter(Boolean).join('\n\n'),
      endIndex: end
    };
  }

  const aResult = extractBody(markerA, markerB);
  const bResult = extractBody(markerB, markerA);
  const aBody = aResult.body;
  const bBody = bResult.body;

  // Do not promote a commentary sentence that merely says
  // "Option A / Option B / Selected: A" into a comparison card. A completed
  // card needs a real title or description on at least one side; a thin or
  // empty opposing option still renders honestly ("This option was not
  // completed") instead of dropping a valid recorded brief.
  const meaningful = (value: string | undefined) => String(value ?? '').replace(/[\s\-—–:|/•*#()[\]{}]+/g, '').length >= 5;
  if (!partial && !meaningful([markerA.title, aBody].filter(Boolean).join(' ')) && !meaningful([markerB.title, bBody].filter(Boolean).join(' '))) return null;

  // Older option records sometimes place a structural comparison between
  // Option B and the selection. Keep it out of Option B's card and surface it
  // with the selection reason instead.
  const structuralDifferenceRegex = /(?:^|\n)[ \t]*(?:[-*•+]|\d+[.)])?[ \t]*(?:#{1,6}[ \t]*)?(?:\*\*)?\bstructural\s*(?:&|and)\s*(?:conceptual\s+)?difference\b(?:\*\*)?\s*[:—–-]?\s*(?:\*\*)?([^\n]+)/i;
  const structuralDifferenceMatch = structuralDifferenceRegex.exec(text);

  // Extract selection reason (including the accepted "Selection:" shorthand).
  const reasonRegex = /(?:^|\n)[ \t]*(?:#{1,6}[ \t]*)?(?:\*\*)?\b(?:selection reason|selection rationale|reason chosen|rationale|reason for (?:selection|choosing)|chosen direction reason|selection\s*[:—–-])\s*[:—–-]?\s*(?:\*\*)?\s*([^\n]+(?:\n(?!\n[ \t]*(?:#{1,6}|[-*•+]|\d+[.)]|\*\*|[A-Z][a-z]+:))[^\n]+)*)/i;
  const reasonMatch = reasonRegex.exec(text);
  const selectionReason = reasonMatch ? reasonMatch[1].replace(/^\*\*/, '').replace(/\*\*$/, '').split(/\r?\n[ \t]*(?:Revision needed before building\.|Selected direction can proceed\.|Comparing the selected direction…|Option generation interrupted;)/i)[0].trim() : '';
  const structuralDifference = structuralDifferenceMatch?.[1]?.replace(/^\*\*/, '').replace(/\*\*$/, '').trim();
  const reason = [structuralDifference ? `Structural difference: ${structuralDifference}` : '', selectionReason].filter(Boolean).join(' ');

  // Extract status if present
  const statusMatch = /(?:^|\n)[ \t]*(Revision needed before building\..*|Selected direction can proceed\..*|Comparing the selected direction…|Option generation interrupted; this draft is incomplete\.)/i.exec(text);
  const status = statusMatch ? statusMatch[1].trim() : '';

  // Determine which option is selected
  let selectedOption: 'A' | 'B' | undefined;

  const announcedSelection = /(?:^|\n)[ \t]*(?:selected|chosen)\b[^\r\n]*?\b(?:option|direction|concept|design|approach)\s*[:#]?\s*([AB12])\b(?!['’])/im.exec(text)?.[1]?.toUpperCase();
  if (announcedSelection) selectedOption = announcedSelection === '1' ? 'A' : announcedSelection === '2' ? 'B' : announcedSelection as 'A' | 'B';

  if (!selectedOption) {
    // A leading announcement is authoritative, even when its short header is
    // followed by a more detailed block for the same option.
    if (markers.some(marker => marker.label === 'A' && marker.selectedTag) || /^\s*(?:\([^)]*(?:selected|build this)[^)]*\)|[—–:-]\s*selected\b)/i.test(aBody)) {
      selectedOption = 'A';
    } else if (markers.some(marker => marker.label === 'B' && marker.selectedTag) || /^\s*(?:\([^)]*(?:selected|build this)[^)]*\)|[—–:-]\s*selected\b)/i.test(bBody)) {
      selectedOption = 'B';
    }
  }

  if (!selectedOption) {
    const globalSelectMatch = /\b(?:selected|chosen)\s*(?:option|direction|concept|design|approach)?\s*[:—–-]?\s*([AB12])\b(?!['’])/i.exec(text);
    if (globalSelectMatch) {
      const char = globalSelectMatch[1].toUpperCase();
      selectedOption = char === '1' ? 'A' : char === '2' ? 'B' : (char as 'A' | 'B');
    }
  }

  if (!selectedOption && reason) {
    const reasonChoiceMatch = /\b(?:chose|chosen|selected|prefer(?:red)?)\s*(?:option|direction|design|approach)?\s*([AB12])\b(?!['’])/i.exec(reason);
    if (reasonChoiceMatch) {
      const char = reasonChoiceMatch[1].toUpperCase();
      selectedOption = char === '1' ? 'A' : char === '2' ? 'B' : (char as 'A' | 'B');
    }
  }

  const optionA: DesignOptionItem = {
    label: 'A',
    title: markerA.title,
    body: aBody.replace(/\n\n(?:Comparing the selected direction…|Option generation interrupted; this draft is incomplete\.)$/, ''),
    selected: selectedOption === 'A',
  };

  const optionB: DesignOptionItem = {
    label: 'B',
    title: markerB.title,
    body: bBody.replace(/\n\n(?:Comparing the selected direction…|Option generation interrupted; this draft is incomplete\.)$/, ''),
    selected: selectedOption === 'B',
  };

  const firstMarkerIndex = Math.min(markerA.index, markerB.index);
  const prefaceRaw = text.slice(0, firstMarkerIndex).trim();
  const prefaceText = prefaceRaw
    .replace(/(?:^|\n)[ \t]*(?:#{1,6}[ \t]*)?Design options(?: and selection)?\s*(?:\r?\n|$)/gi, '')
    .replace(/(?:^|\n)[ \t]*(?:#{1,6}[ \t]*)?Selected option:\s*[AB12]\s*(?:\r?\n|$)/gi, '')
    .trim() || undefined;

  const blueprintMatch = /(?:^|\n)[ \t]*(?:#{1,6}[ \t]*)?(?:\*\*)?(?:Selected\s+(?:layout\s+)?blueprint|Layout\s+blueprint|Chosen\s+(?:layout\s+)?blueprint)\b/i.exec(text);
  let afterText: string | undefined;
  if (blueprintMatch) {
    let after = text.slice(blueprintMatch.index).trim();
    if (status) {
      after = after.replace(new RegExp(`(?:\\r?\\n|^)[ \\t]*${status.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}[ \\t]*$`, 'm'), '').trim();
    }
    afterText = after || undefined;
  } else {
    let endOfOptions = Math.max(aResult.endIndex, bResult.endIndex);
    if (reasonMatch) endOfOptions = Math.max(endOfOptions, reasonMatch.index + reasonMatch[0].length);
    if (structuralDifferenceMatch) endOfOptions = Math.max(endOfOptions, structuralDifferenceMatch.index + structuralDifferenceMatch[0].length);
    if (endOfOptions > 0 && endOfOptions < text.length) {
      let after = text.slice(endOfOptions).trim();
      if (status) {
        after = after.replace(new RegExp(`(?:\\r?\\n|^)[ \\t]*${status.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}[ \\t]*$`, 'm'), '').trim();
      }
      const cleanAfter = after.trim();
      if (cleanAfter && cleanAfter !== aBody.trim() && cleanAfter !== bBody.trim()) {
        afterText = cleanAfter;
      }
    }
  }

  return {
    options: [optionA, optionB],
    selected: selectedOption,
    reason,
    status,
    streaming,
    incomplete: interrupted,
    blueprint: /(?:^|\n)[ \t]*(?:#{1,6}[ \t]*)?(?:\*\*)?(?:Selected\s+(?:layout\s+)?blueprint|Layout\s+blueprint|Chosen\s+(?:layout\s+)?blueprint)(?:\*\*)?[ \t]*[:—–-]?[ \t]*(?:(?:\r?\n)+|[ \t]+|$)([\s\S]*)/i.exec(text)?.[1]?.replace(/\n\n(?:Revision needed before building\.[\s\S]*|Selected direction can proceed\.[\s\S]*|Comparing the selected direction…|Option generation interrupted; this draft is incomplete\.)$/, '').trim(),
    prefaceText,
    afterText,
  };
}

