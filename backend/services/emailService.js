const nodemailer = require('nodemailer');
const { get } = require('../config/database');

let transporter = null;
let transporterProvider = 'smtp';
let transporterSender = '';
let transporterFromName = '';
let transporterFromEmail = '';

/**
 * Initialize email transporter with settings
 */
async function initializeEmailService() {
  try {
    const emailProvider = await get('SELECT value FROM settings WHERE key = ?', ['email_provider']);
    const smtpHost = await get('SELECT value FROM settings WHERE key = ?', ['smtp_host']);
    const smtpPort = await get('SELECT value FROM settings WHERE key = ?', ['smtp_port']);
    const smtpUser = await get('SELECT value FROM settings WHERE key = ?', ['smtp_user']);
    const smtpPassword = await get('SELECT value FROM settings WHERE key = ?', ['smtp_password']);
    const cloudflareToken = await get('SELECT value FROM settings WHERE key = ?', ['cloudflare_email_token']);
    const smtpFromName = await get('SELECT value FROM settings WHERE key = ?', ['smtp_from_name']);
    const smtpFromEmail = await get('SELECT value FROM settings WHERE key = ?', ['smtp_from_email']);

    const provider = String(emailProvider?.value || 'smtp').trim().toLowerCase() === 'cloudflare' ? 'cloudflare' : 'smtp';
    transporterProvider = provider;
    transporterFromName = String(smtpFromName?.value || '').trim();
    transporterFromEmail = String(smtpFromEmail?.value || '').trim();

    if (provider === 'cloudflare') {
      const token = decryptString(cloudflareToken?.value || '');
      if (!token || !transporterFromEmail) {
        console.warn('Cloudflare Email not configured - email service disabled');
        transporter = null;
        return false;
      }
      transporterSender = 'api_token';
      transporter = nodemailer.createTransport({
        host: 'smtp.mx.cloudflare.net',
        port: 465,
        secure: true,
        auth: { user: 'api_token', pass: token }
      });
    } else {
      if (!smtpHost || !smtpPort) {
        console.warn('SMTP not configured - email service disabled');
        transporter = null;
        return false;
      }
      const decryptedPassword = decryptString(smtpPassword?.value || '');
      transporterSender = String(smtpUser?.value || '').trim();
      transporter = nodemailer.createTransport({
        host: smtpHost.value,
        port: parseInt(smtpPort.value),
        secure: parseInt(smtpPort.value) === 465, // true for 465, false for other ports
        auth: {
          user: smtpUser?.value || '',
          pass: decryptedPassword
        }
      });
    }

    // Verify connection
    try {
      await transporter.verify();
      console.log(`✓ ${transporterProvider === 'cloudflare' ? 'Cloudflare Email' : 'SMTP'} connection verified`);
      return true;
    } catch (err) {
      console.error(`✗ ${transporterProvider === 'cloudflare' ? 'Cloudflare Email' : 'SMTP'} verification failed:`, err.message);
      return false;
    }
  } catch (error) {
    console.error('Error initializing email service:', error.message);
    return false;
  }
}

/**
 * Send email
 */
async function recipientThemed(to, html) {
  const { mailForRecipient, RECIPIENT_MARK } = require('./emailTemplates');
  if (typeof html !== 'string' || !html.startsWith(RECIPIENT_MARK)) return html;
  let theme = null;
  const list = (Array.isArray(to) ? to : String(to || '').split(',')).map((v) => String(v?.address || v || '').trim()).filter(Boolean);
  if (list.length === 1) {
    try {
      const row = await get('SELECT * FROM users WHERE lower(email) = lower(?) LIMIT 1', [list[0]]);
      // 1.5.152: the theme the recipient sees in the portal (own choice or the default of the administrator)
      if (row) {
        const personal = (await require('./portalModeService').getPortalMode()) === 'personal';
        theme = await require('./themeService').effectiveThemeOfUser(row, personal);
      }
    } catch (_) {
      theme = null;
    }
  }
  return mailForRecipient(html, theme);
}

async function sendEmail(to, subject, text, html = null, extra = {}) {
  try {
    if (!transporter) {
      const initialized = await initializeEmailService();
      if (!initialized) {
        console.warn('Email service not configured, skipping email send');
        return { success: false, message: 'Email service not configured' };
      }
    }

    const storedSmtpUser = transporterSender || (await get('SELECT value FROM settings WHERE key = ?', ['smtp_user']))?.value || '';
    const storedFromEmail = transporterFromEmail || (await get('SELECT value FROM settings WHERE key = ?', ['smtp_from_email']))?.value || '';
    const storedFromName = transporterFromName || (await get('SELECT value FROM settings WHERE key = ?', ['smtp_from_name']))?.value || '';
    const senderEmail = String(process.env.SMTP_FROM || storedFromEmail || storedSmtpUser || 'noreply@hosting-portal.local').trim();
    const senderName = String(storedFromName || '').trim();
    const sender = senderName ? { name: senderName, address: senderEmail } : senderEmail;

    // 1.5.141: theme of the recipient's account (edition with a theme per account)
    if (html) html = await recipientThemed(to, html);

    const mailOptions = {
      from: sender,
      envelope: {
        from: senderEmail,
        to
      },
      to,
      subject,
      text,
      ...(html && { html }),
      // 1.5.9: optional attachments (bug report screenshots) and reply address
      ...(Array.isArray(extra.attachments) && extra.attachments.length ? { attachments: extra.attachments } : {}),
      ...(extra.replyTo ? { replyTo: extra.replyTo } : {})
    };

    const info = await transporter.sendMail(mailOptions);
    console.log('Email sent:', info.messageId);
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error('Error sending email:', error.message);
    return { success: false, message: error.message };
  }
}

/**
 * Test SMTP configuration
 */
async function testSmtpConnection(smtpHost, smtpPort, smtpUser, smtpPassword) {
  try {
    const testTransporter = nodemailer.createTransport({
      host: smtpHost,
      port: parseInt(smtpPort),
      secure: parseInt(smtpPort) === 465,
      auth: {
        user: smtpUser,
        pass: smtpPassword
      }
    });

    await testTransporter.verify();
    return { success: true, message: 'Connection successful' };
  } catch (error) {
    return { success: false, message: error.message };
  }
}

/**
 * Encryption utilities - delegate to cryptoService (AES-256-GCM).
 * decrypt() transparently handles legacy base64 values from older versions.
 */
const cryptoService = require('./cryptoService');

function encryptString(str) {
  return cryptoService.encrypt(str);
}

function decryptString(str) {
  return cryptoService.decrypt(str);
}

// Initialize on startup
initializeEmailService().catch(err => {
  console.error('Failed to initialize email service on startup:', err.message);
});

module.exports = {
  sendEmail,
  testSmtpConnection,
  initializeEmailService,
  encryptString,
  decryptString
};
