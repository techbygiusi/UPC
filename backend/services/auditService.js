const { run } = require('../config/database');
const { clientIp } = require('../utils/clientIp');

/**
 * Write an audit log entry. Never throws - auditing must not break requests.
 */
async function logAudit(req, action, target = '', details = '') {
  try {
    const userId = req?.user?.id || null;
    const userEmail = req?.user?.email || '';
    // 1.4.197: the left-most X-Forwarded-For entry is written by the client and could be
    // forged; the audit log uses the same address as the login protection.
    const ip = clientIp(req);
    await run(
      'INSERT INTO audit_log (user_id, user_email, action, target, details, ip) VALUES (?, ?, ?, ?, ?, ?)',
      [userId, userEmail, String(action), String(target || ''), String(details || ''), ip]
    );
  } catch (err) {
    console.error('Audit log failed:', err.message);
  }
}

module.exports = { logAudit };
