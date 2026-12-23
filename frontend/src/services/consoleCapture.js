import { API_BASE_URL } from './api';
import { contextHeader } from './portalContext';

// 1.4.2: screenshots and session recordings of the web console.
//
// A "capture source" is registered by the console view:
//   { kind: 'vnc', getCanvas: () => HTMLCanvasElement | null }
//   { kind: 'terminal', term: xterm Terminal }
// VNC frames come straight from the noVNC canvas. The terminal uses the DOM
// renderer, so its visible buffer is painted onto a canvas here.

// theme-fest: Ersatz, falls das Terminal kein Theme hat (die echten Farben kommen aus den --term-* Tokens)
const DEFAULT_THEME = {
  background: '#0b1015', foreground: '#dbe7ee', cursor: '#a9f5ff',
  black: '#1b2730', red: '#e06c75', green: '#7fd38f', yellow: '#e5c07b', blue: '#61afef', magenta: '#c678dd', cyan: '#56b6c2', white: '#dbe7ee',
  brightBlack: '#5c6f7a', brightRed: '#ff7b86', brightGreen: '#98e6a6', brightYellow: '#f2d48f', brightBlue: '#7cc4ff', brightMagenta: '#d896ee', brightCyan: '#74d3de', brightWhite: '#ffffff'
};
const ANSI_KEYS = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'];

// theme-fest: Farben 16 bis 255 sind der feste xterm-256-Farbwürfel (vom Programm im Terminal gewählt)
function paletteColor(index, theme) {
  if (index < 16) return theme[ANSI_KEYS[index]] || DEFAULT_THEME[ANSI_KEYS[index]];
  if (index < 232) {
    const value = index - 16;
    const steps = [0, 95, 135, 175, 215, 255];
    return `rgb(${steps[Math.floor(value / 36) % 6]},${steps[Math.floor(value / 6) % 6]},${steps[value % 6]})`;
  }
  const gray = 8 + (index - 232) * 10;
  return `rgb(${gray},${gray},${gray})`;
}

// 1.5.130: area beside the picture in the theme's terminal background (token --term-bg)
function frameBackground() {
  try { return getComputedStyle(document.body).getPropertyValue('--term-bg').trim() || DEFAULT_THEME.background; } catch (_) { return DEFAULT_THEME.background; }
}

function rgbColor(value) {
  return `rgb(${(value >> 16) & 255},${(value >> 8) & 255},${value & 255})`;
}

function cellColors(cell, theme) {
  let fg = theme.foreground;
  let bg = null;
  if (cell.isFgRGB()) fg = rgbColor(cell.getFgColor());
  else if (cell.isFgPalette()) {
    let index = cell.getFgColor();
    if (cell.isBold() && index < 8) index += 8;
    fg = paletteColor(index, theme);
  }
  if (cell.isBgRGB()) bg = rgbColor(cell.getBgColor());
  else if (cell.isBgPalette()) bg = paletteColor(cell.getBgColor(), theme);
  if (cell.isInverse()) {
    const swappedBg = fg;
    fg = bg || theme.background;
    bg = swappedBg;
  }
  return { fg, bg };
}

