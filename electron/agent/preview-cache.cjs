function clone(value) {
  return typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value));
}

// Stable key order matters: the model may serialize the same workflow/assertion
// objects with a different property order between calls.
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}

function previewKey(input, fingerprint) {
  return JSON.stringify(stable({
    fingerprint: String(fingerprint ?? ''),
    directory: input.directory ?? '',
    url: input.url ?? '',
    viewports: input.viewports ?? null,
    full_page: Boolean(input.full_page),
    selector: input.selector ?? null,
    reduced_motion: Boolean(input.reduced_motion),
    screenshots: input.screenshots !== false,
    interactions: input.interactions ?? null,
    assertions: input.assertions ?? null,
    workflow: input.workflow ?? null,
    motion: input.motion ?? null,
  }));
}

function createPreviewCache({ limit = 8 } = {}) {
  const entries = new Map();
  return {
    get(key) {
      const entry = entries.get(key);
      if (!entry) return null;
      // Refresh insertion order so the hottest unchanged state survives.
      entries.delete(key);
      entries.set(key, entry);
      const result = clone(entry.result);
      result.cached = true;
      result.cachedAt = entry.at;
      result.note = `${result.note ? `${result.note} ` : ''}Source and request unchanged; reused the previous preview. Do not recapture for this state.`;
      return result;
    },
    set(key, result) {
      if (!key || !result) return;
      if (entries.size >= limit && !entries.has(key)) {
        entries.delete(entries.keys().next().value);
      }
      entries.delete(key);
      entries.set(key, { at: Date.now(), result: clone(result) });
    },
    clear() { entries.clear(); },
    size() { return entries.size; },
  };
}

function previewTelemetry({ taskId, requestId, result, durationMs = 0, cached = false, fullPage = false, screenshots = true, fingerprint = '', state = null }) {
  const views = Array.isArray(result?.views) ? result.views : [];
  const images = views.flatMap(view => view?.image ? [view.image] : []);
  const record = {
    op: 'preview',
    taskId: String(taskId ?? ''),
    requestId: String(requestId ?? ''),
    cached: Boolean(cached),
    ms: Math.max(0, Math.round(Number(durationMs) || 0)),
    views: views.length,
    images: images.length,
    fullPage: Boolean(fullPage),
    screenshots: screenshots !== false,
    fingerprint: String(fingerprint ?? '').slice(0, 12),
    state: state ?? null,
  };
  console.info('[Orvix perf]', JSON.stringify(record));
  return record;
}

module.exports = { previewKey, createPreviewCache, previewTelemetry };
