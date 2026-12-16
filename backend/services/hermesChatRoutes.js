const crypto = require('crypto');
const { HTTP_STATUS } = require('../config/constants');
const { AppError } = require('../middleware/errorHandler');
const { logAudit } = require('./auditService');
const { getPublicFrontendUrl } = require('../utils/publicUrl');
const { sendHermesChat, startHermesRun, getHermesRun, answerHermesRun, stopHermesRun } = require('./hermesService');

// Hermes can run for minutes, longer than a proxied HTTP request may stay open
// (nginx 60 s, Cloudflare 100 s → "504"). The chat therefore runs as a
// background job: POST starts it and returns at once, the browser polls.
// 1.3.146: shared by the admin chat and the chat for enabled users.
const hermesChatJobs = new Map();
setInterval(() => {
  const cutoff = Date.now() - 45 * 60 * 1000;
  for (const [id, job] of hermesChatJobs) if (job.createdAt < cutoff) hermesChatJobs.delete(id);
}, 5 * 60 * 1000).unref();

/**
 * Registers POST /hermes/chat, GET /hermes/chat/:jobId, POST …/answer, POST …/stop.
 * guard(req) resolves to { userContext } (or throws) before every request.
 */
function registerHermesChatRoutes(router, { guard = async () => ({}), auditPrefix = 'hermes.chat' } = {}) {
  const ownJob = (req) => {
    const job = hermesChatJobs.get(String(req.params.jobId || ''));
    if (!job || job.userId !== req.user?.id) throw new AppError('Chat request not found', HTTP_STATUS.NOT_FOUND);
    return job;
  };

  router.post('/hermes/chat', async (req, res, next) => {
    try {
      const { userContext = null } = (await guard(req)) || {};
      const id = crypto.randomBytes(16).toString('hex');
      const job = { id, userId: req.user?.id, status: 'running', createdAt: Date.now() };
      hermesChatJobs.set(id, job);
      const fail = (err) => { job.status = 'failed'; job.error = err.message || 'Orion request failed'; job.conflict = /disabled|not configured|required/i.test(err.message || ''); };
      // Prefer the runs API (approvals can be answered in the chat); fall back
      // to chat completions on Hermes versions without it.
      const portalOrigin = getPublicFrontendUrl(req);
      startHermesRun({ messages: req.body?.messages, portalOrigin, sessionId: `portal-${req.user?.id}-${id}`, userContext })
        .then((run) => {
          if (run) { job.runId = run.runId; console.log(`[hermes-chat] run ${run.runId} started via runs API (user ${req.user?.id})`); return null; }
          console.log('[hermes-chat] Hermes has no runs API – using chat completions (approvals cannot be answered)');
          job.legacy = true;
          return sendHermesChat({ messages: req.body?.messages, portalOrigin, userContext }).then((result) => { job.status = 'done'; job.result = result; });
        })
        .catch(fail);
      await logAudit(req, auditPrefix, 'hermes-agent');
      res.status(HTTP_STATUS.ACCEPTED).json({ jobId: id, status: 'running' });
    } catch (err) { next(err); }
  });

  // ":jobId" – the router validates every ":id" parameter as a numeric id.
  router.get('/hermes/chat/:jobId', async (req, res, next) => {
    try {
      await guard(req);
      const job = ownJob(req);
      if (job.status === 'running' && job.runId) {
        try {
          const run = await getHermesRun(job.runId);
          if (run.status === 'done') { job.status = 'done'; job.result = { message: run.message }; }
          else if (run.status === 'failed') { job.status = 'failed'; job.error = run.error; }
          else return res.json({ status: run.status, controls: run.controls || [], waiting: !!run.waiting });
        } catch (err) {
          // A short API hiccup must not end the chat; report it after repeated failures.
          job.pollErrors = (job.pollErrors || 0) + 1;
          if (job.pollErrors < 5) return res.json({ status: 'running' });
          job.status = 'failed';
          job.error = `Orion run status could not be read: ${err.message}`;
        }
      }
      if (job.status === 'running') return res.json({ status: 'running', legacy: !!job.legacy });
      hermesChatJobs.delete(job.id);
      if (job.status === 'failed') throw new AppError(job.error, job.conflict ? HTTP_STATUS.CONFLICT : HTTP_STATUS.BAD_GATEWAY);
      return res.json({ status: 'done', ...job.result });
    } catch (err) { next(err); }
  });

  // Answer an approval / question of a running Hermes run.
  router.post('/hermes/chat/:jobId/answer', async (req, res, next) => {
    try {
      await guard(req);
      const job = ownJob(req);
      if (!job.runId) throw new AppError('Chat request not found', HTTP_STATUS.NOT_FOUND);
      const requestId = String(req.body?.requestId || '').slice(0, 200);
      const generation = req.body?.generation === null || req.body?.generation === undefined ? null : Number(req.body.generation);
      const choice = String(req.body?.choice || '');
      const answer = req.body?.answer;
      if (!requestId || (generation !== null && !Number.isFinite(generation))) throw new AppError('Invalid approval', HTTP_STATUS.BAD_REQUEST);
      if (answer === undefined && !/^[a-z_-]{2,20}$/.test(choice)) throw new AppError('Invalid approval choice', HTTP_STATUS.BAD_REQUEST);
      try {
        await answerHermesRun(job.runId, { requestId, generation, choice, answer });
      } catch (err) {
        const status = err.response?.status;
        if (status === 409) throw new AppError('This request is no longer open (answered, expired or the run has ended).', HTTP_STATUS.CONFLICT);
        throw new AppError(`Orion did not accept the answer${status ? ` (HTTP ${status})` : ''}`, HTTP_STATUS.BAD_GATEWAY);
      }
      await logAudit(req, answer !== undefined ? `${auditPrefix}.answer` : `${auditPrefix}.approval.${choice}`, 'hermes-agent', requestId);
      res.json({ ok: true });
    } catch (err) { next(err); }
  });

  router.post('/hermes/chat/:jobId/stop', async (req, res, next) => {
    try {
      await guard(req);
      const job = ownJob(req);
      if (job.runId) await stopHermesRun(job.runId);
      job.status = 'failed';
      job.error = 'Stopped';
      res.json({ ok: true });
    } catch (err) { next(err); }
  });
}

module.exports = { registerHermesChatRoutes };
