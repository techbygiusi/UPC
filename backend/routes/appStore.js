const express = require('express');
const { all } = require('../config/database');
const { adminMiddleware } = require('../middleware/auth');
const { AppError } = require('../middleware/errorHandler');
const { HTTP_STATUS } = require('../config/constants');
const { logAudit } = require('../services/auditService');
const appStore = require('../services/appStoreService');
const appFiles = require('../services/appFileService');
const appPictures = require('../services/appScreenshotService'); // 1.5.158

/* ------------------------------------------------------------------ ADMIN */

const adminRouter = express.Router();
adminRouter.use(adminMiddleware);

adminRouter.get('/settings', async (req, res, next) => {
  try {
    const settings = await appStore.getAppStoreSettings();
    const clusters = await all(`SELECT id, name, COALESCE(allow_provisioning, 0) AS allow_provisioning, COALESCE(allow_publishing, 1) AS allow_publishing,
        template_storage, max_cores, max_memory_mb, max_disk_gb, ip_start, ip_end, gateway, vmid_min, vmid_max
      FROM proxmox_clusters ORDER BY name`);
    // 1.5.149: why users would not see the App Store on a cluster (same checks as eligibleClusters)
    const vmidOptional = await require('../services/lxcCustomOptions').personalUpc();
    res.json({
      settings,
      baseImage: appStore.getBaseImageState(),
      clusters: clusters.map((row) => ({
        id: row.id,
        name: row.name,
        selfService: Number(row.allow_provisioning) === 1,
        publicAccess: Number(row.allow_publishing) === 1,
        templateStorage: row.template_storage || 'local',
        maxCores: row.max_cores || 2,
        maxMemoryMb: row.max_memory_mb || 2048,
        maxDiskGb: Math.min(row.max_disk_gb || 20, 128),
        poolConfigured: !!(row.ip_start && row.ip_end && row.gateway),
        vmidConfigured: vmidOptional || (row.vmid_min !== null && row.vmid_max !== null)
      }))
    });
  } catch (err) { next(err); }
});

adminRouter.put('/settings', async (req, res, next) => {
  try {
    const settings = await appStore.saveAppStoreSettings(req.body || {});
    await logAudit(req, 'appstore.settings.update', 'app-store', `enabled=${settings.enabled} debian=${settings.debianVersion} clusters=${settings.clusterIds.join(',')}`);
    res.json({ message: 'App Store settings saved', settings });
  } catch (err) { next(err); }
});

adminRouter.post('/settings/prepare-base-image', async (req, res, next) => {
  try {
    const baseImage = appStore.startBaseImagePreparation();
    await logAudit(req, 'appstore.base-image.prepare', 'app-store', 'Debian base image preparation started');
    res.status(HTTP_STATUS.ACCEPTED).json({ message: 'Base image preparation started', baseImage });
  } catch (err) { next(err); }
});

// Preview/download a logo for the editor: either a direct image URL or the
// project website (declared icons, GitHub organisation avatar, favicon).
adminRouter.post('/logo/discover', async (req, res, next) => {
  try {
    const url = String(req.body?.url || '').trim();
    const websiteUrl = String(req.body?.websiteUrl || '').trim();
    if (!url && !websiteUrl) throw new AppError('Enter an image URL or the project website first', HTTP_STATUS.BAD_REQUEST);
    res.json({ logo: await appStore.discoverLogoForAdmin({ url, websiteUrl }) });
  } catch (err) { next(err); }
});

