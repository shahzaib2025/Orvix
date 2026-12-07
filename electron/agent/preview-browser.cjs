// One lazily launched browser per agent turn; captures still use fresh contexts.
// Long website runs issue dozens of captures against the same browser process,
// which accumulates graphics/context state until screenshots start failing
// with "Target page, context or browser has been closed". Counting captures
// and recycling the process past a threshold keeps late-run captures working.
function createPreviewBrowser(signal, launch, { recycleAfter = 12 } = {}) {
  let browser = null, pending = null, stopped = false, captures = 0;
  // Recycle a little earlier on normal desktops. The preview browser is long-
  // lived only for a turn; a low threshold prevents accumulated compositor and
  // JS memory from becoming a host-wide stall before the task ends.
  const captureLimit = Math.min(recycleAfter, 8);
  async function get() {
    if (stopped || signal.aborted) throw new Error('Task cancelled.');
    if (browser?.isConnected()) return browser;
    if (!pending) {
      pending = Promise.resolve().then(launch).then(async value => {
        if (stopped || signal.aborted) { await value.close(); throw new Error('Task cancelled.'); }
        browser = value;
        return value;
      }).finally(() => { pending = null; });
    }
    return pending;
  }
  async function closeCurrent() {
    const current = browser;
    const starting = pending;
    browser = null;
    await current?.close().catch(() => {});
    const launched = await starting?.catch(() => null);
    if (launched && launched !== current) await launched.close().catch(() => {});
  }
  // Drops the current browser process but leaves the session usable: the next
  // get() launches a fresh process. Called automatically by noteCapture().
  async function recycle() {
    await closeCurrent();
    captures = 0;
  }
  // Call once per completed preview capture. Past the threshold the
  // browser is recycled so the NEXT capture starts clean; the just-finished
  // capture is unaffected.
  async function noteCapture() {
    if (stopped || signal.aborted) return { captures, recycled: false };
    captures++;
    if (captures >= captureLimit) { await recycle(); return { captures: 0, recycled: true }; }
    return { captures, recycled: false };
  }
  function stats() { return { captures, recycleAfter: captureLimit }; }
  async function stop() {
    stopped = true;
    signal.removeEventListener('abort', abort);
    await closeCurrent();
  }
  const abort = () => { void stop(); };
  signal.addEventListener('abort', abort, { once: true });
  return { get, stop, recycle, noteCapture, stats };
}
module.exports = { createPreviewBrowser };
