// Test-only local asset transport for prepared acknowledgment clips.
const fs = require('node:fs');
const path = require('node:path');

function installAckAudioFetch(root = path.join(__dirname, '..')) {
  const previousFetch = globalThis.fetch;
  const previousDocument = globalThis.document;
  const directory = path.join(root, 'public/audio/ack');
  globalThis.document = { baseURI: 'http://orvix.local/' };
  globalThis.fetch = async input => {
    const name = decodeURIComponent(new URL(String(input)).pathname.split('/').pop() || '');
    const text = fs.readFileSync(path.join(directory, name), 'utf8');
    return { ok: true, status: 200, text: async () => text };
  };
  return () => {
    globalThis.fetch = previousFetch;
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  };
}

module.exports = { installAckAudioFetch };