// 1.5.105: App Store Servers (apps loaded from a central catalog, read only).
const sources = require('../services/appStoreSourceService');
adminRouter.use('/sources', (req, res, next) => (sources.sourcesEnabled() ? next() : res.status(HTTP_STATUS.NOT_FOUND).json({ message: 'App Store Servers are switched off (APP_STORE_SOURCES=0)' })));
adminRouter.get('/sources', async (req, res, next) => {
  try { res.json({ sources: await sources.listSources(), enabled: sources.sourcesEnabled() }); }
  catch (err) { next(err); }
});
adminRouter.post('/sources', async (req, res, next) => {
  try {
    const result = await sources.addSource(req.body || {});
    await logAudit(req, 'appstore.source.add', `source:${result.source.id}`, `${result.source.name} (${result.source.url})`);
    res.status(HTTP_STATUS.CREATED).json({ message: 'App Store Server added', ...result });
  } catch (err) { next(err); }
});
adminRouter.put('/sources/:id', async (req, res, next) => {
  try {
    const source = await sources.updateSource(req.params.id, req.body || {});
    await logAudit(req, 'appstore.source.update', `source:${source.id}`, `${source.name} ${source.enabled ? 'on' : 'off'}`);
    res.json({ message: 'App Store Server saved', source });
  } catch (err) { next(err); }
});
adminRouter.post('/sources/:id/sync', async (req, res, next) => {
  try {
    const result = await sources.syncSource(req.params.id);
    await logAudit(req, 'appstore.source.sync', `source:${result.source.id}`, `+${result.added} ~${result.updated} -${result.removed} skipped ${result.skipped.length}`);
    res.json({ message: 'App Store Server synchronised', ...result });
  } catch (err) { next(err); }
});
adminRouter.delete('/sources/:id', async (req, res, next) => {
  try {
    const source = await sources.removeSource(req.params.id);
    await logAudit(req, 'appstore.source.remove', `source:${source.id}`, source.name);
    res.json({ message: 'App Store Server removed' });
  } catch (err) { next(err); }
});

adminRouter.get('/apps', async (req, res, next) => {
  try { res.json({ apps: await appStore.listApps() }); }
  catch (err) { next(err); }
});

adminRouter.get('/apps/:id', async (req, res, next) => {
  try { res.json({ app: await appStore.getApp(req.params.id) }); }
  catch (err) { next(err); }
});

adminRouter.post('/apps', async (req, res, next) => {
  try {
    const app = await appStore.createApp(req.body || {});
    await logAudit(req, 'appstore.app.create', `app:${app.id}`, `${app.name} (${app.slug})`);
    res.status(HTTP_STATUS.CREATED).json({ message: 'App created', app });
  } catch (err) { next(err); }
});

adminRouter.put('/apps/:id', async (req, res, next) => {
  try {
    const app = await appStore.updateApp(req.params.id, req.body || {});
    await logAudit(req, 'appstore.app.update', `app:${app.id}`, `${app.name} (${app.slug}) revision ${app.revision}`);
    res.json({ message: 'App saved', app });
  } catch (err) { next(err); }
});

adminRouter.put('/apps/:id/enabled', async (req, res, next) => {
  try {
    const app = await appStore.setAppEnabled(req.params.id, !!req.body?.enabled);
    await logAudit(req, app.enabled ? 'appstore.app.enable' : 'appstore.app.disable', `app:${app.id}`, app.name);
    res.json({ message: app.enabled ? 'App enabled' : 'App disabled', app });
  } catch (err) { next(err); }
});

// 1.4.122: "tested & approved" straight from the App Store app page (no recipe revision bump).
// 1.5.158: show the app in the highlight of the App Store
adminRouter.put('/apps/:id/featured', async (req, res, next) => {
  try {
    const app = await appStore.setAppFeatured(req.params.id, !!req.body?.featured);
    await logAudit(req, app.featured ? 'appstore.app.feature' : 'appstore.app.unfeature', `app:${app.id}`, app.name);
    res.json({ message: app.featured ? 'App shown in the highlight' : 'App no longer shown in the highlight', app });
  } catch (err) { next(err); }
});

adminRouter.put('/apps/:id/verified', async (req, res, next) => {
  try {
    const app = await appStore.setAppVerified(req.params.id, !!req.body?.verified);
    await logAudit(req, app.verified ? 'appstore.app.verify' : 'appstore.app.unverify', `app:${app.id}`, app.name);
    res.json({ message: app.verified ? 'App marked as tested' : 'App marked as not tested', app });
  } catch (err) { next(err); }
});

adminRouter.delete('/apps/:id', async (req, res, next) => {
  try {
    const app = await appStore.deleteApp(req.params.id);
    await logAudit(req, 'appstore.app.delete', `app:${app.id}`, `${app.name} (${app.slug})`);
    res.json({ message: 'App deleted' });
  } catch (err) { next(err); }
});