/** Paints the visible terminal buffer onto `canvas` (resized as needed). */
export function renderTerminal(term, canvas, { scale = 1, maxWidth = 1920 } = {}) {
  if (!term || !canvas) return false;
  const buffer = term.buffer?.active;
  if (!buffer) return false;
  const theme = { ...DEFAULT_THEME, ...(term.options?.theme || {}) };
  const fontSize = Number(term.options?.fontSize) || 14;
  const fontFamily = term.options?.fontFamily || 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  const cols = term.cols;
  const rows = term.rows;
  const pad = 12;
  const ctx = canvas.getContext('2d');
  ctx.font = `${fontSize}px ${fontFamily}`;
  const charWidth = Math.max(ctx.measureText('M').width, 1);
  const lineHeight = Math.ceil(fontSize * 1.25);
  let factor = scale;
  const naturalWidth = cols * charWidth + pad * 2;
  if (naturalWidth * factor > maxWidth) factor = maxWidth / naturalWidth;
  // Even dimensions keep VP8/VP9 encoders happy.
  const width = Math.max(2, Math.round((naturalWidth * factor) / 2) * 2);
  const height = Math.max(2, Math.round(((rows * lineHeight + pad * 2) * factor) / 2) * 2);
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }

  ctx.setTransform(factor, 0, 0, factor, 0, 0);
  ctx.fillStyle = theme.background;
  ctx.fillRect(0, 0, width / factor, height / factor);
  ctx.textBaseline = 'middle';
  const cell = buffer.getNullCell();
  const top = buffer.viewportY;
  for (let y = 0; y < rows; y += 1) {
    const line = buffer.getLine(top + y);
    if (!line) continue;
    const py = pad + y * lineHeight;
    for (let x = 0; x < cols; x += 1) {
      if (!line.getCell(x, cell)) continue;
      const cellWidth = cell.getWidth();
      if (cellWidth === 0) continue;
      const px = pad + x * charWidth;
      const { fg, bg } = cellColors(cell, theme);
      if (bg) { ctx.fillStyle = bg; ctx.fillRect(px, py, charWidth * cellWidth + 0.5, lineHeight); }
      const chars = cell.getChars();
      if (!chars || chars === ' ' || cell.isInvisible()) continue;
      ctx.font = `${cell.isItalic() ? 'italic ' : ''}${cell.isBold() ? '700 ' : ''}${fontSize}px ${fontFamily}`;
      ctx.globalAlpha = cell.isDim() ? 0.6 : 1;
      ctx.fillStyle = fg;
      ctx.fillText(chars, px, py + lineHeight / 2);
      if (cell.isUnderline()) ctx.fillRect(px, py + lineHeight - 2, charWidth * cellWidth, 1);
      ctx.globalAlpha = 1;
    }
  }
  // Cursor (only when the live screen is shown, not while scrolled back).
  if (buffer.viewportY === buffer.baseY) {
    const cx = pad + buffer.cursorX * charWidth;
    const cy = pad + buffer.cursorY * lineHeight;
    ctx.globalAlpha = 0.75;
    ctx.fillStyle = theme.cursor || theme.foreground;
    ctx.fillRect(cx, cy, charWidth, lineHeight);
    ctx.globalAlpha = 1;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return true;
}

function sourceCanvas(source, scratch, options) {
  if (!source) return null;
  if (source.kind === 'vnc') {
    const canvas = source.getCanvas?.();
    return canvas && canvas.width > 0 && canvas.height > 0 ? canvas : null;
  }
  if (source.kind === 'terminal' && source.term) {
    return renderTerminal(source.term, scratch, options) ? scratch : null;
  }
  return null;
}

function stamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export function safeFileBase(name) {
  return String(name || 'console').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'console';
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Saves a PNG of the current console screen. Resolves false when nothing is visible. */
export async function takeScreenshot(source, name) {
  const scratch = document.createElement('canvas');
  const canvas = sourceCanvas(source, scratch, { scale: Math.min(window.devicePixelRatio || 1, 2) * 1.5, maxWidth: 3840 });
  if (!canvas) return false;
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return false;
  downloadBlob(blob, `${safeFileBase(name)}-${stamp()}.png`);
  return true;
}

export function recordingSupported() {
  return typeof window !== 'undefined' && typeof window.MediaRecorder === 'function'
    && typeof HTMLCanvasElement !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function';
}

// 1.4.28: the browser always records WebM – MP4 recording crashes some
// Chrome/Edge versions (STATUS_BREAKPOINT). The server converts finished
// recordings to MP4 (H.264) for native playback on every device.
function pickMimeType() {
  const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  return candidates.find((type) => { try { return window.MediaRecorder.isTypeSupported(type); } catch (_) { return false; } }) || '';
}

const RECORD_FPS = 10;
const CHUNK_MS = 3000;
export const MAX_RECORDING_MS = 2 * 60 * 60 * 1000;

/**
 * Records the console into a fixed-size canvas and uploads WebM chunks while
 * recording. `api` provides start/upload/finish calls; `getSource` returns the
 * current capture source (it may change on reconnect – recording continues).
 */
export function createConsoleRecorder({ getSource, api, resourceId, onStateChange }) {
  let recorder = null;
  let recordingId = null;
  let startedAt = 0;
  let seq = 0;
  let renderTimer = null;
  let maxTimer = null;
  let queue = Promise.resolve();
  let failed = null;
  let stopping = null;
  // 1.4.20: pause/resume and cancel. activeMs counts recorded time only.
  let activeMs = 0;
  let resumedAt = 0;
  let paused = false;
  let cancelled = false;
  let heartbeatTimer = null;
  const elapsed = () => activeMs + (paused || !resumedAt ? 0 : Date.now() - resumedAt);
  const armMaxTimer = () => {
    clearTimeout(maxTimer);
    maxTimer = setTimeout(() => { stop(); }, Math.max(1000, MAX_RECORDING_MS - elapsed()));
  };
  const canvas = document.createElement('canvas');
  const scratch = document.createElement('canvas');
  const ctx = canvas.getContext('2d');

  const emit = (state) => { try { onStateChange?.(state); } catch (_) { /* noop */ } };

  const drawFrame = () => {
    let frame = null;
    try { frame = sourceCanvas(getSource(), scratch, { scale: 1, maxWidth: 1920 }); } catch (_) { frame = null; }
    // 1.4.21: without a picture (reconnect) the last frame stays instead of black.
    if (!frame) return;
    ctx.fillStyle = frameBackground();
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const ratio = Math.min(canvas.width / frame.width, canvas.height / frame.height);
    const w = Math.round(frame.width * ratio);
    const h = Math.round(frame.height * ratio);
    try { ctx.drawImage(frame, Math.round((canvas.width - w) / 2), Math.round((canvas.height - h) / 2), w, h); } catch (_) { /* keep the last frame */ }
  };

  const sizeCanvas = () => {
    const frame = sourceCanvas(getSource(), scratch, { scale: 1, maxWidth: 1920 });
    let width = frame?.width || 1280;
    let height = frame?.height || 720;
    const factor = Math.min(1, 1920 / width, 1080 / height);
    width = Math.max(320, Math.round((width * factor) / 2) * 2);
    height = Math.max(240, Math.round((height * factor) / 2) * 2);
    canvas.width = width;
    canvas.height = height;
  };

  const upload = (blob) => {
    if (cancelled || !blob || !blob.size || !recordingId) return;
    const id = recordingId;
    const number = seq;
    seq += 1;
    queue = queue.then(async () => {
      if (failed || cancelled) return;
      // 1.4.23: network hiccups (proxy, Cloudflare, reconnects) no longer end
      // the recording – chunks are retried for up to ~2 minutes. Only a clear
      // rejection by the server stops it, with the reason shown to the user.
      let lastError = null;
      for (let attempt = 0; attempt < 30; attempt += 1) {
        if (cancelled) return;
        try { await api.uploadRecordingChunk(id, number, blob); return; } catch (err) {
          lastError = err;
          const status = err?.response?.status;
          console.warn(`[recording] chunk ${number} upload failed (attempt ${attempt + 1})`, status || '', err?.response?.data?.message || err?.message || err);
          if (status && status !== 408 && status !== 429 && status < 500) break;
          // eslint-disable-next-line no-await-in-loop
          await new Promise((resolve) => setTimeout(resolve, Math.min(5000, 700 * (attempt + 1))));
        }
      }
      failed = lastError || new Error('upload failed');
      emit({ state: 'error', error: failed });
      stop();
    });
  };

  async function start() {
    if (recorder) return;
    if (!recordingSupported()) throw new Error('unsupported');
    const mimeType = pickMimeType();
    const videoBits = 2500000;
    sizeCanvas();
    drawFrame();
    const response = await api.startRecording({ resourceId, kind: getSource()?.kind === 'vnc' ? 'vnc' : 'terminal', mime: mimeType || 'video/webm' });
    recordingId = response.data?.recording?.id;
    if (!recordingId) throw new Error('no recording id');
    seq = 0;
    failed = null;
    stopping = null;
    activeMs = 0;
    paused = false;
    cancelled = false;
    const stream = canvas.captureStream(RECORD_FPS);
    recorder = new window.MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: videoBits });
    recorder.ondataavailable = (event) => upload(event.data);
    renderTimer = setInterval(drawFrame, Math.round(1000 / RECORD_FPS));
    startedAt = Date.now();
    resumedAt = startedAt;
    recorder.start(CHUNK_MS);
    armMaxTimer();
    emit({ state: 'recording', startedAt, id: recordingId, elapsed: 0 });
  }

  function stop() {
    if (stopping) return stopping;
    if (!recorder) return Promise.resolve(null);
    const active = recorder;
    const id = recordingId;
    const duration = elapsed();
    paused = false;
    emit({ state: 'saving' });
    stopping = new Promise((resolve) => {
      active.onstop = async () => {
        clearInterval(renderTimer);
        clearTimeout(maxTimer);
        clearInterval(heartbeatTimer);
        try { active.stream?.getTracks?.().forEach((track) => track.stop()); } catch (_) { /* noop */ }
        await queue.catch(() => {});
        let result = null;
        try { result = (await api.finishRecording(id, duration)).data?.recording || null; } catch (_) { result = null; }
        recorder = null;
        recordingId = null;
        emit(failed ? { state: 'error', error: failed, recording: result } : { state: 'idle', recording: result });
        resolve(result);
      };
      try { active.stop(); } catch (_) { active.onstop(); }
    });
    return stopping;
  }

  function pause() {
    if (!recorder || paused || stopping || recorder.state !== 'recording') return false;
    activeMs = elapsed();
    paused = true;
    try { recorder.requestData(); } catch (_) { /* noop */ }
    try { recorder.pause(); } catch (_) { /* noop */ }
    clearInterval(renderTimer);
    clearTimeout(maxTimer);
    // No chunks are uploaded while paused – keep the recording alive on the server.
    const id = recordingId;
    heartbeatTimer = setInterval(() => { api.heartbeatRecording?.(id).catch(() => {}); }, 30000);
    emit({ state: 'paused', elapsed: activeMs });
    return true;
  }

  function resume() {
    if (!recorder || !paused || stopping) return false;
    paused = false;
    clearInterval(heartbeatTimer);
    resumedAt = Date.now();
    drawFrame();
    renderTimer = setInterval(drawFrame, Math.round(1000 / RECORD_FPS));
    try { recorder.resume(); } catch (_) { /* noop */ }
    armMaxTimer();
    emit({ state: 'recording', startedAt, id: recordingId, elapsed: activeMs });
    return true;
  }

  /** Discards the recording: nothing more is uploaded and the stored part is deleted. */
  async function cancel() {
    if (!recorder || stopping || cancelled) return;
    const active = recorder;
    const id = recordingId;
    cancelled = true;
    paused = false;
    emit({ state: 'cancelling' });
    clearInterval(renderTimer);
    clearTimeout(maxTimer);
    clearInterval(heartbeatTimer);
    await new Promise((resolve) => {
      active.onstop = () => resolve();
      try { active.stop(); } catch (_) { resolve(); }
    });
    try { active.stream?.getTracks?.().forEach((track) => track.stop()); } catch (_) { /* noop */ }
    await queue.catch(() => {});
    try { await api.deleteRecording(id); } catch (_) { /* cleanup removes unfinished leftovers later */ }
    recorder = null;
    recordingId = null;
    emit({ state: 'idle', recording: null, cancelled: true });
  }

  /** Best effort when the tab closes: mark the recording finished. */
  function abandon() {
    if (!recordingId || cancelled) return;
    const duration = elapsed();
    try { recorder?.stop(); } catch (_) { /* noop */ }
    try {
      fetch(`${API_BASE_URL}/user/recordings/${recordingId}/finish`, {
        method: 'POST', keepalive: true, credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Portal-Request': '1', 'X-Portal-Context': contextHeader() },
        body: JSON.stringify({ durationMs: duration })
      }).catch(() => {});
    } catch (_) { /* noop */ }
    clearInterval(renderTimer);
    clearTimeout(maxTimer);
    clearInterval(heartbeatTimer);
  }

  return { start, stop, pause, resume, cancel, abandon, elapsed, isRecording: () => !!recorder, isPaused: () => paused, currentId: () => recordingId };
}
