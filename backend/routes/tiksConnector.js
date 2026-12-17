const express = require('express');
const path = require('path');
const relay = require('../services/tiksConnectorService');
const router = express.Router();

// These are the only two public files. No configuration, connector key or
// arbitrary file path may be served from this directory. 1.5.106: the old buddy
// names stay, agents before 1.6.0 update themselves through them.
const publicScripts = new Map([
  ['tiks-pct-exec.py', 'tiks-pct-exec.py'],
  ['tiks-node-connector.py', 'tiks-node-connector.py'],
  ['buddy-pct-exec.py', 'tiks-pct-exec.py'],
  ['buddy-node-connector.py', 'tiks-node-connector.py']
]);
router.get('/download/:file', (req, res) => {
  const file = publicScripts.get(req.params.file);
  if (!file) return res.status(404).end();
  res.set('Cache-Control', 'no-store');
  res.type('text/x-python');
  res.sendFile(path.join(__dirname, '..', 'scripts', file));
});

async function authorize(req, res, next) {
  try {
    const token = String(req.headers.authorization || '').match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
    if (!token || !(await relay.authenticate(req.body?.clusterId, req.body?.node, token))) {
      return res.status(401).json({ error: 'Connector authentication failed' });
    }
    next();
  } catch (_) { res.status(401).json({ error: 'Connector authentication failed' }); }
}

router.post('/poll', authorize, async (req, res) => {
  try {
    const job = await relay.poll(req.body.clusterId, req.body.node, res, { connectorVersion: req.body.connectorVersion, helperVersion: req.body.helperVersion, allowManaged: req.body.allowManaged === true, allowLxcPatch: req.body.allowLxcPatch !== false });
    if (res.headersSent) return;
    // 1.5.114: the fallback address of the portal travels with every answer (agent 1.7.1);
    // 1.5.115: the portal address for the Tiks too (agent 1.8.0)
    res.json({ job, fallbackUrl: await relay.fallbackUrl(), portalUrl: await relay.portalUrl() });
  }
  catch (_) { res.status(400).json({ error: 'Connector poll failed' }); }
});

router.post('/heartbeat', authorize, async (req, res) => {
  try { res.json({ ok: await relay.heartbeat(req.body.clusterId, req.body.node, { connectorVersion: req.body.connectorVersion, helperVersion: req.body.helperVersion, allowManaged: req.body.allowManaged === true, allowLxcPatch: req.body.allowLxcPatch !== false }), fallbackUrl: await relay.fallbackUrl(), portalUrl: await relay.portalUrl() }); }
  catch (_) { res.status(400).json({ error: 'Connector heartbeat failed' }); }
});

router.post('/progress', authorize, async (req, res) => {
  try { res.json({ accepted: await relay.progress(req.body.clusterId, req.body.node, req.body) }); }
  catch (_) { res.status(400).json({ error: 'Invalid connector progress' }); }
});

router.post('/update-result', authorize, async (req, res) => {
  try { res.json({ accepted: await relay.completeUpdate(req.body.clusterId, req.body.node, req.body) }); }
  catch (_) { res.status(400).json({ error: 'Invalid connector update result' }); }
});

router.post('/result', authorize, (req, res) => {
  try { res.json({ accepted: relay.complete(req.body.clusterId, req.body.node, req.body) }); }
  catch (_) { res.status(400).json({ error: 'Invalid connector result' }); }
});

module.exports = router;