// 1.5.158: pictures (screenshots) of own apps; apps of an App Store Server bring their own.
adminRouter.get('/apps/:id/screenshots', async (req, res, next) => {
  try { res.json({ screenshots: await appPictures.listPictures(req.params.id), max: appPictures.MAX_PICTURES }); }
  catch (err) { next(err); }
});
adminRouter.post('/apps/:id/screenshots', async (req, res, next) => {
  try {
    const screenshots = await appPictures.addPicture(req.params.id, req.body || {});
    await logAudit(req, 'appstore.app.picture.add', `app:${Number(req.params.id)}`, `${screenshots.length} pictures`);
    res.status(HTTP_STATUS.CREATED).json({ message: 'Picture added', screenshots });
  } catch (err) { next(err); }
});
adminRouter.put('/apps/:id/screenshots', async (req, res, next) => {
  try {
    const screenshots = await appPictures.updatePictures(req.params.id, req.body?.screenshots);
    await logAudit(req, 'appstore.app.picture.update', `app:${Number(req.params.id)}`, `${screenshots.length} pictures`);
    res.json({ message: 'Pictures saved', screenshots });
  } catch (err) { next(err); }
});
adminRouter.delete('/apps/:id/screenshots/:pictureId', async (req, res, next) => {
  try {
    const screenshots = await appPictures.removePicture(req.params.id, req.params.pictureId);
    await logAudit(req, 'appstore.app.picture.delete', `app:${Number(req.params.id)}`, `picture ${Number(req.params.pictureId)}`);
    res.json({ message: 'Picture deleted', screenshots });
  } catch (err) { next(err); }
});

adminRouter.get('/deployments', async (req, res, next) => {
  try { res.json({ deployments: await appStore.listDeployments({ limit: req.query.limit, includeTechnical: true }) }); }
  catch (err) { next(err); }
});

adminRouter.get('/deployments/:id', async (req, res, next) => {
  try {
    const deployment = await appStore.getDeployment(Number(req.params.id), { includeTechnical: true });
    if (!deployment) throw new AppError('App installation not found', HTTP_STATUS.NOT_FOUND);
    res.json({ deployment });
  } catch (err) { next(err); }
});

adminRouter.post('/deployments/:id/retry', async (req, res, next) => {
  try {
    const deployment = await appStore.retryDeployment(Number(req.params.id));
    await logAudit(req, 'appstore.deploy.retry', `appdeployment:${deployment.id}`, `${deployment.appName} on ${deployment.hostname}`);
    res.json({ message: 'Installation restarted', deployment });
  } catch (err) { next(err); }
});

// 1.5.30: link an installation to its container again / restore its deleted catalog entry.
adminRouter.post('/deployments/:id/relink', async (req, res, next) => {
  try {
    const result = await appStore.relinkDeployment(Number(req.params.id), { vmid: req.body?.vmid || null, republish: !!req.body?.republish, force: req.body?.force === true, actor: req.user?.email || 'admin' });
    await logAudit(req, 'appstore.deploy.relink', `appdeployment:${req.params.id}`, `resource=${result.resourceId} created=${result.created}`);
    res.json({ ...result, deployment: await appStore.getDeployment(Number(req.params.id), { includeTechnical: true }) });
  } catch (err) { next(err); }
});

// 1.5.130: stale app links after a reused container ID (appLinkGuardService).
adminRouter.get('/link-warnings', async (req, res, next) => {
  try {
    const guard = require('../services/appLinkGuardService');
    if (req.query.check === '1') await guard.checkAppLinks({ trigger: 'admin' });
    res.json({ enabled: guard.guardEnabled(), warnings: await guard.listWarnings() });
  } catch (err) { next(err); }
});

adminRouter.post('/link-warnings/:id/resolve', async (req, res, next) => {
  try {
    const action = String(req.body?.action || '');
    const result = await require('../services/appLinkGuardService').resolveAction(Number(req.params.id), action, { actor: req.user?.email || 'admin' });
    await logAudit(req, `appstore.linkwarning.${action}`, `applinkwarning:${req.params.id}`, result.state);
    res.json(result);
  } catch (err) {
    if (err.status && !(err instanceof AppError)) return next(new AppError(err.message, err.status));
    next(err);
  }
});

