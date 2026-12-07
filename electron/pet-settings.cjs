const fs = require('node:fs');
const path = require('node:path');

function createPetSettings({ app, file, onStateChange = () => {}, openPet = () => {}, closePet = () => {} }) {
  const settingsFile = file || path.join(app.getPath('userData'), 'pet-settings.json');
  let enabled = true; // Enabled by default

  try {
    if (fs.existsSync(settingsFile)) {
      const data = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
      if (typeof data.enabled === 'boolean') {
        enabled = data.enabled;
      }
    }
  } catch (error) {
    console.warn('[PetSettings] Failed to read settings from disk:', error.message);
  }

  function save(next) {
    try {
      fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
      const temporary = `${settingsFile}.${process.pid}.tmp`;
      fs.writeFileSync(temporary, JSON.stringify({ version: 1, enabled: next }), { mode: 0o600 });
      fs.renameSync(temporary, settingsFile);
    } catch (error) {
      console.error('[PetSettings] Failed to save settings to disk:', error.message);
    }
  }

  function getState() {
    return {
      supported: process.platform === 'win32',
      enabled,
      status: enabled ? 'on' : 'off',
    };
  }

  async function setEnabled(next) {
    if (typeof next !== 'boolean') throw new Error('Choose whether Orvix Pet is enabled.');
    enabled = next;
    save(next);
    if (next) {
      openPet();
    } else {
      closePet();
    }
    const state = getState();
    onStateChange(state);
    return state;
  }

  return {
    getState,
    setEnabled,
    isEnabled: () => enabled,
  };
}

module.exports = { createPetSettings };
