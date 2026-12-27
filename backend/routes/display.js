const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { adminMiddleware } = require('../middleware/auth');
const { getClusterHealthDisplayConfig, getClusterHealthDisplayData, legacyOpenDisplay } = require('../services/clusterHealthDisplayService');

function sameToken(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length > 0 && left.length === right.length && crypto.timingSafeEqual(left, right);
}

/**
 * 1.5.51: Custom Dashboard data. Public only with the share link (?key=...) while sharing
 * is switched on; otherwise only for a signed in administrator.
 * CUSTOM_DASHBOARD_OPEN=true brings back the old open kiosk URL without a key.
 */
router.get('/cluster-health', async (req, res, next) => {
  try {
    const config = await getClusterHealthDisplayConfig();
    const send = async () => {
      const payload = await getClusterHealthDisplayData(config);
      res.set('Cache-Control', 'no-store');
      res.json(payload);
    };
    const key = String(req.query.key || '');
    // 1.5.158: the link now opens the start page; the old values are only shared again with HOME_BOARD=0
    const replaced = require('../services/homeBoardService').enabled();
    if (key) {
      if (!replaced && config.public && config.enabled !== false && sameToken(key, config.shareToken)) return send();
      return res.status(404).json({ error: 'Not found', message: 'This dashboard link is not shared (any more).' });
    }
    if (!replaced && legacyOpenDisplay() && config.enabled !== false) return send();
    return adminMiddleware(req, res, (err) => (err ? next(err) : send().catch(next)));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