adminRouter.post('/deployments/:id/restore-app', async (req, res, next) => {
  try {
    const result = await appStore.restoreAppFromDeployment(Number(req.params.id), { actor: req.user?.email || 'admin' });
    res.json({ state: result.state, app: result.app, deployment: await appStore.getDeployment(Number(req.params.id), { includeTechnical: true }) });
  } catch (err) { next(err); }
});

adminRouter.post('/deployments/:id/cancel', async (req, res, next) => {
  try {
    const deployment = await appStore.cancelDeployment(Number(req.params.id));
    await logAudit(req, 'appstore.deploy.cancel', `appdeployment:${deployment.id}`, `${deployment.appName} on ${deployment.hostname}`);
    res.json({ message: 'Installation is being cancelled', deployment });
  } catch (err) { next(err); }
});

adminRouter.delete('/deployments/:id', async (req, res, next) => {
  try {
    await appStore.dismissDeployment(Number(req.params.id));
    res.json({ message: 'Installation entry removed' });
  } catch (err) { next(err); }
});

// Administrator-initiated installation on behalf of a regular user. Disabled
// apps can be deployed here so a recipe can be tested before it is published.
adminRouter.post('/deploy', async (req, res, next) => {
  try {
    const body = req.body || {};
    const deployment = await appStore.requestDeployment({
      userId: Number(body.userId), appId: body.appId, clusterId: body.clusterId, hostname: body.hostname,
      cores: body.cores, memoryMb: body.memoryMb, diskGb: body.diskGb, values: body.values,
      requestedBy: 'admin', allowDisabled: true
    });
    await logAudit(req, 'appstore.deploy.request', `appdeployment:${deployment.id}`, `${deployment.appName} for ${deployment.userEmail} on ${deployment.hostname}`);
    res.status(HTTP_STATUS.ACCEPTED).json({ message: 'App installation queued', deployment });
  } catch (err) { next(err); }
});

/* ------------------------------------------------------------------- USER */

const userRouter = express.Router();

userRouter.get('/availability', async (req, res, next) => {
  try { res.json(await appStore.getUserAvailability(req.user.id)); }
  catch (err) { next(err); }
});

// Everything below is invisible (404) while the App Store is disabled or has
// nothing to offer to this user.
userRouter.use(async (req, res, next) => {
  try {
    await appStore.assertUserAppStoreEnabled(req.user.id);
    next();
  } catch (err) { next(err); }
});

userRouter.get('/catalog', async (req, res, next) => {
  try { res.json(await appStore.getUserCatalog(req.user.id)); }
  catch (err) { next(err); }
});

userRouter.get('/deployments', async (req, res, next) => {
  try { res.json({ deployments: await appStore.listDeployments({ userId: req.user.id, limit: 50 }) }); }
  catch (err) { next(err); }
});

userRouter.get('/deployments/:id', async (req, res, next) => {
  try {
    const deployment = await appStore.getDeployment(Number(req.params.id), { userId: req.user.id });
    if (!deployment) throw new AppError('App installation not found', HTTP_STATUS.NOT_FOUND);
    res.json({ deployment });
  } catch (err) { next(err); }
});

userRouter.post('/deploy', async (req, res, next) => {
  try {
    const body = req.body || {};
    const deployment = await appStore.requestDeployment({
      userId: req.user.id, appId: body.appId, clusterId: body.clusterId, hostname: body.hostname,
      cores: body.cores, memoryMb: body.memoryMb, diskGb: body.diskGb, values: body.values, requestedBy: 'user',
      vmid: body.vmid // 1.5.147: CT ID in "Only for me" (UPC)
    });
    await logAudit(req, 'appstore.deploy.request', `appdeployment:${deployment.id}`, `${deployment.appName} on ${deployment.hostname}`);
    res.status(HTTP_STATUS.ACCEPTED).json({ message: 'App installation queued', deployment });
  } catch (err) { next(err); }
});

