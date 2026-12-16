/**
 * 1.5.4: file manager routes for servers (containers and VMs).
 *
 * The same endpoints as the file manager of App Store installations (routes/appStore.js),
 * mounted twice: below /api/user/resources/:id/files for users and below
 * /api/admin/resources/:id/files for administrators (admin-assigned resources only).
 * The reference { server, admin } tells appFileService which server is meant; the access
 * check lives in services/files/serverTargets.js.
 */
const express = require('express');
const appFiles = require('../services/appFileService');
const { logAudit } = require('../services/auditService');

function apiBaseFor(req) {
  const header = String(req.get('x-portal-api-base') || '').trim();
  if (/^https?:\/\/[^\s"'<>]+$/i.test(header) && header.length < 300) return header.replace(/\/+$/, '');
  const proto = String(req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  return `${proto}://${host}/api`;
}

function serverFileRouter({ admin = false } = {}) {
  const router = express.Router({ mergeParams: true });
  const ref = (req) => ({ server: Number(req.params.id), admin });
  const args = (req) => ({ userId: req.user.id, apiBase: apiBaseFor(req) });
  const target = (req) => `resource:${req.params.id}`;
  const audit = (req, action, details) => logAudit(req, `resource.files.${action}${admin ? '.admin' : ''}`, target(req), String(details || '').slice(0, 900));
  const wrap = (handler) => async (req, res, next) => {
    try { await handler(req, res); } catch (err) {
      if (res.headersSent) { res.destroy(); return; }
      if (err && err.received !== undefined) { res.status(err.status || 409).json({ error: 'AppError', message: err.message, received: err.received }); return; }
      next(err);
    }
  };

  router.get('/', wrap(async (req, res) => {
    res.json(await appFiles.listFolder(ref(req), { ...args(req), path: req.query.path, fresh: req.query.fresh === '1' }));
  }));
  router.get('/content', wrap(async (req, res) => {
    res.json(await appFiles.readTextFile(ref(req), { ...args(req), path: req.query.path, tail: req.query.tail }));
  }));
  router.put('/content', wrap(async (req, res) => {
    const result = await appFiles.writeTextFile(ref(req), { ...args(req), path: req.body?.path, content: req.body?.content, version: req.body?.version });
    await audit(req, 'edit', result.path);
    res.json({ message: 'File saved', ...result });
  }));
  router.post('/folder', wrap(async (req, res) => {
    const result = await appFiles.createFolder(ref(req), { ...args(req), folder: req.body?.folder, name: req.body?.name });
    await audit(req, 'mkdir', result.path);
    res.json({ message: 'Folder created', ...result });
  }));
  router.post('/rename', wrap(async (req, res) => {
    const result = await appFiles.renameEntry(ref(req), { ...args(req), path: req.body?.path, name: req.body?.name });
    await audit(req, 'rename', `${req.body?.path} -> ${result.path}`);
    res.json({ message: 'Renamed', ...result });
  }));
  router.delete('/', wrap(async (req, res) => {
    const result = await appFiles.deleteEntry(ref(req), { ...args(req), path: req.query.path });
    await audit(req, 'delete', result.path);
    res.json({ message: 'Deleted', ...result });
  }));
  router.get('/search', wrap(async (req, res) => {
    res.json(await appFiles.searchFolder(ref(req), { ...args(req), path: req.query.path, query: req.query.q }));
  }));
  router.post('/batch', wrap(async (req, res) => {
    const result = await appFiles.batchEntries(ref(req), { ...args(req), action: req.body?.action, paths: req.body?.paths, target: req.body?.target, overwrite: req.body?.overwrite === true });
    if (result.done.length) {
      const shown = result.done.slice(0, 20).join(', ') + (result.done.length > 20 ? ` (+${result.done.length - 20})` : '');
      await audit(req, result.action, `${result.done.length} entries${result.action === 'delete' ? '' : ` -> /${result.target}`}: ${shown}`);
    }
    res.json(result);
  }));
  router.post('/uploads', wrap(async (req, res) => {
    res.json({ upload: await appFiles.startUpload(ref(req), { ...args(req), folder: req.body?.folder, name: req.body?.name, size: req.body?.size }) });
  }));
  router.put('/uploads/:uploadId', wrap(async (req, res) => {
    res.json({ upload: await appFiles.appendUpload(req.params.uploadId, { userId: req.user.id, offset: req.query.offset, req }) });
  }));
  router.post('/uploads/:uploadId/finish', wrap(async (req, res) => {
    const upload = await appFiles.finishUpload(req.params.uploadId, {
      ...args(req),
      onDone: (result) => audit(req, 'upload', `${result.path} (${result.size} bytes, sha256 ${result.sha256})`)
    });
    res.json({ upload });
  }));
  router.get('/uploads/:uploadId', wrap(async (req, res) => {
    res.json({ upload: appFiles.uploadStatus(req.params.uploadId, { userId: req.user.id }) });
  }));
  router.delete('/uploads/:uploadId', wrap(async (req, res) => {
    res.json(appFiles.cancelUpload(req.params.uploadId, { userId: req.user.id }));
  }));
  router.post('/download-ticket', wrap(async (req, res) => {
    res.json(await appFiles.createDownloadTicket(ref(req), { ...args(req), paths: req.body?.paths, format: req.body?.format, inline: req.body?.inline === true }));
  }));
  router.get('/stream/:ticket', wrap(async (req, res) => {
    await appFiles.streamDownload(ref(req), { ...args(req), ticket: req.params.ticket }, res, {
      onStart: (info) => audit(req, 'download', `${info.name}${info.size === null || info.size === undefined ? '' : ` (${info.size} bytes)`}${info.inline ? ' (preview)' : ''}`)
    });
  }));
  return router;
}

module.exports = { serverFileRouter, apiBaseFor };
