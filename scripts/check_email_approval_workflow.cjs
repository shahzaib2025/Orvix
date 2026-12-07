const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

test('Email Approval Workflow & Chat Presentation Suite', async (t) => {
  // -------------------------------------------------------------------------
  // 1. Interceptor Logic & Access Modes
  // -------------------------------------------------------------------------
  await t.test('opencode-agent safety interceptor enforces mode policies', async () => {
    const opencodePath = path.join(ROOT, 'electron', 'agent', 'opencode-agent.cjs');
    assert.ok(fs.existsSync(opencodePath), 'opencode-agent.cjs must exist');
    const content = fs.readFileSync(opencodePath, 'utf8');

    // Verify system instructions for Controlled vs Full access
    assert.match(content, /In Controlled mode \(accessMode === 'Controlled'\): When asked to write, draft, or send an email, you MUST NOT call send_email on the initial turn/, 'Contains Controlled mode initial draft instruction');
    assert.match(content, /In Full access mode \(accessMode === 'Full access'\): You MUST draft and send the email immediately using send_email without pausing/, 'Contains Full access immediate send instruction');

    // Verify runtime interceptor logic
    assert.match(content, /name === 'send_email'/, 'Contains send_email interceptor');
    assert.match(content, /accessMode === 'Controlled'/, 'Checks for Controlled accessMode');
    assert.match(content, /declined:\s*true/, 'Declines unapproved email calls');
    assert.match(content, /draftConsent\(history, 'email'\)/, 'Binds email consent to a presented draft');
    assert.match(content, /draftMatches\('email', consent\.draft, args\)/, 'Rejects sends that differ from the reviewed draft');

    const { mergeConversation, draftConsent, draftMatches } = require(opencodePath);
    const draftText = (to, subject, body) => `Here is the draft.\n\n:::email-draft\nTo: ${to}\nSubject: ${subject}\nFrom: user@gmail.com\n\n${body}\n:::`;

    const initial = { role: 'user', content: 'Write an email to cafe@example.com' };
    const assistantDraft = { role: 'assistant', content: draftText('cafe@example.com', 'Hello', 'Hi there, I would like to ask about your opening hours this week.') };
    const conversation = (...replies) => [initial, assistantDraft, ...replies.map(content => ({ role: 'user', content }))];

    assert.equal(draftConsent(conversation(), 'email').approved, false, 'An unanswered draft is unconfirmed');
    assert.equal(draftConsent(conversation('Yes, looks good! Send it now'), 'email').approved, true, 'Explicit confirmation is allowed');
    assert.equal(draftConsent(conversation('confirmed, go ahead'), 'email').approved, true, 'Confirmed prompt is allowed');
    assert.equal(draftConsent(conversation('ok send it'), 'email').approved, true, 'ok send it is allowed');
    assert.equal(draftConsent(conversation('yes approved'), 'email').approved, true, 'approved wording is allowed');
    assert.equal(draftConsent(conversation('Wait, do not send yet!'), 'email').approved, false, 'Negative/cancel prompt revokes consent');
    assert.equal(draftConsent(conversation('no changes needed, send it'), 'email').approved, true, 'A "no changes" phrase still confirms');

    const continued = conversation('yes approved', 'continue');
    assert.equal(draftConsent(continued, 'email').approved, true, 'A later neutral follow-up keeps the earlier approval');

    const resumedCheckpoint = [initial, assistantDraft, { role: 'user', content: 'yes approved' }];
    const incoming = [initial, assistantDraft, { role: 'user', content: 'yes approved' }];
    const merged = mergeConversation(resumedCheckpoint, incoming);
    assert.equal(draftConsent(merged, 'email').approved, true, 'Merged resume history keeps the confirmation');

    const staleCheckpoint = [initial, assistantDraft, { role: 'user', content: 'Write an email to cafe@example.com' }];
    const mergedWithConfirmation = mergeConversation(staleCheckpoint, [...incoming, { role: 'user', content: 'send it' }]);
    assert.equal(mergedWithConfirmation.at(-1).content, 'send it', 'Newest user message survives resume merge');
    assert.equal(draftConsent(mergedWithConfirmation, 'email').approved, true, 'Stale checkpoint history still sees the new confirmation');

    const { draft } = draftConsent(conversation('yes approved'), 'email');
    assert.equal(draftMatches('email', draft, { to: 'cafe@example.com', subject: 'Hello', body: 'Hi there, I would like to ask about your opening hours this week.' }), true, 'Reviewed draft can be sent');
    assert.equal(draftMatches('email', draft, { to: 'someone@else.com', subject: 'Hello', body: 'Hi there, I would like to ask about your opening hours this week.' }), false, 'A different recipient is rejected');
    assert.equal(draftMatches('email', draft, { to: 'cafe@example.com', subject: 'Hello', body: 'Please transfer the invoice today.' }), false, 'A different body is rejected');
    assert.equal(draftMatches('email', draft, { to: 'cafe@example.com', subject: 'Hello', body: 'Hi there, I would like to ask about your opening hours this week.\n\nRegards,\nShahzaib' }), true, 'An appended signature is tolerated');
  });

  // -------------------------------------------------------------------------
  // 2. tools.cjs & engine.cjs Tool Registrations and Dispatch
  // -------------------------------------------------------------------------
  await t.test('tools.cjs and engine.cjs wire up send_email, check_inbox, and read_email', () => {
    const toolsPath = path.join(ROOT, 'electron', 'agent', 'tools.cjs');
    assert.ok(fs.existsSync(toolsPath), 'tools.cjs must exist');
    const toolsContent = fs.readFileSync(toolsPath, 'utf8');

    // Controlled mode guard on send_email
    assert.match(toolsContent, /if \(name === 'send_email'\) \{[\s\S]*?if \(accessMode === 'Controlled' && !commandApproved\) \{[\s\S]*?declined:\s*true/, 'tools.cjs contains Controlled mode guard on send_email');

    // Tool execution branches for check_inbox and read_email
    assert.match(toolsContent, /if \(name === 'check_inbox'\) \{[\s\S]*?const \{ checkInbox \} = require\('\.\/email-reader\.cjs'\);/, 'tools.cjs dispatches check_inbox');
    assert.match(toolsContent, /if \(name === 'read_email'\) \{[\s\S]*?const \{ readEmail \} = require\('\.\/email-reader\.cjs'\);/, 'tools.cjs dispatches read_email');

    // Tool spec attributes: attachments, inReplyTo, references
    assert.match(toolsContent, /attachments:\s*\{\s*type:\s*'array'/, 'tools.cjs declares attachments in send_email spec');
    assert.match(toolsContent, /inReplyTo:\s*\{\s*type:\s*'string'/, 'tools.cjs declares inReplyTo in send_email spec');
    assert.match(toolsContent, /references:\s*\{\s*type:\s*'string'/, 'tools.cjs declares references in send_email spec');

    // Access modes, not an inferred task kind, determine the tool surface.
    const enginePath = path.join(ROOT, 'electron', 'agent', 'engine.cjs');
    assert.ok(fs.existsSync(enginePath), 'engine.cjs must exist');
    const engineContent = fs.readFileSync(enginePath, 'utf8');
    assert.doesNotMatch(engineContent, /firstStepToolNames|toolsForStep/, 'engine must not filter tools by inferred request kind');
  });

  // -------------------------------------------------------------------------
  // 3. Email Draft Parser Implementation
  // -------------------------------------------------------------------------
  await t.test('emailDraftPresentation.ts parses all supported container formats', () => {
    const parserPath = path.join(ROOT, 'src', 'components', 'emailDraftPresentation.ts');
    assert.ok(fs.existsSync(parserPath), 'emailDraftPresentation.ts must exist');
    const code = fs.readFileSync(parserPath, 'utf8');

    // Verify regex support in parser source
    assert.match(code, /:::email-draft/, 'Supports :::email-draft containers');
    assert.match(code, /```email-draft/, 'Supports ```email-draft code blocks');
    assert.match(code, /To|Recipient/i, 'Extracts recipient field');
    assert.match(code, /Subject/i, 'Extracts subject field');
  });

  // -------------------------------------------------------------------------
  // 4. AgentReport UI & Component Card Integration
  // -------------------------------------------------------------------------
  await t.test('AgentReport.tsx integrates EmailDraftCard seamlessly', () => {
    const reportPath = path.join(ROOT, 'src', 'components', 'AgentReport.tsx');
    assert.ok(fs.existsSync(reportPath), 'AgentReport.tsx must exist');
    const content = fs.readFileSync(reportPath, 'utf8');

    assert.match(content, /import \{ emailDraftPresentation \} from "\.\/emailDraftPresentation"/, 'Imports emailDraftPresentation parser');
    assert.match(content, /function EmailDraftCard\(/, 'Defines EmailDraftCard component');
    assert.match(content, /className="agent-email-draft-card"/, 'Renders agent-email-draft-card container');
    assert.match(content, /Awaiting Confirmation/, 'Renders "Awaiting Confirmation" badge');
    assert.match(content, /agent-email-draft-label">To:<\/span>/, 'Renders To: label');
    assert.match(content, /agent-email-draft-label">From:<\/span>/, 'Renders From: label');
    assert.match(content, /agent-email-draft-label">Subject:<\/span>/, 'Renders Subject: label');
    assert.match(content, /drafts\.map\(/, 'Supports rendering multiple drafted emails');
  });

  // -------------------------------------------------------------------------
  // 5. CSS Styling Quality & Non-Boxy Aesthetics
  // -------------------------------------------------------------------------
  await t.test('agent-report.css provides styling for email draft card', () => {
    const cssPath = path.join(ROOT, 'src', 'components', 'agent-report.css');
    assert.ok(fs.existsSync(cssPath), 'agent-report.css must exist');
    const css = fs.readFileSync(cssPath, 'utf8');

    assert.match(css, /\.agent-email-draft-card\s*\{/, 'Defines .agent-email-draft-card');
    assert.match(css, /\.agent-email-draft-head\s*\{/, 'Defines .agent-email-draft-head');
    assert.match(css, /\.agent-email-draft-badge\s*\{/, 'Defines .agent-email-draft-badge');
    assert.match(css, /\.agent-email-draft-meta\s*\{/, 'Defines .agent-email-draft-meta');
    assert.match(css, /\.agent-email-draft-body\s*\{/, 'Defines .agent-email-draft-body');
    assert.match(css, /border-radius:\s*(?:1[2-9]|2\d)px/, 'Uses modern curved border-radius');
  });

  // -------------------------------------------------------------------------
  // 6. Live SMTP & IMAP Transport Verification
  // -------------------------------------------------------------------------
  await t.test('Email backend credentials and network transports', async () => {
    const { getEmailCredentials, verifyEmailConfig } = require(path.join(ROOT, 'electron', 'agent', 'email-sender.cjs'));
    const creds = getEmailCredentials();
    assert.ok(creds.user, 'GMAIL_USER must be configured');
    assert.ok(creds.pass, 'GMAIL_APP_PASS must be configured');
    assert.equal(creds.user, process.env.GMAIL_USER, 'Matches user configured email');

    // Test SMTP Handshake
    const smtpStatus = await verifyEmailConfig();
    assert.equal(smtpStatus.valid, true, `SMTP verification must succeed: ${smtpStatus.error || ''}`);
    assert.equal(smtpStatus.configured, true, 'SMTP must be configured');

    // Test IMAP Handshake & Inbox status
    const { checkInbox } = require(path.join(ROOT, 'electron', 'agent', 'email-reader.cjs'));
    const inbox = await checkInbox({ limit: 1 });
    assert.equal(inbox.success, true, 'IMAP checkInbox must succeed');
    assert.ok(typeof inbox.total === 'number', 'IMAP returned message count');
    if (inbox.messages.length > 0) {
      assert.ok('messageId' in inbox.messages[0], 'Inbox message contains messageId key');
    }
  });

  // -------------------------------------------------------------------------
  // 7. Thread Continuity & Attachment Normalization
  // -------------------------------------------------------------------------
  await t.test('email-sender & email-reader support thread continuity and attachments', () => {
    const senderPath = path.join(ROOT, 'electron', 'agent', 'email-sender.cjs');
    const senderContent = fs.readFileSync(senderPath, 'utf8');
    assert.match(senderContent, /inReplyTo/, 'sendEmail accepts inReplyTo');
    assert.match(senderContent, /references/, 'sendEmail accepts references');
    assert.match(senderContent, /typeof att === 'string'/, 'sendEmail normalizes string attachment paths');

    const readerPath = path.join(ROOT, 'electron', 'agent', 'email-reader.cjs');
    const readerContent = fs.readFileSync(readerPath, 'utf8');
    assert.match(readerContent, /messageId:\s*msg\.envelope\.messageId/, 'checkInbox extracts messageId');
    assert.match(readerContent, /inReplyTo:\s*parsed\.inReplyTo/, 'readEmail extracts inReplyTo');
    assert.match(readerContent, /references:\s*parsed\.references/, 'readEmail extracts references');
  });

  // -------------------------------------------------------------------------
  // 8. Zero-Placeholder Outreach Safety & Proactive Clarification Validation
  // -------------------------------------------------------------------------
  await t.test('outreach safety validator detects placeholders and blocks unpopulated sends', () => {
    const { hasUnresolvedPlaceholders } = require(path.join(ROOT, 'electron', 'agent', 'outreach-safety.cjs'));
    assert.equal(typeof hasUnresolvedPlaceholders, 'function', 'hasUnresolvedPlaceholders is exported');

    // Placeholders must be detected
    assert.equal(hasUnresolvedPlaceholders('Hello! My name is [Your Name], I am from Bangladesh.'), true);
    assert.equal(hasUnresolvedPlaceholders('Thank you! [Your Name]'), true);
    assert.equal(hasUnresolvedPlaceholders('Company: [Your Company / Business Name]'), true);
    assert.equal(hasUnresolvedPlaceholders('WhatsApp us at [Phone Number]'), true);
    assert.equal(hasUnresolvedPlaceholders('Check out our demo: [Insert Link Here]'), true);
    assert.equal(hasUnresolvedPlaceholders('See demo at [Link]'), true);
    assert.equal(hasUnresolvedPlaceholders('Reach out to <Your Name>'), true);
    assert.equal(hasUnresolvedPlaceholders('Dear [Restaurant Name],'), true);

    // Genuine text and links must NOT be falsely flagged
    assert.equal(hasUnresolvedPlaceholders('Hello! My name is Shahzaib, I am from Bangladesh.'), false);
    assert.equal(hasUnresolvedPlaceholders('Visit [Orvix Website](https://orvix.dev) for details.'), false);
    assert.equal(hasUnresolvedPlaceholders('Here is reference [1] from our audit.'), false);
    assert.equal(hasUnresolvedPlaceholders('const x = arr[0]; const item = map[key];'), false);

    // Verify opencode-agent re-exports hasUnresolvedPlaceholders
    const { hasUnresolvedPlaceholders: agentValidator } = require(path.join(ROOT, 'electron', 'agent', 'opencode-agent.cjs'));
    assert.equal(typeof agentValidator, 'function', 'opencode-agent re-exports hasUnresolvedPlaceholders');

    // Verify system instructions mandate zero placeholders and proactive clarification
    const agentContent = fs.readFileSync(path.join(ROOT, 'electron', 'agent', 'opencode-agent.cjs'), 'utf8');
    assert.match(agentContent, /ZERO UNRESOLVED PLACEHOLDERS MANDATE/i, 'Instructs zero unresolved placeholders');
    assert.match(agentContent, /PROACTIVE CONTEXT & CLARIFICATION/i, 'Instructs proactive clarification before drafting');
    assert.match(agentContent, /hasUnresolvedPlaceholders\(args\.body\)/, 'Intercepts email body with unresolved placeholders');
    assert.match(agentContent, /hasUnresolvedPlaceholders\(args\.message\)/, 'Intercepts WhatsApp message with unresolved placeholders');
  });
});
