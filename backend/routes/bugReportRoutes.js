/**
 * 1.5.9: bug reports. Users: /api/user/bug-reports, administrators: /api/admin/bug-reports.
 */
const express = require('express');
const reports = require('../services/bugReportService');
const { AppError } = require('../middleware/errorHandler');
const { HTTP_STATUS } = require('../config/constants');
const { logAudit } = require('../services/auditService');
const { get } = require('../config/database');
const { getPublicFrontendUrl } = require('../utils/publicUrl');

const asApp = (err) => (err && err.statusCode && !(err instanceof AppError) ? new AppError(err.message, err.statusCode) : err);
const wrap = (handler) => async (req, res, next) => {
  try { await handler(req, res); } catch (err) { next(asApp(err)); }
};

/* ---------------------------------------------------------------- users */
const userRouter = express.Router();

userRouter.get('/config', wrap(async (req, res) => {
  const settings = await reports.getSettings();
  res.json({ enabled: settings.enabled, ...reports.limits });
}));

userRouter.get('/', wrap(async (req, res) => {
  res.json({ reports: await reports.listOwn(req.user.id) });
}));

// One image per request as raw body (the type is checked by its content, not the header).
userRouter.post('/images', express.raw({ type: () => true, limit: reports.limits.MAX_IMAGE_BYTES + 1024 }), wrap(async (req, res) => {
  const name = String(req.get('x-file-name') || '');
  let decoded = name;
  try { decoded = decodeURIComponent(name); } catch (_) { decoded = name; }
  res.json(await reports.storeUpload(req.user.id, req.body, decoded));
}));

userRouter.post('/', wrap(async (req, res) => {
  const user = await get('SELECT id, name, email FROM users WHERE id = ?', [req.user.id]);
  const report = await reports.createReport(user, req.body || {}, { portalUrl: getPublicFrontendUrl(req) });
  await logAudit(req, 'bug_report.create', `bug_report:${report.id}`, `${report.title} (${report.images.length} images)`);
  res.status(201).json({ message: 'Thank you, the report was sent', report: { id: report.id, title: report.title, status: report.status, createdAt: report.createdAt } });
}));

/* -------------------------------------------------------- administrators */
const adminRouter = express.Router();

adminRouter.get('/settings', wrap(async (req, res) => {
  res.json(await reports.getSettings());
}));

adminRouter.put('/settings', wrap(async (req, res) => {
  const settings = await reports.saveSettings(req.body || {});
  await logAudit(req, 'bug_report.settings', 'settings:bug_reports', `enabled=${settings.enabled} admins=${settings.notifyAdmins} reporter=${settings.notifyReporter} recipients=${settings.recipientUserIds.join(',') || '-'}`);
  res.json({ message: 'Settings saved', ...settings });
}));

adminRouter.get('/', wrap(async (req, res) => {
  res.json(await reports.listAll({ status: String(req.query.status || '') }));
}));

adminRouter.get('/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new AppError('Report not found', HTTP_STATUS.NOT_FOUND);
  res.json({ report: await reports.getReport(id) });
}));

// Images are served with a strict policy and never as a page of the portal.
adminRouter.get('/:id/images/:imageId', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const imageId = Number(req.params.imageId);
  if (!Number.isInteger(id) || !Number.isInteger(imageId)) throw new AppError('Image not found', HTTP_STATUS.NOT_FOUND);
  const image = await reports.imageFile(id, imageId);
  res.set({
    'Content-Type': image.mime,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cache-Control': 'private, max-age=3600',
    'Content-Disposition': `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="${encodeURIComponent(image.name).replace(/%20/g, ' ')}"`
  });
  res.sendFile(image.file);
}));

adminRouter.patch('/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const { report, changed } = await reports.setStatus(id, String(req.body?.status || ''), req.user.id, { portalUrl: getPublicFrontendUrl(req) });
  if (changed) await logAudit(req, `bug_report.${({ done: 'done', in_progress: 'in_progress' })[report.status] || 'reopen'}`, `bug_report:${id}`, report.title);
  res.json({ report });
}));

adminRouter.delete('/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const report = await reports.deleteReport(id);
  await logAudit(req, 'bug_report.delete', `bug_report:${id}`, report.title);
  res.json({ message: 'Report deleted' });
}));

module.exports = { userRouter, adminRouter };