// 1.3.162: custom apps (own Docker Compose file).
userRouter.post('/custom-apps', async (req, res, next) => {
  try {
    const body = req.body || {};
    const deployment = await appStore.requestCustomDeployment({
      userId: req.user.id, name: body.name, hostname: body.hostname, composeYaml: body.composeYaml, envTemplate: body.envTemplate || '',
      webPort: body.webPort, publishWeb: body.publishWeb !== false, webHttps: !!body.webHttps,
      websiteUrl: body.websiteUrl || '', logoUrl: body.logoUrl || '',
      clusterId: body.clusterId, cores: body.cores, memoryMb: body.memoryMb, diskGb: body.diskGb, requestedBy: 'user'
    });
    await logAudit(req, 'appstore.custom_app.create', `appdeployment:${deployment.id}`, `${deployment.appName} on ${deployment.hostname}`);
    res.status(HTTP_STATUS.ACCEPTED).json({ message: 'Custom app installation queued', deployment });
  } catch (err) { next(err); }
});

userRouter.get('/custom-apps/:id', async (req, res, next) => {
  try { res.json({ customApp: await appStore.getCustomApp(Number(req.params.id), { userId: req.user.id }) }); }
  catch (err) { next(err); }
});

userRouter.put('/custom-apps/:id', async (req, res, next) => {
  try {
    const app = await appStore.updateCustomApp(Number(req.params.id), req.body || {}, { userId: req.user.id });
    await logAudit(req, 'appstore.custom_app.update', `appdeployment:${app.id}`, `${app.name} revision ${app.revision}`);
    res.json({ message: 'Custom app saved and being applied', customApp: app });
  } catch (err) { next(err); }
});

userRouter.get('/custom-apps-clusters', async (req, res, next) => {
  try { res.json({ clusters: await appStore.customAppClusters() }); }
  catch (err) { next(err); }
});

userRouter.post('/deployments/:id/retry', async (req, res, next) => {
  try {
    const deployment = await appStore.retryDeployment(Number(req.params.id), { userId: req.user.id });
    await logAudit(req, 'appstore.deploy.retry', `appdeployment:${deployment.id}`, `${deployment.appName} on ${deployment.hostname}`);
    res.json({ message: 'Installation restarted', deployment });
  } catch (err) { next(err); }
});

userRouter.post('/deployments/:id/cancel', async (req, res, next) => {
  try {
    const deployment = await appStore.cancelDeployment(Number(req.params.id), { userId: req.user.id });
    await logAudit(req, 'appstore.deploy.cancel', `appdeployment:${deployment.id}`, `${deployment.appName} on ${deployment.hostname}`);
    res.json({ message: 'Installation is being cancelled', deployment });
  } catch (err) { next(err); }
});

userRouter.post('/deployments/:id/check-updates', async (req, res, next) => {
  try { res.status(HTTP_STATUS.ACCEPTED).json({ deployment: await appStore.checkDeploymentUpdates(Number(req.params.id), { userId: req.user.id }) }); }
  catch (err) { next(err); }
});

userRouter.post('/deployments/:id/update', async (req, res, next) => {
  try {
    const deployment = await appStore.updateDeployment(Number(req.params.id), { userId: req.user.id });
    await logAudit(req, 'appstore.update.request', `appdeployment:${deployment.id}`, `${deployment.appName} on ${deployment.hostname}`);
    res.status(HTTP_STATUS.ACCEPTED).json({ deployment });
  } catch (err) { next(err); }
});

userRouter.put('/deployments/:id/auto-update', async (req, res, next) => {
  try {
    const deployment = await appStore.setDeploymentAutoUpdate(Number(req.params.id), !!req.body?.enabled, { userId: req.user.id });
    await logAudit(req, deployment.autoUpdate ? 'appstore.autoupdate.enable' : 'appstore.autoupdate.disable', `appdeployment:${deployment.id}`, deployment.appName);
    res.json({ deployment });
  } catch (err) { next(err); }
});

userRouter.post('/deployments/check-updates', async (req, res, next) => {
  try { res.status(HTTP_STATUS.ACCEPTED).json(await appStore.checkAllDeploymentsForUser(req.user.id)); }
  catch (err) { next(err); }
});

userRouter.get('/deployments/:id/settings', async (req, res, next) => {
  try { res.json({ settings: await appStore.getDeploymentSettings(Number(req.params.id), { userId: req.user.id }) }); }
  catch (err) { next(err); }
});

userRouter.put('/deployments/:id/settings', async (req, res, next) => {
  try {
    const result = await appStore.saveDeploymentSettings(Number(req.params.id), req.body?.values || {}, { userId: req.user.id });
    if (result.changed) await logAudit(req, 'appstore.settings.update', `appdeployment:${result.deployment.id}`, `${result.deployment.appName} on ${result.deployment.hostname}`);
    res.status(result.changed ? HTTP_STATUS.ACCEPTED : 200).json(result);
  } catch (err) { next(err); }
});

