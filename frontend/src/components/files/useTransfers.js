/**
 * 1.5.3: the transfer queue of the file manager. Uploads and downloads run with limited
 * parallelism; every entry reports progress, speed and remaining time and can be
 * cancelled or started again.
 */
import { useCallback, useEffect, useReducer, useRef } from 'react';
import { getErrorMessage } from '../../services/api';

const IN_PAGE_DOWNLOAD_BYTES = 150 * 1024 * 1024;

function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name || 'download';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function openInBrowser(url, name) {
  const link = document.createElement('a');
  link.href = url;
  link.download = name || '';
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

/**
 * A download as a task for the queue. Files up to 150 MB with a known size are loaded
 * here (progress, cancel) and then saved; larger files and archives are handed to the
 * download manager of the browser, so nothing large is kept in memory.
 */
export function downloadTask(source, paths, format) {
  return async ({ onProgress, signal, setInfo }) => {
    const ticket = await source.ticket(paths, { format });
    setInfo({ name: ticket.name, size: ticket.size });
    if (ticket.size === null || ticket.size === undefined || ticket.size > IN_PAGE_DOWNLOAD_BYTES) {
      openInBrowser(ticket.url, ticket.name);
      return { handedOver: true };
    }
    const response = await fetch(ticket.url, { credentials: 'include', signal });
    if (!response.ok) {
      let message = '';
      try { message = (await response.json()).message || ''; } catch (_) { /* not JSON */ }
      const error = new Error(message || 'The download failed');
      error.response = { status: response.status, data: { message: message || 'The download failed' } };
      throw error;
    }
    const reader = response.body.getReader();
    const chunks = [];
    let loaded = 0;
    const startedAt = Date.now();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.length;
      const seconds = (Date.now() - startedAt) / 1000;
      onProgress({ phase: 'download', loaded, total: ticket.size, speed: seconds > 0.3 ? loaded / seconds : 0 });
    }
    if (loaded !== ticket.size) throw new Error('The download failed');
    saveBlob(new Blob(chunks, { type: 'application/octet-stream' }), ticket.name);
    return {};
  };
}

export default function useTransfers({ limit = 2, onSettled = () => {} } = {}) {
  const store = useRef({ items: [], seq: 0, frame: 0 });
  const settled = useRef(onSettled);
  settled.current = onSettled;
  const [, bump] = useReducer((value) => value + 1, 0);
  const alive = useRef(true);
  useEffect(() => () => {
    alive.current = false;
    store.current.items.forEach((item) => item.controller?.abort());
  }, []);

  // Progress arrives very often; redraw at most once per animation frame.
  const redraw = useCallback(() => {
    if (store.current.frame || !alive.current) return;
    store.current.frame = requestAnimationFrame(() => { store.current.frame = 0; if (alive.current) bump(); });
  }, []);

  const pump = useCallback(() => {
    const state = store.current;
    while (state.items.filter((item) => item.state === 'running').length < limit) {
      const next = state.items.find((item) => item.state === 'queued');
      if (!next) break;
      next.state = 'running';
      next.error = '';
      next.loaded = 0;
      next.speed = 0;
      next.phase = next.kind;
      next.controller = new AbortController();
      const item = next;
      item.run({
        signal: item.controller.signal,
        setInfo: (info) => { if (info.name) item.name = info.name; if (info.size !== undefined && info.size !== null) item.size = info.size; redraw(); },
        onProgress: (progress) => {
          item.phase = progress.phase || item.phase;
          item.loaded = progress.loaded || 0;
          if (progress.total) item.size = progress.total;
          item.speed = progress.speed || 0;
          redraw();
        }
      }).then((result) => {
        item.state = 'done';
        item.handedOver = !!result?.handedOver;
        item.loaded = item.size || item.loaded;
      }).catch((error) => {
        if (item.controller?.signal.aborted || error?.cancelled || error?.name === 'AbortError' || error?.code === 'ERR_CANCELED') item.state = 'cancelled';
        else { item.state = 'failed'; item.error = getErrorMessage(error, item.kind === 'upload' ? 'The upload failed.' : 'The download failed'); }
      }).finally(() => {
        item.speed = 0;
        if (!alive.current) return;
        bump();
        pump();
        settled.current(item);
      });
    }
    redraw();
  }, [limit, redraw]);

  const add = useCallback((entries) => {
    const state = store.current;
    for (const entry of [].concat(entries)) {
      state.seq += 1;
      state.items.push({ id: state.seq, state: 'queued', loaded: 0, speed: 0, error: '', phase: entry.kind, size: null, ...entry });
    }
    pump();
  }, [pump]);

  const cancel = useCallback((id) => {
    const item = store.current.items.find((entry) => entry.id === id);
    if (!item) return;
    if (item.state === 'running') item.controller?.abort();
    else if (item.state === 'queued') { item.state = 'cancelled'; bump(); }
  }, []);

  const retry = useCallback((id) => {
    const item = store.current.items.find((entry) => entry.id === id);
    if (!item || !['failed', 'cancelled'].includes(item.state)) return;
    item.state = 'queued';
    pump();
  }, [pump]);

  const clear = useCallback(() => {
    store.current.items = store.current.items.filter((item) => ['queued', 'running'].includes(item.state));
    bump();
  }, []);

  return { items: store.current.items, add, cancel, retry, clear };
}
