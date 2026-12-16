/**
 * 1.5.1: transfers of the file manager.
 *
 * uploadResumable sends a file in chunks to an upload session of the portal. After a
 * network error it asks the portal how many bytes arrived and continues from there; then
 * the portal writes the file into the container and reports the progress of that step.
 * startDownload asks for a ticket (problems come back as a normal message) and lets the
 * browser load the ticket URL as an ordinary download, so nothing is held in memory.
 */
import { userApi } from './api';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const RETRIES = 6;

function cancelled(signal) {
  if (!signal?.aborted) return false;
  const error = new Error('cancelled');
  error.cancelled = true;
  throw error;
}

/**
 * onProgress({ phase: 'upload' | 'deliver' | 'done', loaded, total, speed }) – speed in bytes per second.
 * Resolves with the finished upload ({ path, size, sha256 }).
 */
// The endpoints of an app installation (1.5.1). Servers bring their own (serverFilesApi).
const appUploadApi = (deploymentId) => ({
  startUpload: (folder, name, size) => userApi.startAppUpload(deploymentId, folder, name, size),
  sendChunk: (uploadId, offset, blob, options) => userApi.sendAppUploadChunk(deploymentId, uploadId, offset, blob, options),
  finishUpload: (uploadId) => userApi.finishAppUpload(deploymentId, uploadId),
  getUpload: (uploadId) => userApi.getAppUpload(deploymentId, uploadId),
  cancelUpload: (uploadId) => userApi.cancelAppUpload(deploymentId, uploadId)
});

export function uploadResumable(deploymentId, folder, file, options = {}) {
  return uploadResumableVia(appUploadApi(deploymentId), folder, file, options);
}

/** 1.5.4: the same resumable upload against any set of upload endpoints. */
export async function uploadResumableVia(api, folder, file, { onProgress = () => {}, signal = null } = {}) {
  cancelled(signal);
  const started = await api.startUpload(folder, file.name, file.size);
  const upload = started.data.upload;
  const chunkBytes = Number(upload.chunkBytes) || 8 * 1024 * 1024;
  let offset = 0;
  let failures = 0;
  const startedAt = Date.now();
  const speed = (loaded) => { const seconds = (Date.now() - startedAt) / 1000; return seconds > 0.5 ? loaded / seconds : 0; };
  const report = (phase, loaded) => onProgress({ phase, loaded, total: file.size, speed: phase === 'upload' ? speed(loaded) : 0 });
  const abort = async () => { try { await api.cancelUpload(upload.id); } catch (_) { /* expires by itself */ } };

  try {
    while (offset < file.size) {
      cancelled(signal);
      const base = offset;
      try {
        const response = await api.sendChunk(upload.id, base, file.slice(base, base + chunkBytes), {
          signal: signal || undefined,
          onUploadProgress: (event) => report('upload', Math.min(base + (event.loaded || 0), file.size))
        });
        offset = Number(response.data.upload.received);
        failures = 0;
        report('upload', offset);
      } catch (error) {
        if (signal?.aborted) cancelled(signal);
        const status = error?.response?.status;
        // The portal knows another position (an earlier part arrived after all, or was cut).
        if (status === 409 && Number.isFinite(Number(error.response.data?.received))) { offset = Number(error.response.data.received); continue; }
        // Final answers of the portal: too large, not found, not allowed.
        if (status && status !== 409 && status !== 429 && status < 500) throw error;
        failures += 1;
        if (failures > RETRIES) throw error;
        await wait(Math.min(1000 * 2 ** (failures - 1), 15000));
        try { offset = Number((await api.getUpload(upload.id)).data.upload.received) || 0; }
        catch (statusError) { if (statusError?.response?.status === 404) throw statusError; }
      }
    }
    cancelled(signal);
    let state = (await api.finishUpload(upload.id)).data.upload;
    let misses = 0;
    while (state.state === 'delivering') {
      report('deliver', Number(state.delivered) || 0);
      await wait(700);
      try { state = (await api.getUpload(upload.id)).data.upload; misses = 0; }
      catch (error) { misses += 1; if (misses > 20 || error?.response?.status === 404) throw error; }
    }
    if (state.state !== 'done') {
      const error = new Error(state.error || 'The file could not be written');
      error.response = { status: 400, data: { message: state.error || 'The file could not be written' } };
      throw error;
    }
    report('done', file.size);
    return { path: state.path, size: state.size, sha256: state.sha256 };
  } catch (error) {
    if (error?.cancelled) await abort();
    throw error;
  }
}

/** Runs `task` for every item with at most `limit` at the same time; returns the settled results in order. */
export async function runLimited(items, limit, task) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      try { results[index] = { ok: true, value: await task(items[index], index) }; }
      catch (error) { results[index] = { ok: false, error }; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** One file as it is; folders or several entries as tar.gz (or zip when the container has it). */
export async function startDownload(deploymentId, paths, format = 'tar.gz') {
  const response = await userApi.createAppDownloadTicket(deploymentId, paths, format);
  const link = document.createElement('a');
  link.href = userApi.appDownloadUrl(deploymentId, response.data.ticket);
  link.download = response.data.name || '';
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  return response.data;
}

export function formatSpeed(bytesPerSecond, language = 'en') {
  const value = Number(bytesPerSecond) || 0;
  if (value <= 0) return '';
  const mb = value / (1024 * 1024);
  const text = mb >= 1 ? `${mb.toLocaleString(language === 'de' ? 'de-DE' : 'en-GB', { maximumFractionDigits: mb < 10 ? 1 : 0 })} MB/s`
    : `${Math.max(1, Math.round(value / 1024))} KB/s`;
  return text;
}