userRouter.get('/deployments/:id/values/:key', async (req, res, next) => {
  try {
    const key = String(req.params.key || '').toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{0,47}$/.test(key)) throw new AppError('Unknown value', HTTP_STATUS.NOT_FOUND);
    const value = await appStore.revealDeploymentValue(Number(req.params.id), key, { userId: req.user.id });
    await logAudit(req, 'appstore.value.reveal', `appdeployment:${req.params.id}`, key);
    res.json({ value });
  } catch (err) { next(err); }
});

userRouter.get('/deployments/:id/export', async (req, res, next) => {
  try {
    const result = await appStore.exportDeploymentConfig(Number(req.params.id), { userId: req.user.id });
    await logAudit(req, 'appstore.config.export', `appdeployment:${req.params.id}`, result.filename);
    res.set('Cache-Control', 'no-store');
    res.json(result);
  } catch (err) { next(err); }
});

userRouter.post('/deployments/:id/outputs/refresh', async (req, res, next) => {
  try { res.json({ settings: await appStore.refreshDeploymentOutputs(Number(req.params.id), { userId: req.user.id }) }); }
  catch (err) { next(err); }
});

userRouter.get('/deployments/:id/logs', async (req, res, next) => {
  try { res.json(await appStore.getDeploymentLogs(Number(req.params.id), { userId: req.user.id, tail: req.query.tail })); }
  catch (err) { next(err); }
});

/* ------------------------------------------------- FILE MANAGER (1.3.89) */

