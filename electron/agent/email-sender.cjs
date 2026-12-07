/**
 * Gmail / SMTP Email Dispatcher for Orvix Agent
 * (v2 — Premium Editorial & Obsidian Design Engine)
 *
 * Uses nodemailer with Gmail App Passwords or generic SMTP.
 * Built-in luxury non-box layout templates:
 * - 'editorial': Haute-couture warm ivory, fine typography, zero card borders.
 * - 'obsidian': Deep midnight luxury, champagne gold accents, floating elements.
 */

const fs = require('node:fs');
const path = require('node:path');
const nodemailer = require('nodemailer');

function getEmailCredentials() {
  let user = process.env.GMAIL_USER || process.env.SMTP_USER;
  let pass = process.env.GMAIL_APP_PASS || process.env.GMAIL_PASS || process.env.SMTP_PASS;
  let host = process.env.SMTP_HOST || 'smtp.gmail.com';
  let port = parseInt(process.env.SMTP_PORT || '465', 10);
  let secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : (port === 465);

  if (!user || !pass) {
    try {
      const envPath = path.resolve(__dirname, '../../.env');
      if (fs.existsSync(envPath)) {
        const raw = fs.readFileSync(envPath, 'utf8');
        for (const line of raw.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#')) continue;
          const eq = trimmed.indexOf('=');
          if (eq === -1) continue;
          const k = trimmed.slice(0, eq).trim();
          let v = trimmed.slice(eq + 1).trim();
          if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
            v = v.slice(1, -1);
          }
          if (k === 'GMAIL_USER' || k === 'SMTP_USER') user = user || v;
          if (k === 'GMAIL_APP_PASS' || k === 'GMAIL_PASS' || k === 'SMTP_PASS') pass = pass || v;
          if (k === 'SMTP_HOST') host = v;
          if (k === 'SMTP_PORT') port = parseInt(v, 10);
          if (k === 'SMTP_SECURE') secure = v === 'true';
        }
      }
    } catch {}
  }

  if (pass) {
    pass = pass.replace(/\s+/g, '');
  }

  return { user, pass, host, port, secure };
}

function createTransporter() {
  const { user, pass, host, port, secure } = getEmailCredentials();
  if (!user || !pass) {
    throw new Error(
      'Gmail credentials not found. Please add GMAIL_USER="your_email@gmail.com" and GMAIL_APP_PASS="your-16-char-app-password" to your .env file.'
    );
  }

  const isGmail = host.includes('gmail.com') || (typeof user === 'string' && user.endsWith('@gmail.com'));
  const transportConfig = isGmail
    ? {
        service: 'gmail',
        auth: { user, pass }
      }
    : {
        host,
        port,
        secure,
        auth: { user, pass }
      };

  return { transporter: nodemailer.createTransport(transportConfig), senderAddress: user };
}

