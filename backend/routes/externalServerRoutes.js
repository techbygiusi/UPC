/**
 * 1.5.158: routes for servers outside a cluster (see services/externalServerService.js).
 *  - userRouter  under /api/user/external-servers  (list, details, refresh, own login, console)
 *  - adminRouter under /api/admin/external-servers (all servers, create, edit, delete, shared login)
 */
const express = require('express');
const svc = require('../services/externalServerService');
const { logAudit } = require('../services/auditService');
const { registerIdParams } = require('../middleware/validate');

const wrap = (handler) => async (req, res, next) => {
  try { await handler(req, res); } catch (err) { next(err); }
};

const userRouter = express.Router();
registerIdParams(userRouter, ['id']);

userRouter.get('/', wrap(async (req, res) => {
  res.json({ enabled: svc.enabled(), servers: await svc.listForUser(req.user) });
}));

userRouter.get('/:id', wrap(async (req, res) => {
  res.json({ server: await svc.getForUser(req.user, req.params.id) });
}));

userRouter.post('/:id/refresh', wrap(async (req, res) => {
  res.json(await svc.refreshForUser(req.user, req.params.id));
}));

userRouter.put('/:id/login', wrap(async (req, res) => {
  const server = await svc.saveLoginForUser(req.user, req.params.id, { username: req.body?.username, password: req.body?.password });
  await logAudit(req, 'external-server.login.save', `external:${server.id}`, server.name);
  res.json({ server });
}));

userRouter.delete('/:id/login', wrap(async (req, res) => {
  const server = await svc.deleteLoginForUser(req.user, req.params.id);
  await logAudit(req, 'external-server.login.delete', `external:${server.id}`, server.name);
  res.json({ server });
}));

userRouter.post('/:id/console', wrap(async (req, res) => {
  const { createConsoleSession, sessionOwner } = require('../services/consoleService');
  const { get } = require('../config/database');
  const { row, login } = await svc.consoleTarget(req.user, req.params.id);
  const languageRow = await get('SELECT preferred_language FROM users WHERE id = ?', [req.user.id]).catch(() => null);
  const sshPort = Number(row.ssh_port || 22);
  const sessionToken = createConsoleSession({
    owner: sessionOwner(req), auditTarget: `external:${row.id}`, auditLabel: row.name,
    mode: 'ssh', host: row.host, sshPort, username: login.username, password: login.password,
    language: languageRow?.preferred_language === 'de' ? 'de' : 'en'
  });
  await logAudit(req, 'console.open.ssh', `external:${row.id}`, `${row.name} (${row.host}:${sshPort})`);
  res.json({ mode: 'ssh', sessionToken, wsPath: `/api/console/ws?token=${sessionToken}`, target: `${row.host}:${sshPort}`, canPasteUserPassword: true });
}));

const adminRouter = express.Router();
registerIdParams(adminRouter, ['id']);

adminRouter.get('/', wrap(async (req, res) => {
  res.json({ enabled: svc.enabled(), servers: await svc.listAll(req.user) });
}));

adminRouter.post('/', wrap(async (req, res) => {
  const server = await svc.create(req.user, req.body || {});
  await logAudit(req, 'external-server.create', `external:${server.id}`, `${server.name} (${server.host}:${server.sshPort})`);
  res.status(201).json({ server });
}));

adminRouter.put('/:id', wrap(async (req, res) => {
  const server = await svc.update(req.user, req.params.id, req.body || {});
  await logAudit(req, 'external-server.update', `external:${server.id}`, `${server.name} (${server.host}:${server.sshPort})`);
  res.json({ server });
}));

adminRouter.put('/:id/login', wrap(async (req, res) => {
  const server = await svc.saveLoginForUser(req.user, req.params.id, { username: req.body?.username, password: req.body?.password }, { shared: true });
  await logAudit(req, 'external-server.login.save', `external:${server.id}`, server.name);
  res.json({ server });
}));

adminRouter.delete('/:id', wrap(async (req, res) => {
  const row = await svc.remove(req.params.id);
  await logAudit(req, 'external-server.delete', `external:${row.id}`, `${row.name} (${row.host})`);
  res.json({ success: true });
}));

module.exports = { userRouter, adminRouter };
