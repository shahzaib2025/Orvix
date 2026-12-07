const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

test('WhatsApp Dashboard UI and Styles Verification', async (t) => {
  await t.test('WhatsAppDashboard.tsx exists and contains core components', () => {
    const filePath = path.join(ROOT, 'src', 'components', 'WhatsAppDashboard.tsx');
    assert.ok(fs.existsSync(filePath), 'WhatsAppDashboard.tsx must exist');
    const content = fs.readFileSync(filePath, 'utf-8');

    // 1. QR Code requirement
    assert.match(content, /AuthenticQRCode/, 'Contains SVG QR Code generator');
    assert.doesNotMatch(content, /wa-qr-laser/, 'wa-qr-laser removed per user request');
    assert.match(content, /QR refreshes in/, 'Contains QR countdown timer');
    assert.match(content, /wa-pairing-code/, 'Contains Phone pairing code tab');

    // 2. Connection monitor requirement
    assert.match(content, /Active Session Monitor/, 'Contains Connection Monitor');
    assert.match(content, /Network Latency/, 'Contains Network Latency telemetry');
    assert.match(content, /Phone Battery/, 'Contains Battery telemetry');
    assert.match(content, /Signal Protocol/, 'Contains Signal Protocol E2EE info');
    assert.match(content, /Autonomous AI Agent/, 'Contains AI Agent mode integration');

    // 3. Bottom latest messages requirement
    assert.match(content, /Latest Messages & Real-Time Stream|Latest Messages/, 'Contains Latest Messages Stream');
    assert.match(content, /wa-messages-list/, 'Contains message rows list');
    assert.match(content, /wa-dispatcher-footer/, 'Contains interactive quick message dispatcher');
    assert.match(content, /handleSendMessage/, 'Contains send/reply handler');

    // 4. "A little something" bonus metrics
    assert.match(content, /wa-metrics-grid/, 'Contains metrics ribbon');
    assert.match(content, /Messages Today/, 'Contains messages metric');
    assert.match(content, /Autonomous AI Replies/, 'Contains autonomous replies metric');
  });

  await t.test('whatsapp-dashboard.css defines non-boxy, premium styling', () => {
    const cssPath = path.join(ROOT, 'src', 'components', 'whatsapp-dashboard.css');
    assert.ok(fs.existsSync(cssPath), 'whatsapp-dashboard.css must exist');
    const css = fs.readFileSync(cssPath, 'utf-8');

    // Non-boxy checks (curved borders, no boxy 0 or small radius)
    assert.match(css, /--wa-radius-card:\s*24px/, 'Defines curved 24px card radius');
    assert.match(css, /--wa-radius-inner:\s*16px/, 'Defines curved 16px inner radius');
    assert.match(css, /--wa-radius-pill:\s*9999px/, 'Defines pill radius');

    // WhatsApp emerald theme integration
    assert.match(css, /--wa-emerald:\s*#25d366/, 'Uses official WhatsApp emerald green');
    assert.match(css, /wa-laser-sweep/, 'Defines laser scan animation');
    assert.match(css, /backdrop-filter:\s*blur/, 'Uses glassmorphism');

    // Glow effects removal verification
    assert.doesNotMatch(css, /--wa-emerald-glow/, 'No emerald glow variables');
    assert.doesNotMatch(css, /text-shadow/, 'No text-shadow glow effects');
    assert.doesNotMatch(css, /box-shadow:\s*0\s+0\s+16px/, 'No colored glowing box shadows');
    assert.doesNotMatch(css, /box-shadow:\s*0\s+0\s+14px/, 'No laser glow shadow');
  });

  await t.test('WhatsAppPage.tsx integrates WhatsAppDashboard and WhatsAppChat', () => {
    const pagePath = path.join(ROOT, 'src', 'components', 'WhatsAppPage.tsx');
    assert.ok(fs.existsSync(pagePath), 'WhatsAppPage.tsx must exist');
    const pageContent = fs.readFileSync(pagePath, 'utf-8');

    assert.match(pageContent, /import WhatsAppDashboard from "\.\/WhatsAppDashboard"/, 'Imports WhatsAppDashboard');
    assert.match(pageContent, /import WhatsAppChat from "\.\/WhatsAppChat"/, 'Imports WhatsAppChat');
    assert.match(pageContent, /<WhatsAppDashboard/, 'Renders WhatsAppDashboard');
    assert.match(pageContent, /<WhatsAppChat/, 'Renders WhatsAppChat');
  });

  await t.test('WhatsAppChat.tsx implements 2-column WhatsApp Web layout', () => {
    const chatPath = path.join(ROOT, 'src', 'components', 'WhatsAppChat.tsx');
    assert.ok(fs.existsSync(chatPath), 'WhatsAppChat.tsx must exist');
    const content = fs.readFileSync(chatPath, 'utf-8');

    assert.match(content, /wa-chat-sidebar/, 'Contains left chat list sidebar');
    assert.match(content, /wa-chat-main/, 'Contains right active conversation view');
    assert.match(content, /wa-bubble/, 'Contains WhatsApp message bubbles');
    assert.match(content, /wa-chat-composer/, 'Contains message input composer');
    assert.match(content, /handleSendMessage/, 'Contains message send handler');
  });

  await t.test('whatsapp-chat.css provides authentic matte WhatsApp styling with no glow', () => {
    const chatCssPath = path.join(ROOT, 'src', 'components', 'whatsapp-chat.css');
    assert.ok(fs.existsSync(chatCssPath), 'whatsapp-chat.css must exist');
    const css = fs.readFileSync(chatCssPath, 'utf-8');

    assert.match(css, /\.wa-chat-layout/, 'Defines 2-column chat layout');
    assert.match(css, /\.wa-bubble\.outgoing/, 'Defines outgoing bubble');
    assert.match(css, /\.wa-bubble\.incoming/, 'Defines incoming bubble');
    assert.doesNotMatch(css, /text-shadow/, 'No text glow shadows');
    assert.doesNotMatch(css, /box-shadow:\s*0\s+0\s+16px/, 'No colored glowing box shadows');
  });
});