/* ------------------------------------------------------------------ */
/*  Premium Non-Box Email Template Engine                              */
/* ------------------------------------------------------------------ */
function wrapEditorialTemplate({
  theme = 'editorial',
  wordmark = 'O R V I X',
  wordmarkSub = 'Intelligence Correspondence',
  tagline = 'CONFIDENTIAL',
  eyebrow = '',
  headline = '',
  bodyHtml = '',
  details = [],
  ctaText = '',
  ctaUrl = '',
  ctaSubtext = '',
  quote = null,
  footerNote = ''
}) {
  const isDark = theme === 'obsidian' || theme === 'dark';
  const bg = isDark ? '#0b0d12' : '#faf9f6';
  const textPrimary = isDark ? '#ffffff' : '#1c1917';
  const textSecondary = isDark ? '#94a3b8' : '#44403c';
  const textMuted = isDark ? '#64748b' : '#9c978f';
  const divider = isDark ? '#1e222d' : '#e7e5e0';
  const accent = isDark ? '#d4af37' : '#c5a059';
  const btnBg = isDark ? '#d4af37' : '#1c1917';
  const btnText = isDark ? '#0b0d12' : '#faf9f6';
  const footerText = isDark ? '#475569' : '#a8a29e';

  let detailRows = '';
  if (Array.isArray(details) && details.length > 0) {
    detailRows = `
    <tr>
      <td style="padding: 24px 0 32px 0; border-top: 1px solid ${divider}; border-bottom: 1px solid ${divider};">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
          ${details.map(d => `
            <tr>
              <td style="padding: 10px 0; font-size: 11px; letter-spacing: 2px; text-transform: uppercase; color: ${textMuted}; width: 140px; vertical-align: top;">${d.label}</td>
              <td style="padding: 10px 0; font-size: 14px; color: ${textPrimary}; font-weight: 500; line-height: 1.5;">${d.value}</td>
            </tr>
          `).join('')}
        </table>
      </td>
    </tr>`;
  }

  let ctaSection = '';
  if (ctaText && ctaUrl) {
    ctaSection = `
    <tr>
      <td style="padding: 36px 0; text-align: left;">
        <a href="${ctaUrl}" style="display: inline-block; background-color: ${btnBg}; color: ${btnText}; font-size: 11px; letter-spacing: 2px; text-transform: uppercase; text-decoration: none; padding: 16px 36px; border-radius: 9999px; font-weight: 600;">
          ${ctaText} &rarr;
        </a>
        ${ctaSubtext ? `<span style="display: inline-block; margin-left: 20px; font-size: 12px; letter-spacing: 1px; color: ${textMuted}; vertical-align: middle;">${ctaSubtext}</span>` : ''}
      </td>
    </tr>`;
  }

  let quoteSection = '';
  if (quote && quote.text) {
    quoteSection = `
    <tr>
      <td style="padding: 28px 0 36px 0; border-top: 1px solid ${divider};">
        <p style="margin: 0; font-family: Georgia, 'Times New Roman', serif; font-style: italic; font-size: 17px; color: ${textSecondary}; line-height: 1.7;">
          &ldquo;${quote.text}&rdquo;
        </p>
        ${quote.author ? `<p style="margin: 12px 0 0 0; font-size: 11px; letter-spacing: 2px; text-transform: uppercase; color: ${textPrimary}; font-weight: 600;">${quote.author}</p>` : ''}
      </td>
    </tr>`;
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin: 0; padding: 0; background-color: ${bg}; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; -webkit-font-smoothing: antialiased;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: ${bg}; margin: 0; padding: 48px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width: 580px; text-align: left;">
          
          <!-- Header -->
          <tr>
            <td style="padding: 0 0 32px 0; border-bottom: 1px solid ${divider};">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td>
                    <span style="font-family: Georgia, 'Times New Roman', serif; font-size: 15px; font-weight: 400; letter-spacing: 4px; color: ${textPrimary}; text-transform: uppercase;">${wordmark}</span>
                    ${wordmarkSub ? `<span style="display: block; font-size: 10px; letter-spacing: 2px; color: ${textMuted}; text-transform: uppercase; margin-top: 4px;">${wordmarkSub}</span>` : ''}
                  </td>
                  ${tagline ? `<td align="right" style="font-size: 10px; letter-spacing: 2px; color: ${accent}; text-transform: uppercase; font-weight: 600;">${tagline}</td>` : ''}
                </tr>
              </table>
            </td>
          </tr>

          <!-- Eyebrow & Headline -->
          ${headline ? `
          <tr>
            <td style="padding: 48px 0 20px 0;">
              ${eyebrow ? `<span style="display: block; font-size: 11px; letter-spacing: 3px; color: ${accent}; text-transform: uppercase; font-weight: 600; margin-bottom: 14px;">${eyebrow}</span>` : ''}
              <h1 style="margin: 0; font-family: Georgia, 'Times New Roman', serif; font-size: 34px; font-weight: 300; line-height: 1.25; color: ${textPrimary}; letter-spacing: -0.5px;">
                ${headline}
              </h1>
            </td>
          </tr>` : ''}

          <!-- Narrative Body -->
          <tr>
            <td style="padding: ${headline ? '12px 0 32px 0' : '40px 0 32px 0'}; font-size: 15px; line-height: 1.85; color: ${textSecondary}; font-weight: 300;">
              ${bodyHtml}
            </td>
          </tr>

          ${detailRows}
          ${ctaSection}
          ${quoteSection}

          <!-- Footer -->
          <tr>
            <td style="padding: 32px 0 0 0; border-top: 1px solid ${divider}; font-size: 11px; letter-spacing: 1px; color: ${footerText}; line-height: 1.8;">
              ${footerNote ? `<p style="margin: 0 0 6px 0; color: ${textMuted};">${footerNote}</p>` : ''}
              <p style="margin: 0;">Dispatched via Orvix Intelligence &bull; Standard Private Communication</p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function formatWorkerEmailHtml(rawBody) {
  if (rawBody.includes('<!DOCTYPE') || rawBody.includes('<html')) {
    return rawBody;
  }
  const clean = String(rawBody).trim();
  const paragraphs = clean.split(/\n\s*\n/).map(block => {
    const lines = block.split(/\n/).map(l => l.trim()).join('<br>');
    return `<div style="margin: 0 0 16px 0;">${lines}</div>`;
  }).join('\n');

  return `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 14px; line-height: 1.6; color: #1f2937;">
${paragraphs}
</div>`;
}

async function sendEmail({
  to,
  subject,
  body,
  is_html = false,
  template = 'worker',
  headline = '',
  eyebrow = '',
  wordmark = 'O R V I X',
  details = [],
  ctaText = '',
  ctaUrl = '',
  quote = null,
  cc,
  bcc,
  attachments,
  inReplyTo,
  references
}) {
  if (!to || !String(to).trim()) throw new Error('Recipient address "to" is required.');
  if (!subject || !String(subject).trim()) throw new Error('Email "subject" is required.');
  if (!body || !String(body).trim()) throw new Error('Email "body" is required.');

  const { transporter, senderAddress } = createTransporter();
  const toList = Array.isArray(to) ? to.join(', ') : String(to).trim();

  let finalHtml = null;
  const rawBody = String(body);
  let plainText = rawBody.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();

  if (template === 'editorial' || template === 'obsidian') {
    // Only wrap in luxury design template if explicitly requested
    if (rawBody.includes('<!DOCTYPE') || rawBody.includes('<html')) {
      finalHtml = rawBody;
    } else {
      finalHtml = wrapEditorialTemplate({
        theme: template === 'obsidian' ? 'obsidian' : 'editorial',
        headline: headline || subject,
        eyebrow,
        wordmark,
        bodyHtml: rawBody.includes('<p>') ? rawBody : rawBody.split('\n\n').map(p => `<p style="margin: 0 0 18px 0;">${p.replace(/\n/g, '<br>')}</p>`).join(''),
        details,
        ctaText,
        ctaUrl,
        quote,
        footerNote: ''
      });
    }
  } else if (template === 'raw') {
    // Pure plain text email
    finalHtml = null;
    plainText = rawBody;
  } else {
    // Standard professional worker email (default: clean, natural, unbordered)
    if (is_html) {
      finalHtml = rawBody;
    } else {
      finalHtml = formatWorkerEmailHtml(rawBody);
    }
  }

  const mailOptions = {
    from: senderAddress,
    to: toList,
    subject: String(subject).trim(),
    html: finalHtml || undefined,
    text: plainText,
    cc: cc ? String(cc).trim() : undefined,
    bcc: bcc ? String(bcc).trim() : undefined
  };

  if (inReplyTo) {
    mailOptions.inReplyTo = String(inReplyTo).trim();
  }
  if (references) {
    mailOptions.references = Array.isArray(references) ? references.join(' ') : String(references).trim();
  }

  if (Array.isArray(attachments) && attachments.length > 0) {
    mailOptions.attachments = attachments.map(att => {
      if (typeof att === 'string') {
        return {
          filename: path.basename(att),
          path: att
        };
      }
      return {
        filename: att.filename || (att.path ? path.basename(att.path) : undefined),
        path: att.path,
        content: att.content
      };
    });
  }

  const info = await transporter.sendMail(mailOptions);

  return {
    success: true,
    messageId: info.messageId,
    from: senderAddress,
    to: toList,
    subject: String(subject).trim(),
    accepted: info.accepted,
    timestamp: new Date().toISOString()
  };
}

async function verifyEmailConfig() {
  try {
    const { user, pass } = getEmailCredentials();
    if (!user || !pass) {
      return { configured: false, valid: false, error: 'GMAIL_USER or GMAIL_APP_PASS missing in .env' };
    }
    const { transporter, senderAddress } = createTransporter();
    await transporter.verify();
    return { configured: true, valid: true, user: senderAddress };
  } catch (err) {
    return { configured: false, valid: false, error: err.message };
  }
}

module.exports = {
  sendEmail,
  verifyEmailConfig,
  getEmailCredentials,
  wrapEditorialTemplate
};
