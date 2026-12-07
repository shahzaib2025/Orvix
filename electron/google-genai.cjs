// The provider SDK is large and only needed when a live token, worker call or
// evidence review actually starts. Keep app startup independent of it.
let GoogleGenAI;

function googleGenAI(options) {
  if (!GoogleGenAI) ({ GoogleGenAI } = require('@google/genai'));
  return new GoogleGenAI(options);
}

module.exports = { googleGenAI };