// The URL the browser used for the API, so the container can reach the
// portal's one-time transfer URLs. Sent by the frontend; falls back to the
// request host.
function apiBaseFor(req) {
  const header = String(req.get('x-portal-api-base') || '').trim();
  if (/^https?:\/\/[^\s"'<>]+$/i.test(header) && header.length < 300) return header.replace(/\/+$/, '');
  const proto = String(req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  return `${proto}://${host}/api`;
}

const fileArgs = (req) => ({ userId: req.user.id, apiBase: apiBaseFor(req) });

userRouter.get('/deployments/:id/files', async (req, res, next) => {
  try { res.json(await appFiles.listFolder(Number(req.params.id), { ...fileArgs(req), path: req.query.path, fresh: req.query.fresh === '1' })); }
  catch (err) { next(err); }
});

userRouter.get('/deployments/:id/files/content', async (req, res, next) => {
  try { res.json(await appFiles.readTextFile(Number(req.params.id), { ...fileArgs(req), path: req.query.path, tail: req.query.tail })); }
  catch (err) { next(err); }
});

userRouter.put('/deployments/:id/files/content', async (req, res, next) => {
  try {
    const result = await appFiles.writeTextFile(Number(req.params.id), { ...fileArgs(req), path: req.body?.path, content: req.body?.content, version: req.body?.version });
    await logAudit(req, 'appstore.files.edit', `app-deployment:${req.params.id}`, result.path);
    res.json({ message: 'File saved', ...result });
  } catch (err) { next(err); }
});

userRouter.post('/deployments/:id/files/upload', async (req, res, next) => {
  let stored = null;
  try {
    stored = await appFiles.storeUpload(req);
    const result = await appFiles.uploadFile(Number(req.params.id), { ...fileArgs(req), folder: req.query.folder, name: req.query.name, file: stored.file, size: stored.size });
    stored = null;
    await logAudit(req, 'appstore.files.upload', `app-deployment:${req.params.id}`, `${result.path} (${result.size} bytes)`);
    res.json({ message: 'File uploaded', ...result });
  } catch (err) {
    if (stored) appFiles.removeFile(stored.file);
    next(err);
  }
});

userRouter.get('/deployments/:id/files/download', async (req, res, next) => {
  try {
    const result = await appFiles.downloadFile(Number(req.params.id), { ...fileArgs(req), path: req.query.path });
    await logAudit(req, 'appstore.files.download', `app-deployment:${req.params.id}`, `${req.query.path} (${result.size} bytes)`);
    res.set({
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(result.size),
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(result.name)}`,
      'Cache-Control': 'no-store'
    });
    const stream = require('fs').createReadStream(result.file);
    const cleanup = () => appFiles.removeFile(result.file);
    res.on('finish', cleanup);
    res.on('close', cleanup);
    stream.on('error', (error) => { cleanup(); next(error); });
    stream.pipe(res);
  } catch (err) { next(err); }
});

userRouter.post('/deployments/:id/files/folder', async (req, res, next) => {
  try {
    const result = await appFiles.createFolder(Number(req.params.id), { ...fileArgs(req), folder: req.body?.folder, name: req.body?.name });
    await logAudit(req, 'appstore.files.mkdir', `app-deployment:${req.params.id}`, result.path);
    res.json({ message: 'Folder created', ...result });
  } catch (err) { next(err); }
});

userRouter.post('/deployments/:id/files/rename', async (req, res, next) => {
  try {
    const result = await appFiles.renameEntry(Number(req.params.id), { ...fileArgs(req), path: req.body?.path, name: req.body?.name });
    await logAudit(req, 'appstore.files.rename', `app-deployment:${req.params.id}`, `${req.body?.path} -> ${result.path}`);
    res.json({ message: 'Renamed', ...result });
  } catch (err) { next(err); }
});

userRouter.delete('/deployments/:id/files', async (req, res, next) => {
  try {
    const result = await appFiles.deleteEntry(Number(req.params.id), { ...fileArgs(req), path: req.query.path });
    await logAudit(req, 'appstore.files.delete', `app-deployment:${req.params.id}`, result.path);
    res.json({ message: 'Deleted', ...result });
  } catch (err) { next(err); }
});

/* 1.5.3: recursive search by name below a folder. */
userRouter.get('/deployments/:id/files/search', async (req, res, next) => {
  try { res.json(await appFiles.searchFolder(Number(req.params.id), { ...fileArgs(req), path: req.query.path, query: req.query.q })); }
  catch (err) { next(err); }
});

/* 1.5.1: several entries in one request (delete, move, copy). */
userRouter.post('/deployments/:id/files/batch', async (req, res, next) => {
  try {
    const result = await appFiles.batchEntries(Number(req.params.id), { ...fileArgs(req), action: req.body?.action, paths: req.body?.paths, target: req.body?.target, overwrite: req.body?.overwrite === true });
    if (result.done.length) {
      const shown = result.done.slice(0, 20).join(', ') + (result.done.length > 20 ? ` (+${result.done.length - 20})` : '');
      await logAudit(req, `appstore.files.${result.action}`, `app-deployment:${req.params.id}`, `${result.done.length} entries${result.action === 'delete' ? '' : ` -> /${result.target}`}: ${shown}`.slice(0, 900));
    }
    res.json(result);
  } catch (err) { next(err); }
});

/* 1.5.1: resumable uploads. start -> chunks at an offset -> finish -> status until done. */
userRouter.post('/deployments/:id/files/uploads', async (req, res, next) => {
  try { res.json({ upload: await appFiles.startUpload(Number(req.params.id), { ...fileArgs(req), folder: req.body?.folder, name: req.body?.name, size: req.body?.size }) }); }
  catch (err) { next(err); }
});

userRouter.put('/deployments/:id/files/uploads/:uploadId', async (req, res, next) => {
  try { res.json({ upload: await appFiles.appendUpload(req.params.uploadId, { userId: req.user.id, offset: req.query.offset, req }) }); }
  catch (err) {
    if (err && err.received !== undefined) { res.status(err.status || 409).json({ error: 'AppError', message: err.message, received: err.received }); return; }
    next(err);
  }
});

userRouter.post('/deployments/:id/files/uploads/:uploadId/finish', async (req, res, next) => {
  try {
    const upload = await appFiles.finishUpload(req.params.uploadId, {
      ...fileArgs(req),
      onDone: (result) => logAudit(req, 'appstore.files.upload', `app-deployment:${req.params.id}`, `${result.path} (${result.size} bytes, sha256 ${result.sha256})`)
    });
    res.json({ upload });
  } catch (err) {
    if (err && err.received !== undefined) { res.status(err.status || 409).json({ error: 'AppError', message: err.message, received: err.received }); return; }
    next(err);
  }
});

userRouter.get('/deployments/:id/files/uploads/:uploadId', (req, res, next) => {
  try { res.json({ upload: appFiles.uploadStatus(req.params.uploadId, { userId: req.user.id }) }); }
  catch (err) { next(err); }
});

userRouter.delete('/deployments/:id/files/uploads/:uploadId', (req, res, next) => {
  try { res.json(appFiles.cancelUpload(req.params.uploadId, { userId: req.user.id })); }
  catch (err) { next(err); }
});

/* 1.5.1: streamed downloads. The ticket checks the selection and reports problems as a
   normal message; the browser then loads the ticket URL as an ordinary download. */
userRouter.post('/deployments/:id/files/download-ticket', async (req, res, next) => {
  try { res.json(await appFiles.createDownloadTicket(Number(req.params.id), { ...fileArgs(req), paths: req.body?.paths, format: req.body?.format, inline: req.body?.inline === true })); }
  catch (err) { next(err); }
});

userRouter.get('/deployments/:id/files/stream/:ticket', async (req, res, next) => {
  try {
    await appFiles.streamDownload(Number(req.params.id), { ...fileArgs(req), ticket: req.params.ticket }, res, {
      onStart: (info) => logAudit(req, 'appstore.files.download', `app-deployment:${req.params.id}`, `${info.name}${info.size === null || info.size === undefined ? '' : ` (${info.size} bytes)`}${info.inline ? ' (preview)' : ''}`)
    });
  } catch (err) {
    if (res.headersSent) { res.destroy(); return; }
    next(err);
  }
});

userRouter.post('/deployments/:id/files/restart', async (req, res, next) => {
  try {
    const result = await appFiles.restartApp(Number(req.params.id), fileArgs(req));
    await logAudit(req, 'appstore.files.restart', `app-deployment:${req.params.id}`, 'restart from file manager');
    res.json({ message: 'App restarted', ...result });
  } catch (err) { next(err); }
});

userRouter.delete('/deployments/:id', async (req, res, next) => {
  try {
    await appStore.dismissDeployment(Number(req.params.id), { userId: req.user.id });
    res.json({ message: 'Installation entry removed' });
  } catch (err) { next(err); }
});

/* ----------------------------------------------------------------- PUBLIC */

// Logos are served without authentication because <img> tags cannot send the
// bearer token. They contain nothing confidential; SVGs are delivered with a
// sandboxing CSP so they can never execute script when opened directly.
const publicRouter = express.Router();

publicRouter.get('/logos/:kind/:id', async (req, res, next) => {
  try {
    if (!['app', 'deployment', 'template'].includes(req.params.kind)) throw new AppError('Not found', HTTP_STATUS.NOT_FOUND);
    const logo = await appStore.getLogo(req.params.kind, req.params.id);
    if (!logo) throw new AppError('Not found', HTTP_STATUS.NOT_FOUND);
    res.set({
      'Content-Type': logo.type,
      'Content-Length': String(logo.buffer.length),
      'Cache-Control': req.query.v ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'Cross-Origin-Resource-Policy': 'same-site'
    });
    res.send(logo.buffer);
  } catch (err) { next(err); }
});

// 1.5.158: pictures of the apps, public like the logos (only PNG, JPEG and WebP are stored).
publicRouter.get('/screenshots/:id', async (req, res, next) => {
  try {
    const picture = await appPictures.getPicture(req.params.id);
    if (!picture) throw new AppError('Not found', HTTP_STATUS.NOT_FOUND);
    res.set({
      'Content-Type': picture.type,
      'Content-Length': String(picture.buffer.length),
      'Cache-Control': req.query.v ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy': 'same-site'
    });
    res.send(picture.buffer);
  } catch (err) { next(err); }
});

// One-time transfer URLs for the file manager. The container of the app
// downloads uploads (GET) and sends downloads (PUT) here; the 64-character
// random token is the only credential and expires after 20 minutes.
publicRouter.get('/file-transfer/:token', (req, res, next) => {
  try { appFiles.serveTransfer(req.params.token, req, res); } catch (err) { next(err); }
});

publicRouter.put('/file-transfer/:token', async (req, res, next) => {
  try {
    await appFiles.receiveTransfer(req.params.token, req);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = { adminRouter, userRouter, publicRouter };
