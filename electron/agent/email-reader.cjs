/**
 * Gmail / IMAP Email Reader for Orvix Agent
 * Reads inbox messages, unread mail, and parses full email content.
 * Strictly for desktop Agent only (isolated from voice).
 */

const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');
const { getEmailCredentials } = require('./email-sender.cjs');

function createImapClient() {
  const creds = getEmailCredentials();
  if (!creds.user || !creds.pass) {
    throw new Error('Gmail credentials not found. Please verify GMAIL_USER and GMAIL_APP_PASS in .env.');
  }

  const isGmail = creds.host.includes('gmail.com') || creds.user.endsWith('@gmail.com');
  const imapHost = isGmail ? 'imap.gmail.com' : (process.env.IMAP_HOST || 'imap.gmail.com');
  const imapPort = parseInt(process.env.IMAP_PORT || '993', 10);

  return new ImapFlow({
    host: imapHost,
    port: imapPort,
    secure: true,
    auth: {
      user: creds.user,
      pass: creds.pass
    },
    logger: false
  });
}

/**
 * Checks recent inbox messages
 * @param {Object} options
 * @param {number} [options.limit=5]
 * @param {boolean} [options.unread_only=false]
 * @param {string} [options.query='']
 */
async function checkInbox({ limit = 5, unread_only = false, query = '' } = {}) {
  const client = createImapClient();
  await client.connect();

  const lock = await client.getMailboxLock('INBOX');
  try {
    const status = await client.status('INBOX', { messages: true, unseen: true });
    const totalMessages = status.messages || 0;
    const totalUnread = status.unseen || 0;

    if (totalMessages === 0) {
      return {
        success: true,
        total: 0,
        unread: 0,
        messages: []
      };
    }

    const maxResults = Math.min(Math.max(parseInt(limit, 10) || 5, 1), 20);
    const messages = [];

    if (unread_only) {
      // Search for UNSEEN messages
      const uids = await client.search({ unseen: true });
      const targetUids = uids.slice(-maxResults).reverse();
      for (const uid of targetUids) {
        const msg = await client.fetchOne(String(uid), { envelope: true, flags: true }, { uid: true });
        if (msg) {
          const fromAddr = msg.envelope.from?.map(f => `${f.name ? f.name + ' ' : ''}<${f.address}>`).join(', ') || '';
          messages.push({
            uid: msg.uid,
            seq: msg.seq,
            messageId: msg.envelope.messageId || null,
            subject: msg.envelope.subject || '(No subject)',
            from: fromAddr,
            date: msg.envelope.date ? msg.envelope.date.toISOString() : null,
            unread: true
          });
        }
      }
    } else {
      // Fetch latest messages from sequence end
      const fromSeq = Math.max(1, totalMessages - maxResults + 1);
      for await (const msg of client.fetch(`${fromSeq}:*`, { envelope: true, flags: true })) {
        const fromAddr = msg.envelope.from?.map(f => `${f.name ? f.name + ' ' : ''}<${f.address}>`).join(', ') || '';
        const isUnread = !msg.flags?.has('\\Seen');
        messages.push({
          uid: msg.uid,
          seq: msg.seq,
          messageId: msg.envelope.messageId || null,
          subject: msg.envelope.subject || '(No subject)',
          from: fromAddr,
          date: msg.envelope.date ? msg.envelope.date.toISOString() : null,
          unread: isUnread
        });
      }
      messages.reverse();
    }

    let filtered = messages;
    if (query && String(query).trim()) {
      const q = String(query).toLowerCase();
      filtered = messages.filter(m =>
        (m.subject && m.subject.toLowerCase().includes(q)) ||
        (m.from && m.from.toLowerCase().includes(q))
      );
    }

    return {
      success: true,
      total: totalMessages,
      unread: totalUnread,
      count: filtered.length,
      messages: filtered
    };
  } finally {
    lock.release();
    await client.logout().catch(() => {});
  }
}

/**
 * Reads full email message by UID
 * @param {Object} options
 * @param {string|number} options.uid
 */
async function readEmail({ uid } = {}) {
  if (!uid) throw new Error('Message "uid" is required to read email.');
  const client = createImapClient();
  await client.connect();

  const lock = await client.getMailboxLock('INBOX');
  try {
    const msg = await client.fetchOne(String(uid), { source: true, envelope: true, flags: true }, { uid: true });
    if (!msg || !msg.source) {
      throw new Error(`Email with UID ${uid} was not found in INBOX.`);
    }

    const parsed = await simpleParser(msg.source);
    const fromAddr = parsed.from ? parsed.from.text : '';
    const toAddr = parsed.to ? parsed.to.text : '';
    const isUnread = !msg.flags?.has('\\Seen');

    const cleanText = (parsed.text || '').trim();

    return {
      success: true,
      uid: msg.uid,
      messageId: parsed.messageId || (msg.envelope && msg.envelope.messageId) || null,
      inReplyTo: parsed.inReplyTo || null,
      references: parsed.references ? (Array.isArray(parsed.references) ? parsed.references.join(' ') : String(parsed.references)) : null,
      subject: parsed.subject || '(No subject)',
      from: fromAddr,
      to: toAddr,
      date: parsed.date ? parsed.date.toISOString() : null,
      unread: isUnread,
      text: cleanText,
      hasHtml: !!parsed.html,
      attachments: (parsed.attachments || []).map(att => ({
        filename: att.filename,
        contentType: att.contentType,
        size: att.size
      }))
    };
  } finally {
    lock.release();
    await client.logout().catch(() => {});
  }
}

module.exports = {
  checkInbox,
  readEmail
};
