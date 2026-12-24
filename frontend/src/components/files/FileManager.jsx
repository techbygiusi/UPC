import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import SegmentBar from '../SegmentBar';
import '../../styles/file-manager.css';
import { getErrorMessage } from '../../services/api';
import { formatSpeed } from '../../services/fileTransfer';
import { portalConfirm } from '../../services/confirm';
import DangerConfirm from '../DangerConfirm';
import CodeEditor from './CodeEditor';
import { renderMarkdown } from './markdown';
import useTransfers, { downloadTask } from './useTransfers';

const PdfView = React.lazy(() => import('./PdfView'));
import {
  ArrowLeftIcon, CheckIcon, ChevronRightIcon, CloseIcon, CopyIcon, DownloadIcon, EditIcon, FileIcon, FolderIcon, HomeIcon, ImageIcon, MenuIcon,
  RefreshIcon, SearchIcon, TrashIcon, UploadIcon
} from '../Icons';

/**
 * 1.5.3: the file explorer of the portal (list and grid, multi selection, keyboard,
 * context menu, drag and drop, search, editor, preview, transfer bar).
 *
 * It is the same component for the classic page and for a desktop window, and it only
 * talks to a `source` (see appFileSource.js), so containers and VMs can use it as well.
 */

const ROW = 36;
const CELL_W = 112; // at least this wide; the columns share the full width
const CELL_H = 116;
const CELL_GAP = 8;
const IMAGE = /\.(png|jpe?g|gif|webp|bmp|ico|avif)$/i;
const ARCHIVE = /\.(zip|tar|gz|tgz|bz2|xz|7z|rar|zst|jar|war)$/i;
const MEDIA = /\.(mp3|mp4|mkv|mov|avi|wav|flac|ogg|webm)$/i;
// 1.5.139: files the panel shows without a download. Text of every kind opens in the
// editor anyway (the server only refuses binary files); these get a view of their own.
const PDF = /\.pdf$/i;
const AUDIO = /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac)$/i;
const VIDEO = /\.(mp4|m4v|webm|ogv|mov)$/i;
const MARKDOWN = /\.(md|markdown|mdown|mkd)$/i;
const SVG = /\.svg$/i;
const MAX_PREVIEW_BYTES = 25 * 1024 * 1024; // the server allows the same
const MEDIA_TYPES = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', mov: 'video/quicktime', pdf: 'application/pdf' };
const previewKind = (name) => (PDF.test(name) ? 'pdf' : AUDIO.test(name) ? 'audio' : VIDEO.test(name) ? 'video' : '');
const hasRendered = (name) => MARKDOWN.test(name) || SVG.test(name);

// The preview is fetched once and kept as a blob: a ticket is good for one request, and
// players and PDF pages ask several times.
async function fetchPreview(url, name) {
  const response = await fetch(url, { credentials: 'same-origin' });
  if (!response.ok) {
    let message = '';
    try { message = (await response.json())?.message || ''; } catch (_) { /* not JSON */ }
    throw new Error(message || 'This file cannot be shown as a preview');
  }
  const blob = await response.blob();
  const type = MEDIA_TYPES[String(name).split('.').pop().toLowerCase()];
  return type && blob.type !== type ? new Blob([blob], { type }) : blob;
}
const join = (folder, name) => (folder ? `${folder}/${name}` : name);
const parentOf = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const baseOf = (path) => path.slice(path.lastIndexOf('/') + 1);

function formatSize(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value)) return '';
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = value / 1024;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit += 1; }
  return `${size >= 100 ? Math.round(size) : size.toFixed(1)} ${units[unit]}`;
}

function formatDate(value, language) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(language === 'de' ? 'de-DE' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function formatMode(mode) {
  if (!mode) return '';
  const digits = mode.slice(-3).split('').map(Number);
  return digits.map((digit) => `${digit & 4 ? 'r' : '-'}${digit & 2 ? 'w' : '-'}${digit & 1 ? 'x' : '-'}`).join('');
}

function formatEta(seconds, tx) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return tx(`${Math.ceil(seconds)} s left`, `noch ${Math.ceil(seconds)} s`);
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return tx(`${minutes} min left`, `noch ${minutes} min`);
  return tx(`${Math.floor(minutes / 60)} h ${minutes % 60} min left`, `noch ${Math.floor(minutes / 60)} h ${minutes % 60} min`);
}

const kindOf = (entry) => (entry.type === 'dir' ? 'folder' : IMAGE.test(entry.name) ? 'image' : ARCHIVE.test(entry.name) ? 'archive' : MEDIA.test(entry.name) ? 'media' : 'file');

// An icon per kind of file (generic shapes, no product logos). The grid adds the extension.
function TypeIcon({ entry, size = 18, badge = false }) {
  const kind = kindOf(entry);
  const extension = entry.type === 'file' && entry.name.includes('.') ? entry.name.split('.').pop().slice(0, 4).toUpperCase() : '';
  return (
    <span className={`fm-type fm-type-${kind}`} aria-hidden="true">
      {kind === 'folder' ? <FolderIcon size={size} /> : kind === 'image' ? <ImageIcon size={size} /> : <FileIcon size={size} />}
      {badge && extension && kind !== 'image' ? <span className="fm-type-badge">{extension}</span> : null}
    </span>
  );
}

function readStore(key, fallback) {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (_) { return fallback; }
}
function writeStore(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* private mode */ }
}

// Files and folders dropped from the computer, with their path inside the dropped folder.
async function collectDropped(dataTransfer) {
  const items = Array.from(dataTransfer.items || []).map((item) => (item.webkitGetAsEntry ? item.webkitGetAsEntry() : null)).filter(Boolean);
  if (!items.length) return Array.from(dataTransfer.files || []).map((file) => ({ file, rel: file.name }));
  const out = [];
  const walk = async (entry, prefix) => {
    if (out.length > 5000) return;
    if (entry.isFile) {
      const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
      out.push({ file, rel: prefix + entry.name });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
        if (!batch.length) break;
        for (const child of batch) await walk(child, `${prefix}${entry.name}/`);
      }
      out.push({ dir: prefix + entry.name });
    }
  };
  for (const entry of items) await walk(entry, '');
  return out;
}

// 1.5.124: the box to tick entries. The row itself is the option for screen readers (aria-selected).
function CheckBox({ state }) {
  return <span className={`fm-box ${state ? 'is-on' : ''} ${state === 'mixed' ? 'is-mixed' : ''}`} aria-hidden="true">{state === true ? <CheckIcon size={13} strokeWidth={3} /> : null}</span>;
}

// The English text of the backend (the API client translates `message` for display).
const rawMessage = (error) => String(error?.response?.data?.rawMessage || error?.response?.data?.message || error?.message || '');

export default function FileManager({ source, language = 'en', embedded = false, onTitle = null, toolbarExtra = null }) {
  const de = language === 'de';
  const tx = useCallback((en, german) => (de ? german : en), [de]);
  const storeKey = `portal-files:${source.key}`;

  const [folder, setFolder] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [view, setView] = useState(() => readStore('portal-files-view', 'list'));
  const [sort, setSort] = useState(() => readStore('portal-files-sort', { key: 'name', dir: 1 }));
  const [filter, setFilter] = useState('');
  const [deep, setDeep] = useState(false);
  const [found, setFound] = useState(null); // result of a recursive search
  const [selected, setSelected] = useState(() => new Set());
  const [cursor, setCursor] = useState('');
  const [renaming, setRenaming] = useState('');
  const [creating, setCreating] = useState(''); // 'folder' | 'file'
  const [nameValue, setNameValue] = useState('');
  const [toDelete, setToDelete] = useState(null);
  const [clipboard, setClipboard] = useState(null);
  const [menu, setMenu] = useState(null);
  const [panel, setPanel] = useState(null); // editor or preview
  const openTurn = useRef(0); // 1.5.139: a preview that arrives after another file was opened is dropped
  const blobUrl = panel?.url && panel.url.startsWith('blob:') ? panel.url : '';
  useEffect(() => (blobUrl ? () => URL.revokeObjectURL(blobUrl) : undefined), [blobUrl]);
  const markdownHtml = useMemo(() => (panel?.kind === 'text' && panel.view === 'preview' && MARKDOWN.test(panel.name) ? renderMarkdown(panel.content) : ''), [panel?.kind, panel?.view, panel?.name, panel?.content]);
  const [pathEdit, setPathEdit] = useState(null);
  const [places, setPlaces] = useState(() => readStore(storeKey, { favorites: [], recent: [] }));
  const [sidebar, setSidebar] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dropKey, setDropKey] = useState('');
  const [width, setWidth] = useState(1000);
  const [scroll, setScroll] = useState({ top: 0, height: 600 });

  const rootRef = useRef(null);
  const listRef = useRef(null);
  const fileInput = useRef(null);
  const folderInput = useRef(null);
  const cache = useRef(new Map());
  const seq = useRef(0);
  const history = useRef({ stack: [''], index: 0 });
  const anchor = useRef('');
  const touch = useRef(false); // the last pointer was a finger
  const picking = useRef(false); // the selection was started with a box, so taps add to it
  const dragDepth = useRef(0);
  const folderNow = useRef('');
  const refreshTimer = useRef(0);
  folderNow.current = folder;

  /* ------------------------------------------------------------- loading */

  const load = useCallback(async (target, { fresh = false, push = true } = {}) => {
    const mine = ++seq.current;
    const cached = cache.current.get(target);
    if (cached) { setData(cached); setFolder(target); }
    setLoading(true);
    setError('');
    try {
      const result = await source.list(target, fresh);
      if (mine !== seq.current) return;
      cache.current.set(target, result);
      setData(result);
      setFolder(target);
      if (push) {
        const nav = history.current;
        if (nav.stack[nav.index] !== target) { nav.stack = [...nav.stack.slice(0, nav.index + 1), target]; nav.index = nav.stack.length - 1; }
      }
      if (target) setPlaces((current) => ({ ...current, recent: [target, ...current.recent.filter((item) => item !== target)].slice(0, 8) }));
    } catch (err) {
      if (mine !== seq.current) return;
      setError(getErrorMessage(err, 'The folder could not be read'));
      if (!cached && !data) setData(null);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  useEffect(() => { cache.current.clear(); history.current = { stack: [''], index: 0 }; load('', { push: false }); }, [load]);
  useEffect(() => { writeStore(storeKey, places); }, [places, storeKey]);
  useEffect(() => { writeStore('portal-files-view', view); }, [view]);
  useEffect(() => { writeStore('portal-files-sort', sort); }, [sort]);
  useEffect(() => { setFilter(''); setFound(null); setDeep(false); setSelected(new Set()); setCursor(''); setRenaming(''); setCreating(''); setToDelete(null); if (listRef.current) listRef.current.scrollTop = 0; }, [folder]);
  useEffect(() => { if (data?.app?.name && onTitle) onTitle(data.app.name); }, [data, onTitle]);
  useEffect(() => { if (!notice) return undefined; const timer = setTimeout(() => setNotice(''), 4500); return () => clearTimeout(timer); }, [notice]);

  const refresh = useCallback(() => { cache.current.delete(folderNow.current); return load(folderNow.current, { fresh: true, push: false }); }, [load]);
  // Several finished transfers in a row cause one reload.
  const refreshSoon = useCallback(() => { clearTimeout(refreshTimer.current); refreshTimer.current = setTimeout(refresh, 400); }, [refresh]);
  useEffect(() => () => clearTimeout(refreshTimer.current), []);

  const transfers = useTransfers({ limit: 2, onSettled: (item) => { if (item.kind === 'upload' && item.state === 'done') { cache.current.clear(); refreshSoon(); } } });

  const go = useCallback(async (target) => {
    if (panel?.dirty && !(await portalConfirm(tx('Discard the unsaved changes?', 'Ungespeicherte Änderungen verwerfen?'), { confirmLabel: tx('Discard', 'Verwerfen'), danger: true }))) return;
    setPanel(null);
    load(target);
  }, [load, panel, tx]);
  const step = (delta) => {
    const nav = history.current;
    const next = nav.index + delta;
    if (next < 0 || next >= nav.stack.length) return;
    nav.index = next;
    setPanel(null);
    load(nav.stack[next], { push: false });
  };

  /* ------------------------------------------------------- rows and view */

  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      setWidth(el.clientWidth);
      if (listRef.current) setScroll({ top: listRef.current.scrollTop, height: listRef.current.clientHeight });
    });
    observer.observe(el);
    if (listRef.current) observer.observe(listRef.current);
    return () => observer.disconnect();
  }, [data === null]);

  const searching = found !== null;
  const rows = useMemo(() => {
    const base = searching ? found.entries.map((entry) => ({ ...entry, key: entry.path })) : (data?.entries || []).map((entry) => ({ ...entry, key: entry.name }));
    const needle = filter.trim().toLowerCase();
    const list = !searching && needle ? base.filter((entry) => entry.name.toLowerCase().includes(needle)) : base;
    const value = (entry) => (sort.key === 'size' ? (entry.size ?? -1) : sort.key === 'modified' ? (entry.modified || '') : sort.key === 'mode' ? (entry.mode || '') : entry.name.toLowerCase());
    return [...list].sort((a, b) => {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
      const left = value(a);
      const right = value(b);
      const order = typeof left === 'number' ? left - right : String(left).localeCompare(String(right), undefined, { numeric: true });
      return (order || a.name.localeCompare(b.name, undefined, { numeric: true })) * sort.dir;
    });
  }, [data, found, searching, filter, sort]);

  // 1.5.4: servers. Windows packs folders as zip; SFTP cannot copy on the server.
  const archiveFormat = data?.capabilities?.archiveFormat || 'tar.gz';
  const canCopy = data?.capabilities?.copy !== false;
  const wayLabel = data?.kind === 'vm' || data?.kind === 'windows'
    ? { text: tx('QEMU Guest Agent', 'QEMU Guest Agent'), title: data?.kind === 'windows' ? tx('Windows VM: the file actions run with PowerShell in the VM.', 'Windows-VM: Die Dateiaktionen laufen mit PowerShell in der VM.') : tx('Linux VM: the file actions run in the VM through the guest agent.', 'Linux-VM: Die Dateiaktionen laufen über den Guest Agent in der VM.') }
    : data?.kind === 'sftp'
      ? { text: 'SFTP', title: tx('The QEMU Guest Agent is not running in the VM; the file manager uses the stored SSH login.', 'Der QEMU Guest Agent läuft nicht in der VM; die Dateiverwaltung nutzt die hinterlegte SSH-Anmeldung.') }
      : null;
  const narrow = width < 760;
  const tiny = width < 520;
  const grid = view === 'grid' && !searching;
  const listWidth = listRef.current?.clientWidth || width;
  const columns = grid ? Math.max(1, Math.floor((listWidth - 16 + CELL_GAP) / (CELL_W + CELL_GAP))) : 1;
  const rowHeight = grid ? CELL_H + CELL_GAP : ROW;
  const lineCount = Math.ceil(rows.length / columns);
  const first = Math.max(0, Math.floor(scroll.top / rowHeight) - 6);
  const last = Math.min(lineCount, Math.ceil((scroll.top + scroll.height) / rowHeight) + 6);
  const visible = rows.slice(first * columns, last * columns);
  const fullPath = useCallback((key) => join(folder, key), [folder]);
  // Only what is visible counts: a filter must not leave hidden entries in an action.
  const selectedRows = rows.filter((entry) => selected.has(entry.key));
  const selectedKeys = selectedRows.map((entry) => entry.key);
  const allState = selectedRows.length ? (selectedRows.length === rows.length ? true : 'mixed') : false;
  const totalSize = (data?.entries || []).reduce((sum, entry) => sum + (entry.type === 'file' ? Number(entry.size) || 0 : 0), 0);

  const reveal = (key) => {
    const index = rows.findIndex((entry) => entry.key === key);
    const el = listRef.current;
    if (index < 0 || !el) return;
    const top = Math.floor(index / columns) * rowHeight;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + rowHeight > el.scrollTop + el.clientHeight) el.scrollTop = top + rowHeight - el.clientHeight;
  };

  /* -------------------------------------------------------------- actions */

  const fail = (err, fallback) => setError(getErrorMessage(err, fallback));
  const run = async (key, task, done = '') => {
    setBusy(key);
    setError('');
    try { await task(); if (done) setNotice(done); return true; }
    catch (err) { fail(err, 'The file operation failed'); return false; }
    finally { setBusy(''); }
  };

  const openFile = async (entry) => {
    const path = fullPath(entry.key);
    if (panel?.dirty && panel.path !== path && !(await portalConfirm(tx('Discard the unsaved changes?', 'Ungespeicherte Änderungen verwerfen?'), { confirmLabel: tx('Discard', 'Verwerfen'), danger: true }))) return;
    if (IMAGE.test(entry.name) && data?.capabilities?.preview) {
      setPanel({ kind: 'image', path, name: entry.name, loading: true });
      try { const ticket = await source.ticket([path], { inline: true }); setPanel({ kind: 'image', path, name: entry.name, url: ticket.url, size: entry.size }); }
      catch (err) { setPanel({ kind: 'binary', path, name: entry.name, size: entry.size, reason: getErrorMessage(err, 'This file cannot be shown as a preview') }); }
      return;
    }
    const kind = previewKind(entry.name);
    if (kind && data?.capabilities?.preview) {
      const turn = openTurn.current + 1;
      openTurn.current = turn;
      if (Number(entry.size) > MAX_PREVIEW_BYTES) {
        setPanel({ kind: 'binary', path, name: entry.name, size: entry.size, reason: tx('The file is too large for a preview (max 25 MB). Download it instead.', 'Die Datei ist zu groß für eine Vorschau (höchstens 25 MB). Lade sie stattdessen herunter.') });
        return;
      }
      setPanel({ kind, path, name: entry.name, loading: true });
      try {
        const ticket = await source.ticket([path], { inline: true });
        const blob = await fetchPreview(ticket.url, entry.name);
        if (openTurn.current !== turn) return;
        if (kind === 'pdf') setPanel({ kind, path, name: entry.name, size: entry.size, data: await blob.arrayBuffer() });
        else setPanel({ kind, path, name: entry.name, size: entry.size, url: URL.createObjectURL(blob) });
      } catch (err) {
        if (openTurn.current === turn) setPanel({ kind: 'binary', path, name: entry.name, size: entry.size, reason: getErrorMessage(err, 'This file cannot be shown as a preview') });
      }
      return;
    }
    openTurn.current += 1;
    setPanel({ kind: 'text', path, name: entry.name, loading: true });
    try {
      const file = await source.read(path);
      setPanel({ kind: 'text', path, name: entry.name, content: file.content, original: file.content, version: file.version || '', dirty: false, view: hasRendered(entry.name) ? 'preview' : 'edit' });
    } catch (err) {
      const message = rawMessage(err);
      if (/too large to edit/i.test(message)) {
        try {
          const tail = await source.read(path, 65536);
          setPanel({ kind: 'tail', path, name: entry.name, content: tail.content, size: tail.size, tail: tail.tail || 65536, truncated: tail.truncated });
        } catch (tailError) {
          setPanel({ kind: 'binary', path, name: entry.name, size: entry.size, reason: getErrorMessage(tailError, 'The file could not be read') });
        }
      } else if (/binary file/i.test(message)) {
        setPanel({ kind: 'binary', path, name: entry.name, size: entry.size, reason: tx('This is a binary file. It can be downloaded, not edited.', 'Das ist eine Binärdatei. Sie lässt sich herunterladen, nicht bearbeiten.') });
      } else {
        setPanel(null);
        fail(err, 'The file could not be read');
      }
    }
  };

  const loadMoreTail = async () => {
    if (!panel || panel.kind !== 'tail') return;
    const size = Math.min(panel.tail * 2, 262144);
    setPanel((current) => ({ ...current, more: true }));
    try {
      const tail = await source.read(panel.path, size);
      setPanel((current) => (current && current.path === panel.path ? { ...current, content: tail.content, size: tail.size, tail: size, truncated: tail.truncated, more: false } : current));
    } catch (err) { fail(err, 'The file could not be read'); setPanel((current) => (current ? { ...current, more: false } : current)); }
  };

  const open = (entry) => (entry.type === 'dir' ? go(fullPath(entry.key)) : openFile(entry));

  const save = async () => {
    if (!panel || panel.kind !== 'text' || !panel.dirty || busy === 'save') return;
    const current = panel;
    setBusy('save');
    setError('');
    try {
      let result;
      try { result = await source.save(current.path, current.content, current.version); }
      catch (err) {
        if (err?.response?.status !== 409 || !current.version) throw err;
        if (!(await portalConfirm(tx('The file was changed in the meantime. Overwrite it with your version?', 'Die Datei wurde inzwischen geändert. Mit deiner Version überschreiben?'), { confirmLabel: tx('Overwrite', 'Überschreiben'), danger: true }))) return;
        result = await source.save(current.path, current.content, '');
      }
      setPanel((now) => (now && now.path === current.path ? { ...now, original: current.content, version: result?.version || '', dirty: now.content !== current.content } : now));
      setNotice(tx('File saved.', 'Datei gespeichert.'));
      cache.current.delete(parentOf(current.path));
      if (parentOf(current.path) === folderNow.current) refreshSoon();
    } catch (err) { fail(err, 'The file could not be written'); }
    finally { setBusy(''); }
  };

  const closePanel = async () => {
    if (panel?.dirty && !(await portalConfirm(tx('Discard the unsaved changes?', 'Ungespeicherte Änderungen verwerfen?'), { confirmLabel: tx('Discard', 'Verwerfen'), danger: true }))) return;
    setPanel(null);
  };

  const download = (keys) => {
    const paths = keys.map(fullPath);
    if (!paths.length) return;
    const single = paths.length === 1 ? rows.find((entry) => entry.key === keys[0]) : null;
    // Entries of a search can sit in different folders: one download each.
    const groups = searching ? paths.map((path) => [path]) : [paths];
    transfers.add(groups.map((group) => ({
      kind: 'download',
      name: group.length === 1 ? baseOf(group[0]) : tx(`${group.length} entries`, `${group.length} Einträge`),
      size: single && single.type === 'file' ? single.size : null,
      run: downloadTask(source, group, archiveFormat)
    })));
  };

  const upload = async (list) => {
    const files = list.filter((item) => item.file);
    const target = folderNow.current;
    const folders = new Set();
    for (const item of list) {
      const dir = item.dir || parentOf(item.rel);
      for (let path = dir; path; path = parentOf(path)) folders.add(path);
    }
    if (folders.size) {
      setBusy('mkdir');
      for (const path of [...folders].sort((a, b) => a.split('/').length - b.split('/').length)) {
        try { await source.mkdir(join(target, parentOf(path)), baseOf(path)); }
        catch (err) { if (!/already exists/i.test(rawMessage(err))) { setBusy(''); fail(err, 'The folder could not be created'); return; } }
      }
      setBusy('');
      cache.current.clear();
      refreshSoon();
    }
    const limit = data?.limits?.uploadBytes || 0;
    const tooLarge = limit ? files.filter((item) => item.file.size > limit) : [];
    if (tooLarge.length) setError(tx(`Too large, at most ${formatSize(limit)}: ${tooLarge.slice(0, 3).map((item) => item.file.name).join(', ')}`, `Zu groß, höchstens ${formatSize(limit)}: ${tooLarge.slice(0, 3).map((item) => item.file.name).join(', ')}`));
    transfers.add(files.filter((item) => !tooLarge.includes(item)).map((item) => ({
      kind: 'upload',
      name: item.rel,
      size: item.file.size,
      run: ({ onProgress, signal }) => source.upload(join(target, parentOf(item.rel)), item.file, { onProgress, signal })
    })));
  };

  const pickedFiles = (event) => {
    const list = Array.from(event.target.files || []).map((file) => ({ file, rel: file.webkitRelativePath || file.name }));
    event.target.value = '';
    if (list.length) upload(list);
  };

  const batch = async (action, paths, target = '') => {
    if (!paths.length) return;
    setBusy(action);
    setError('');
    try {
      const result = await source.batch(action, paths, target);
      const failed = result.failed || [];
      cache.current.clear();
      if (panel && action !== 'copy' && paths.some((path) => panel.path === path || panel.path.startsWith(`${path}/`))) setPanel(null);
      if (failed.length) {
        const exists = failed.filter((item) => item.reason === 'exists').length;
        const names = failed.slice(0, 3).map((item) => baseOf(item.path)).join(', ');
        setError(exists === failed.length
          ? tx(`Already there, skipped: ${names}${failed.length > 3 ? ` (+${failed.length - 3})` : ''}`, `Bereits vorhanden, übersprungen: ${names}${failed.length > 3 ? ` (+${failed.length - 3})` : ''}`)
          : tx(`Not possible for: ${names}${failed.length > 3 ? ` (+${failed.length - 3})` : ''}`, `Nicht möglich bei: ${names}${failed.length > 3 ? ` (+${failed.length - 3})` : ''}`));
      }
      const count = (result.done || []).length;
      if (count) setNotice(action === 'delete' ? tx(`${count} deleted.`, `${count} gelöscht.`) : action === 'move' ? tx(`${count} moved.`, `${count} verschoben.`) : tx(`${count} copied.`, `${count} kopiert.`));
      setSelected(new Set());
      await refresh();
    } catch (err) { fail(err, 'The entries could not be changed'); }
    finally { setBusy(''); }
  };

  const paste = () => {
    if (!clipboard || !clipboard.paths.length) return;
    batch(clipboard.mode === 'cut' ? 'move' : 'copy', clipboard.paths, folder);
    if (clipboard.mode === 'cut') setClipboard(null);
  };

  const startRename = (key) => { setCreating(''); setRenaming(key); setNameValue(rows.find((entry) => entry.key === key)?.name || ''); };
  const startCreate = (kind) => { setRenaming(''); setCreating(kind); setNameValue(''); if (listRef.current) listRef.current.scrollTop = 0; };
  const commitName = async () => {
    const name = nameValue.trim();
    const wasRenaming = renaming;
    const kind = creating;
    setRenaming('');
    setCreating('');
    if (!name) return;
    if (wasRenaming) {
      const entry = rows.find((item) => item.key === wasRenaming);
      if (!entry || entry.name === name) return;
      if (await run('rename', () => source.rename(fullPath(wasRenaming), name), tx('Renamed.', 'Umbenannt.'))) { cache.current.clear(); if (panel?.path === fullPath(wasRenaming)) setPanel(null); await refresh(); }
    } else if (kind === 'folder') {
      if (await run('create', () => source.mkdir(folder, name), tx('Folder created.', 'Ordner erstellt.'))) await refresh();
    } else if (kind === 'file') {
      if ((data?.entries || []).some((entry) => entry.name === name)) { setError(tx('An entry with this name already exists', 'Ein Eintrag mit diesem Namen existiert bereits')); return; }
      if (await run('create', () => source.save(join(folder, name), '', ''), tx('File created.', 'Datei erstellt.'))) { await refresh(); openFile({ key: name, name, type: 'file', size: 0 }); }
    }
  };

  const submitSearch = async () => {
    const term = filter.trim();
    if (term.length < 2) { setError(tx('Enter at least two characters to search', 'Gib mindestens zwei Zeichen für die Suche ein')); return; }
    setBusy('search');
    setError('');
    try { setFound(await source.search(folder, term)); setSelected(new Set()); if (listRef.current) listRef.current.scrollTop = 0; }
    catch (err) { fail(err, 'The search failed'); }
    finally { setBusy(''); }
  };

  /* ------------------------------------------------------------ selection */

  const toggle = (key) => {
    const next = new Set(selectedKeys);
    if (next.has(key)) next.delete(key); else next.add(key);
    setSelected(next);
    anchor.current = key;
    setCursor(key);
  };

  const selectAll = () => { picking.current = true; setSelected(new Set(rows.map((entry) => entry.key))); };
  const selectNone = () => { picking.current = false; setSelected(new Set()); };

  // A click on the box adds or removes one entry; with Shift everything since the last one.
  const tick = (event, entry) => {
    event.stopPropagation();
    setMenu(null);
    picking.current = true;
    const from = event.shiftKey ? rows.findIndex((item) => item.key === anchor.current) : -1;
    if (from < 0) { toggle(entry.key); return; }
    const to = rows.indexOf(entry);
    setSelected(new Set([...selectedKeys, ...rows.slice(Math.min(from, to), Math.max(from, to) + 1).map((item) => item.key)]));
    setCursor(entry.key);
  };

  const choose = (event, entry) => {
    const key = entry.key;
    setMenu(null);
    if (touch.current && picking.current && selectedRows.length) { toggle(key); return; }
    picking.current = false;
    if (event.shiftKey && anchor.current) {
      const from = rows.findIndex((item) => item.key === anchor.current);
      const to = rows.findIndex((item) => item.key === key);
      if (from >= 0 && to >= 0) {
        const range = rows.slice(Math.min(from, to), Math.max(from, to) + 1).map((item) => item.key);
        setSelected(new Set(event.ctrlKey || event.metaKey ? [...selectedKeys, ...range] : range));
      }
    } else if (event.ctrlKey || event.metaKey) {
      toggle(key);
    } else {
      setSelected(new Set([key]));
      anchor.current = key;
    }
    setCursor(key);
  };

  const onKeyDown = (event) => {
    if (renaming || creating || event.target.tagName === 'INPUT') return;
    const mod = event.ctrlKey || event.metaKey;
    const index = rows.findIndex((entry) => entry.key === cursor);
    const move = (delta) => {
      event.preventDefault();
      if (!rows.length) return;
      const next = rows[Math.min(rows.length - 1, Math.max(0, (index < 0 ? (delta > 0 ? -1 : rows.length) : index) + delta))];
      if (event.shiftKey && anchor.current) {
        const from = rows.findIndex((item) => item.key === anchor.current);
        const to = rows.indexOf(next);
        setSelected(new Set(rows.slice(Math.min(from, to), Math.max(from, to) + 1).map((item) => item.key)));
      } else if (!mod) { setSelected(new Set([next.key])); anchor.current = next.key; } // Ctrl moves without selecting, Space then picks
      setCursor(next.key);
      reveal(next.key);
    };
    const keys = selectedKeys;
    if (event.key === 'ArrowDown') move(columns);
    else if (event.key === 'ArrowUp') move(-columns);
    else if (event.key === 'ArrowRight' && grid) move(1);
    else if (event.key === 'ArrowLeft' && grid) move(-1);
    else if (event.key === 'Home') move(-rows.length);
    else if (event.key === 'End') move(rows.length);
    else if (event.key === ' ') { event.preventDefault(); if (index >= 0) toggle(rows[index].key); }
    else if (event.key === 'Enter' && index >= 0) { event.preventDefault(); open(rows[index]); }
    else if (event.key === 'Backspace' && folder && !searching) { event.preventDefault(); go(parentOf(folder)); }
    else if ((event.key === 'Delete' || (mod && event.key === 'Backspace')) && keys.length) { event.preventDefault(); setToDelete(keys.map(fullPath)); }
    else if (event.key === 'F2' && keys.length === 1) { event.preventDefault(); startRename(keys[0]); }
    else if (mod && event.key.toLowerCase() === 'a') { event.preventDefault(); if (event.shiftKey) selectNone(); else selectAll(); }
    else if (mod && event.key.toLowerCase() === 'c' && keys.length && !canCopy) { event.preventDefault(); setError(tx('Copying is not possible over SFTP. Cut and paste moves the entries.', 'Kopieren ist über SFTP nicht möglich. Ausschneiden und Einfügen verschiebt die Einträge.')); }
    else if (mod && event.key.toLowerCase() === 'c' && keys.length) { event.preventDefault(); setClipboard({ mode: 'copy', paths: keys.map(fullPath) }); setNotice(tx(`${keys.length} copied to the clipboard of the file manager.`, `${keys.length} in die Zwischenablage der Dateiverwaltung kopiert.`)); }
    else if (mod && event.key.toLowerCase() === 'x' && keys.length) { event.preventDefault(); setClipboard({ mode: 'cut', paths: keys.map(fullPath) }); setNotice(tx(`${keys.length} cut. Paste them in the target folder.`, `${keys.length} ausgeschnitten. Füge sie im Zielordner ein.`)); }
    else if (mod && event.key.toLowerCase() === 'v' && clipboard) { event.preventDefault(); paste(); }
    else if (event.key === 'Escape') { selectNone(); setMenu(null); setToDelete(null); }
  };

  // Ctrl A also works right after opening the page or after a click next to the list.
  const pageKeys = useRef(null);
  pageKeys.current = (event) => {
    if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'a' || !listRef.current) return;
    const target = event.target;
    if (target !== document.body && !rootRef.current?.contains(target)) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.closest?.('.fm-panel')) return;
    event.preventDefault();
    if (event.shiftKey) selectNone(); else selectAll();
    listRef.current.focus({ preventScroll: true });
  };
  useEffect(() => {
    const listener = (event) => pageKeys.current(event);
    document.addEventListener('keydown', listener);
    return () => document.removeEventListener('keydown', listener);
  }, []);

  /* ---------------------------------------------------- context menu, drag */

  const openMenu = (event, entry) => {
    event.preventDefault();
    event.stopPropagation();
    if (entry && !selected.has(entry.key)) { setSelected(new Set([entry.key])); anchor.current = entry.key; setCursor(entry.key); }
    const box = rootRef.current.getBoundingClientRect();
    setMenu({ x: Math.min(event.clientX - box.left, box.width - 230), y: Math.min(event.clientY - box.top, box.height - 330), entry: entry || null });
  };
  useEffect(() => {
    if (!menu) return undefined;
    const close = () => setMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('resize', close);
    return () => { window.removeEventListener('click', close); window.removeEventListener('resize', close); };
  }, [menu]);

  const menuItems = () => {
    const keys = menu?.entry ? (selected.has(menu.entry.key) ? selectedKeys : [menu.entry.key]) : [];
    const one = keys.length === 1 ? rows.find((entry) => entry.key === keys[0]) : null;
    const items = [];
    if (one) items.push({ label: one.type === 'dir' ? tx('Open', 'Öffnen') : tx('Open', 'Öffnen'), icon: one.type === 'dir' ? <FolderIcon size={16} /> : <EditIcon size={16} />, run: () => open(one) });
    if (keys.length) {
      items.push({ label: keys.length > 1 || one?.type === 'dir' ? tx(`Download as ${archiveFormat}`, `Als ${archiveFormat} herunterladen`) : tx('Download', 'Herunterladen'), icon: <DownloadIcon size={16} />, run: () => download(keys) });
      if (one) items.push({ label: tx('Rename', 'Umbenennen'), hint: 'F2', icon: <EditIcon size={16} />, run: () => startRename(one.key) });
      if (canCopy) items.push({ label: tx('Copy', 'Kopieren'), hint: tx('Ctrl C', 'Strg C'), icon: <CopyIcon size={16} />, run: () => setClipboard({ mode: 'copy', paths: keys.map(fullPath) }) });
      items.push({ label: tx('Cut', 'Ausschneiden'), hint: tx('Ctrl X', 'Strg X'), icon: <CopyIcon size={16} />, run: () => setClipboard({ mode: 'cut', paths: keys.map(fullPath) }) });
    }
    if (clipboard && !searching) items.push({ label: clipboard.mode === 'cut' ? tx(`Move here (${clipboard.paths.length})`, `Hierher verschieben (${clipboard.paths.length})`) : tx(`Paste (${clipboard.paths.length})`, `Einfügen (${clipboard.paths.length})`), hint: tx('Ctrl V', 'Strg V'), icon: <CopyIcon size={16} />, run: paste });
    if (!searching) {
      items.push({ separator: true });
      items.push({ label: tx('New folder', 'Neuer Ordner'), icon: <FolderIcon size={16} />, run: () => startCreate('folder') });
      items.push({ label: tx('New file', 'Neue Datei'), icon: <FileIcon size={16} />, run: () => startCreate('file') });
      items.push({ label: tx('Upload files', 'Dateien hochladen'), icon: <UploadIcon size={16} />, run: () => fileInput.current?.click() });
    }
    items.push({ label: tx('Refresh', 'Aktualisieren'), icon: <RefreshIcon size={16} />, run: refresh });
    if (keys.length) {
      items.push({ separator: true });
      items.push({ label: tx('Delete', 'Löschen'), hint: tx('Del', 'Entf'), icon: <TrashIcon size={16} />, danger: true, run: () => setToDelete(keys.map(fullPath)) });
    }
    return items;
  };

  const external = (event) => Array.from(event.dataTransfer?.types || []).includes('Files');
  const internalPaths = (event) => { try { return JSON.parse(event.dataTransfer.getData('application/x-portal-files') || '[]'); } catch (_) { return []; } };
  const onDragStart = (event, entry) => {
    const keys = selected.has(entry.key) ? selectedKeys : [entry.key];
    event.dataTransfer.setData('application/x-portal-files', JSON.stringify(keys.map(fullPath)));
    event.dataTransfer.effectAllowed = 'move';
  };
  const dropInto = (event, target) => {
    event.preventDefault();
    event.stopPropagation();
    setDropKey('');
    dragDepth.current = 0;
    setDragging(false);
    if (external(event)) return false;
    const paths = internalPaths(event).filter((path) => path !== target && parentOf(path) !== target && !target.startsWith(`${path}/`));
    if (paths.length) batch('move', paths, target);
    return true;
  };
  const onDrop = async (event) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (!external(event) || searching) return;
    try { const list = await collectDropped(event.dataTransfer); if (list.length) upload(list); }
    catch (err) { fail(err, 'The upload failed.'); }
  };

  /* --------------------------------------------------------------- render */

  const crumbs = folder ? folder.split('/').map((name, index, parts) => ({ name, path: parts.slice(0, index + 1).join('/') })) : [];
  const favorite = places.favorites.includes(folder);
  const toggleFavorite = () => setPlaces((current) => ({ ...current, favorites: favorite ? current.favorites.filter((item) => item !== folder) : [...current.favorites, folder].slice(-20) }));
  const sortBy = (key) => setSort((current) => (current.key === key ? { key, dir: -current.dir } : { key, dir: 1 }));
  const sortMark = (key) => (sort.key === key ? (sort.dir > 0 ? ' ↑' : ' ↓') : '');
  const nav = history.current;
  const active = transfers.items.filter((item) => ['queued', 'running'].includes(item.state));
  const overall = active.length ? Math.round((active.reduce((sum, item) => sum + (item.loaded || 0), 0) / (active.reduce((sum, item) => sum + (item.size || 0), 0) || 1)) * 100) : 0;

  const nameCell = (entry) => (renaming === entry.key ? (
    <input
      className="fm-name-input"
      value={nameValue}
      autoFocus
      onFocus={(event) => { const dot = entry.type === 'file' ? nameValue.lastIndexOf('.') : -1; event.target.setSelectionRange(0, dot > 0 ? dot : nameValue.length); }}
      onChange={(event) => setNameValue(event.target.value)}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onBlur={commitName}
      onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Enter') commitName(); if (event.key === 'Escape') { setRenaming(''); listRef.current?.focus(); } }}
      maxLength={255}
      aria-label={tx('New name', 'Neuer Name')}
    />
  ) : <span className="fm-name-text" title={entry.name}>{entry.name}</span>);

  const rowProps = (entry) => ({
    key: `${entry.type}:${entry.key}`,
    role: 'option',
    'aria-selected': selected.has(entry.key),
    className: `${grid ? 'fm-cell' : 'fm-row'} ${entry.type} ${selected.has(entry.key) ? 'is-selected' : ''} ${cursor === entry.key ? 'is-cursor' : ''} ${dropKey === entry.key ? 'is-drop' : ''} ${clipboard?.mode === 'cut' && clipboard.paths.includes(fullPath(entry.key)) ? 'is-cut' : ''} ${panel?.path === fullPath(entry.key) ? 'is-open' : ''}`,
    onClick: (event) => choose(event, entry),
    onDoubleClick: () => { if (!(touch.current && picking.current && selectedRows.length)) open(entry); },
    onContextMenu: (event) => openMenu(event, entry),
    draggable: !renaming && !searching,
    onDragStart: (event) => onDragStart(event, entry),
    ...(entry.type === 'dir' ? {
      onDragOver: (event) => { if (!external(event)) { event.preventDefault(); event.stopPropagation(); setDropKey(entry.key); } },
      onDragLeave: () => setDropKey((current) => (current === entry.key ? '' : current)),
      onDrop: (event) => { if (!dropInto(event, fullPath(entry.key))) onDrop(event); }
    } : {})
  });

  const tickBox = (entry) => (
    <span className="fm-check" onClick={(event) => tick(event, entry)} onDoubleClick={(event) => event.stopPropagation()}><CheckBox state={selected.has(entry.key)} /></span>
  );

  const createRow = creating ? (
    <div className={`${grid ? 'fm-cell' : 'fm-row'} is-creating`} key="creating">
      <span className="fm-name">
        <TypeIcon entry={{ type: creating === 'folder' ? 'dir' : 'file', name: nameValue }} size={grid ? 34 : 18} />
        <input
          className="fm-name-input"
          value={nameValue}
          autoFocus
          placeholder={creating === 'folder' ? tx('Folder name', 'Ordnername') : tx('File name', 'Dateiname')}
          onChange={(event) => setNameValue(event.target.value)}
          onBlur={commitName}
          onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Enter') commitName(); if (event.key === 'Escape') { setCreating(''); setNameValue(''); } }}
          maxLength={255}
          aria-label={creating === 'folder' ? tx('Folder name', 'Ordnername') : tx('File name', 'Dateiname')}
        />
      </span>
    </div>
  ) : null;

  const placeButton = (path, label, icon) => (
    <button
      type="button"
      key={path || 'root'}
      className={`fm-place ${folder === path && !searching ? 'is-current' : ''} ${dropKey === `place:${path}` ? 'is-drop' : ''}`}
      onClick={() => { setSidebar(false); go(path); }}
      onDragOver={(event) => { if (!external(event)) { event.preventDefault(); setDropKey(`place:${path}`); } }}
      onDragLeave={() => setDropKey('')}
      onDrop={(event) => dropInto(event, path)}
      title={path || '/'}
    >
      {icon}<span>{label}</span>
    </button>
  );

  return (
    <div
      className={`fm ${embedded ? 'is-embedded' : ''} ${narrow ? 'is-narrow' : ''} ${tiny ? 'is-tiny' : ''} ${panel ? 'has-panel' : ''} ${sidebar ? 'show-sidebar' : ''}`}
      ref={rootRef}
      onDragEnter={(event) => { if (external(event) && !searching) { dragDepth.current += 1; setDragging(true); } }}
      onDragOver={(event) => { if (external(event)) event.preventDefault(); }}
      onDragLeave={(event) => { if (external(event)) { dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false); } }}
      onDrop={onDrop}
    >
      <div className="fm-toolbar">
        <button type="button" className="fm-icon-btn fm-only-narrow" onClick={() => setSidebar((value) => !value)} aria-label={tx('Places', 'Orte')} title={tx('Places', 'Orte')} aria-expanded={sidebar}><MenuIcon size={16} /></button>
        <button type="button" className="fm-icon-btn" onClick={() => step(-1)} disabled={nav.index <= 0} aria-label={tx('Back', 'Zurück')} title={tx('Back', 'Zurück')}><ArrowLeftIcon size={16} /></button>
        <button type="button" className="fm-icon-btn fm-flip" onClick={() => step(1)} disabled={nav.index >= nav.stack.length - 1} aria-label={tx('Forward', 'Vor')} title={tx('Forward', 'Vor')}><ArrowLeftIcon size={16} /></button>
        {pathEdit !== null ? (
          <form className="fm-path-form" onSubmit={(event) => { event.preventDefault(); const target = pathEdit.replace(/\\/g, '/').split('/').filter((part) => part && part !== '.').join('/'); setPathEdit(null); go(target); }}>
            <span className="fm-path-root mono">{data?.root || ''}{/[\\/]$/.test(data?.root || '') ? '' : (data?.windows ? '\\' : '/')}</span>
            <input className="mono" value={pathEdit} autoFocus onChange={(event) => setPathEdit(event.target.value)} onBlur={() => setPathEdit(null)} onKeyDown={(event) => { if (event.key === 'Escape') setPathEdit(null); }} aria-label={tx('Path', 'Pfad')} spellCheck={false} />
          </form>
        ) : (
          <nav className="fm-path" aria-label={tx('Path', 'Pfad')} onDoubleClick={() => setPathEdit(folder)}>
            <button type="button" className={!folder ? 'is-current' : ''} onClick={() => go('')} onDragOver={(event) => { if (!external(event)) event.preventDefault(); }} onDrop={(event) => dropInto(event, '')}><HomeIcon size={15} /><span>{data?.app?.hostname || tx('Files', 'Dateien')}</span></button>
            {crumbs.map((crumb, index) => (
              <React.Fragment key={crumb.path}>
                <ChevronRightIcon size={13} />
                <button type="button" className={index === crumbs.length - 1 ? 'is-current' : ''} onClick={() => go(crumb.path)} onDragOver={(event) => { if (!external(event)) event.preventDefault(); }} onDrop={(event) => dropInto(event, crumb.path)}>{crumb.name}</button>
              </React.Fragment>
            ))}
            <button type="button" className="fm-path-edit" onClick={() => setPathEdit(folder)} aria-label={tx('Enter a path', 'Pfad eingeben')} title={tx('Enter a path', 'Pfad eingeben')}><EditIcon size={13} /></button>
          </nav>
        )}
        <button type="button" className={`fm-icon-btn ${favorite ? 'is-on' : ''}`} onClick={toggleFavorite} disabled={!folder} aria-pressed={favorite} aria-label={favorite ? tx('Remove from favourites', 'Aus Favoriten entfernen') : tx('Add to favourites', 'Zu Favoriten hinzufügen')} title={favorite ? tx('Remove from favourites', 'Aus Favoriten entfernen') : tx('Add to favourites', 'Zu Favoriten hinzufügen')}>{favorite ? '★' : '☆'}</button>
        <form className="fm-search" onSubmit={(event) => { event.preventDefault(); if (deep) submitSearch(); }}>
          <SearchIcon size={15} />
          <input
            value={filter}
            onChange={(event) => { setFilter(event.target.value); if (searching) setFound(null); }}
            placeholder={deep ? tx('Search term, then Enter', 'Suchbegriff, dann Enter') : tx('Filter this folder', 'Diesen Ordner filtern')}
            aria-label={deep ? tx('Search in subfolders', 'In Unterordnern suchen') : tx('Filter this folder', 'Diesen Ordner filtern')}
          />
          {data?.capabilities?.search ? (
            <label className="fm-switch" title={tx('Also search in subfolders', 'Auch in Unterordnern suchen')}>
              <input type="checkbox" role="switch" checked={deep} onChange={(event) => { setDeep(event.target.checked); if (!event.target.checked) setFound(null); }} />
              <span className="fm-switch-track" aria-hidden="true" />
              <span className="fm-switch-label">{tx('Subfolders', 'Unterordner')}</span>
            </label>
          ) : null}
        </form>
        <div className="fm-seg" role="group" aria-label={tx('View', 'Ansicht')}>
          <button type="button" className={view === 'list' ? 'is-on' : ''} onClick={() => setView('list')} aria-pressed={view === 'list'}>{tx('List', 'Liste')}</button>
          <button type="button" className={view === 'grid' ? 'is-on' : ''} onClick={() => setView('grid')} aria-pressed={view === 'grid'}>{tx('Grid', 'Raster')}</button>
        </div>
        <button type="button" className="fm-icon-btn" onClick={refresh} disabled={loading} aria-label={tx('Refresh', 'Aktualisieren')} title={tx('Refresh', 'Aktualisieren')}><RefreshIcon size={16} /></button>
      </div>

      <div className="fm-actions">
        <button type="button" className="fm-btn" title={tx('New folder', 'Neuer Ordner')} aria-label={tx('New folder', 'Neuer Ordner')} onClick={() => startCreate('folder')} disabled={!data || searching}><FolderIcon size={15} /><span>{tx('New folder', 'Neuer Ordner')}</span></button>
        <button type="button" className="fm-btn" title={tx('New file', 'Neue Datei')} aria-label={tx('New file', 'Neue Datei')} onClick={() => startCreate('file')} disabled={!data || searching}><FileIcon size={15} /><span>{tx('New file', 'Neue Datei')}</span></button>
        <span className="fm-actions-gap" />
        {selectedRows.length ? (
          <>
            <span className="fm-count">{tx(`${selectedRows.length} selected`, `${selectedRows.length} ausgewählt`)}</span>
            <span className="fm-actions-gap" />
            <button type="button" className="fm-btn" title={tx('Download', 'Herunterladen')} aria-label={tx('Download', 'Herunterladen')} onClick={() => download(selectedRows.map((entry) => entry.key))}><DownloadIcon size={15} /><span>{tx('Download', 'Herunterladen')}</span></button>
            <button type="button" className="fm-btn danger" title={tx('Delete', 'Löschen')} aria-label={tx('Delete', 'Löschen')} onClick={() => setToDelete(selectedRows.map((entry) => fullPath(entry.key)))}><TrashIcon size={15} /><span>{tx('Delete', 'Löschen')}</span></button>
          </>
        ) : null}
        {clipboard && !searching ? <button type="button" className="fm-btn" title={clipboard.mode === 'cut' ? tx(`Move here (${clipboard.paths.length})`, `Hierher verschieben (${clipboard.paths.length})`) : tx(`Paste (${clipboard.paths.length})`, `Einfügen (${clipboard.paths.length})`)} aria-label={clipboard.mode === 'cut' ? tx(`Move here (${clipboard.paths.length})`, `Hierher verschieben (${clipboard.paths.length})`) : tx(`Paste (${clipboard.paths.length})`, `Einfügen (${clipboard.paths.length})`)} onClick={paste} disabled={!!busy}><CopyIcon size={15} /><span>{clipboard.mode === 'cut' ? tx(`Move here (${clipboard.paths.length})`, `Hierher verschieben (${clipboard.paths.length})`) : tx(`Paste (${clipboard.paths.length})`, `Einfügen (${clipboard.paths.length})`)}</span></button> : null}
        {toolbarExtra ? toolbarExtra({ source, setNotice, setError, busy, setBusy, tx }) : null}
        <button type="button" className="fm-btn" title={tx('Upload folder', 'Ordner hochladen')} aria-label={tx('Upload folder', 'Ordner hochladen')} onClick={() => folderInput.current?.click()} disabled={!data || searching}><UploadIcon size={15} /><span>{tx('Upload folder', 'Ordner hochladen')}</span></button>
        <button type="button" className="fm-btn primary" title={tx('Upload', 'Hochladen')} aria-label={tx('Upload', 'Hochladen')} onClick={() => fileInput.current?.click()} disabled={!data || searching}><UploadIcon size={15} /><span>{tx('Upload', 'Hochladen')}</span></button>
        <input ref={fileInput} type="file" multiple hidden onChange={pickedFiles} />
        <input ref={folderInput} type="file" multiple hidden webkitdirectory="" directory="" onChange={pickedFiles} />
      </div>

      {error ? (
        <div className="fm-alert" role="alert">
          <span>{error}</span>
          <button type="button" className="fm-icon-btn" onClick={() => setError('')} aria-label={tx('Close message', 'Meldung schließen')}><CloseIcon size={14} /></button>
        </div>
      ) : null}
      {toDelete ? (
        <div className="fm-confirm">
          <DangerConfirm
            language={language}
            busy={busy === 'delete'}
            title={toDelete.length === 1 ? tx(`Delete “${baseOf(toDelete[0])}”?`, `„${baseOf(toDelete[0])}“ löschen?`) : tx(`Delete ${toDelete.length} entries?`, `${toDelete.length} Einträge löschen?`)}
            text={tx('Folders are deleted with everything in them. This cannot be undone.', 'Ordner werden mit ihrem gesamten Inhalt gelöscht. Das lässt sich nicht rückgängig machen.')}
            onCancel={() => { setToDelete(null); listRef.current?.focus(); }}
            onConfirm={async () => { const paths = toDelete; await batch('delete', paths); setToDelete(null); }}
          />
        </div>
      ) : null}
      {data?.truncated && !searching ? <div className="fm-hint">{tx('Only the first 10,000 entries are shown. Use the search to find the rest.', 'Es werden nur die ersten 10.000 Einträge angezeigt. Nutze die Suche für den Rest.')}</div> : null}
      {searching ? (
        <div className="fm-hint">
          <span>{tx(`${found.entries.length} matches for “${found.query}” below this folder${found.truncated ? ' (first 500)' : ''}`, `${found.entries.length} Treffer für „${found.query}“ unter diesem Ordner${found.truncated ? ' (die ersten 500)' : ''}`)}</span>
          <button type="button" className="fm-link" onClick={() => { setFound(null); setFilter(''); }}>{tx('Close search', 'Suche schließen')}</button>
        </div>
      ) : null}

      <div className="fm-body">
        <aside className="fm-sidebar" aria-label={tx('Places', 'Orte')}>
          {placeButton('', data?.app?.hostname || tx('Files', 'Dateien'), <HomeIcon size={15} />)}
          {places.favorites.length ? <div className="fm-side-title">{tx('Favourites', 'Favoriten')}</div> : null}
          {places.favorites.map((path) => placeButton(path, baseOf(path), <span className="fm-star" aria-hidden="true">★</span>))}
          {places.recent.length ? <div className="fm-side-title">{tx('Recently opened', 'Zuletzt geöffnet')}</div> : null}
          {places.recent.filter((path) => !places.favorites.includes(path)).map((path) => placeButton(path, baseOf(path), <FolderIcon size={15} />))}
          {data?.root ? <div className="fm-side-root mono" title={data.root}>{data.root}</div> : null}
        </aside>

        <section className="fm-main">
          <div className={`fm-head ${grid ? 'is-grid' : ''}`}>
            <span className="fm-head-name">
              <button
                type="button"
                className="fm-check"
                role="checkbox"
                aria-checked={allState}
                disabled={!rows.length}
                onClick={(event) => { if (allState === true) selectNone(); else selectAll(); if (event.detail) listRef.current?.focus({ preventScroll: true }); }}
                aria-label={tx('Select all', 'Alle auswählen')}
                title={allState === true ? tx('Clear selection', 'Auswahl aufheben') : tx('Select all (Ctrl A)', 'Alle auswählen (Strg A)')}
              >
                <CheckBox state={allState} />{grid ? <span>{tx('Select all', 'Alle auswählen')}</span> : null}
              </button>
              {!grid ? <button type="button" onClick={() => sortBy('name')}>{tx('Name', 'Name')}{sortMark('name')}</button> : null}
            </span>
            {!grid ? (
              <>
              <button type="button" className="fm-col-size" onClick={() => sortBy('size')}>{tx('Size', 'Größe')}{sortMark('size')}</button>
              <button type="button" className="fm-col-date" onClick={() => sortBy('modified')}>{tx('Modified', 'Geändert')}{sortMark('modified')}</button>
              <button type="button" className="fm-col-mode" onClick={() => sortBy('mode')}>{tx('Permissions', 'Rechte')}{sortMark('mode')}</button>
              </>
            ) : null}
          </div>
          <div
            className={`fm-list ${grid ? 'is-grid' : ''} ${selectedRows.length ? 'has-selection' : ''} ${loading ? 'is-loading' : ''}`}
            ref={listRef}
            tabIndex={0}
            role="listbox"
            aria-multiselectable="true"
            aria-label={tx('Files', 'Dateien')}
            aria-busy={loading}
            onKeyDown={onKeyDown}
            onFocus={(event) => { if (event.target === event.currentTarget && rows.length && !rows.some((entry) => entry.key === cursor) && event.currentTarget.matches(':focus-visible')) setCursor(rows[0].key); }}
            onPointerDown={(event) => { touch.current = event.pointerType === 'touch'; }}
            onScroll={(event) => setScroll({ top: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight })}
            onClick={(event) => { if (event.target === event.currentTarget || event.target.classList.contains('fm-space') || event.target.classList.contains('fm-grid')) { selectNone(); setMenu(null); } }}
            onContextMenu={(event) => openMenu(event, null)}
          >
            {loading ? <div className="fm-loading-bar" aria-hidden="true" /> : null}
            {createRow}
            {loading && !data ? (
              <div className="fm-skeleton" aria-hidden="true">{Array.from({ length: 12 }, (_, index) => <div key={index} style={{ width: `${38 + ((index * 37) % 45)}%` }} />)}</div>
            ) : null}
            {!loading && data && !rows.length && !creating ? (
              <div className="fm-empty">
                <FolderIcon size={36} />
                <strong>{searching || filter ? tx('Nothing found', 'Nichts gefunden') : tx('This folder is empty', 'Dieser Ordner ist leer')}</strong>
                <span>{searching || filter ? tx('Try another search term.', 'Versuche einen anderen Suchbegriff.') : tx('Drag files or folders here, or use Upload.', 'Ziehe Dateien oder Ordner hierher oder nutze Hochladen.')}</span>
              </div>
            ) : null}
            {rows.length ? (
              <div className="fm-space" style={{ height: lineCount * rowHeight }}>
                <div className={grid ? 'fm-grid' : 'fm-rows'} style={{ transform: `translateY(${first * rowHeight}px)`, ...(grid ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` } : {}) }}>
                  {visible.map((entry) => (grid ? (
                    <div {...rowProps(entry)}>
                      {tickBox(entry)}
                      <TypeIcon entry={entry} size={36} badge />
                      {nameCell(entry)}
                      <small>{entry.type === 'dir' ? '' : formatSize(entry.size)}</small>
                    </div>
                  ) : (
                    <div {...rowProps(entry)}>
                      <span className="fm-name">
                        {tickBox(entry)}
                        <TypeIcon entry={entry} />
                        {nameCell(entry)}
                        {entry.link ? <small className="fm-link-mark" title={entry.target || ''}>{entry.broken ? tx('broken link', 'defekter Link') : '↪'}</small> : null}
                        {searching && parentOf(entry.path) ? <small className="fm-sub mono">{parentOf(entry.path)}</small> : null}
                      </span>
                      <span className="fm-col-size mono">{entry.type === 'dir' ? '' : formatSize(entry.size)}</span>
                      <span className="fm-col-date">{formatDate(entry.modified, language)}</span>
                      <span className="fm-col-mode mono" title={entry.owner ? `${entry.owner}:${entry.group || ''}` : ''}>{formatMode(entry.mode)}</span>
                    </div>
                  )))}
                </div>
              </div>
            ) : null}
            {dragging ? <div className="fm-drop"><UploadIcon size={30} /><strong>{tx('Drop files or folders to upload', 'Dateien oder Ordner zum Hochladen ablegen')}</strong></div> : null}
          </div>
          <div className="fm-status">
            <span>{searching ? tx(`${rows.length} matches`, `${rows.length} Treffer`) : (rows.length === 1 ? tx('1 entry', '1 Eintrag') : tx(`${rows.length} entries`, `${rows.length} Einträge`))}{!searching && totalSize ? ` · ${formatSize(totalSize)}` : ''}</span>
            {data?.transport === 'shell' ? <span className="fm-status-soft" title={tx('Update the Tiks on the node for faster file actions.', 'Aktualisiere den Tiks auf dem Node für schnellere Dateiaktionen.')}>{tx('Compatibility mode', 'Kompatibilitätsmodus')}</span> : null}
            {wayLabel ? <span className="fm-status-soft" title={wayLabel.title}>{wayLabel.text}</span> : null}
            {notice ? <span className="fm-notice" role="status">{notice}</span> : null}
          </div>
        </section>

        {panel ? (
          <section className="fm-panel" aria-label={panel.name}>
            <div className="fm-panel-head">
              <TypeIcon entry={{ type: 'file', name: panel.name }} size={16} />
              <strong title={join(data?.root || '', panel.path)}>{panel.name}</strong>
              {panel.dirty ? <span className="fm-dirty">{tx('Not saved', 'Nicht gespeichert')}</span> : null}
              <span className="fm-actions-gap" />
              {!panel.loading && panel.kind === 'text' && hasRendered(panel.name) ? (
                <div className="fm-seg" role="group" aria-label={tx('View', 'Ansicht')}>
                  <button type="button" className={panel.view === 'preview' ? 'is-on' : ''} aria-pressed={panel.view === 'preview'} onClick={() => setPanel((current) => (current ? { ...current, view: 'preview' } : current))}>{tx('Preview', 'Vorschau')}</button>
                  <button type="button" className={panel.view !== 'preview' ? 'is-on' : ''} aria-pressed={panel.view !== 'preview'} onClick={() => setPanel((current) => (current ? { ...current, view: 'edit' } : current))}>{tx('Edit', 'Bearbeiten')}</button>
                </div>
              ) : null}
              <button type="button" className="fm-icon-btn" onClick={() => transfers.add({ kind: 'download', name: panel.name, size: null, run: downloadTask(source, [panel.path]) })} aria-label={tx('Download', 'Herunterladen')} title={tx('Download', 'Herunterladen')}><DownloadIcon size={15} /></button>
              <button type="button" className="fm-icon-btn" onClick={closePanel} aria-label={tx('Close', 'Schließen')} title={tx('Close', 'Schließen')}><CloseIcon size={15} /></button>
            </div>
            {panel.loading ? <div className="fm-panel-state"><span className="spinner" />{tx('Loading…', 'Wird geladen…')}</div> : null}
            {!panel.loading && panel.kind === 'text' ? (
              <>
                {panel.view === 'preview' && MARKDOWN.test(panel.name) ? <div className="fm-md" dangerouslySetInnerHTML={{ __html: markdownHtml }} /> : null}
                {panel.view === 'preview' && SVG.test(panel.name) ? <div className="fm-image"><img className="is-svg" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(panel.content)}`} alt={panel.name} /></div> : null}
                {panel.view !== 'preview' ? <CodeEditor value={panel.content} name={panel.name} tx={tx} onSave={save} onChange={(content) => setPanel((current) => (current ? { ...current, content, dirty: content !== current.original } : current))} /> : null}
                <div className="fm-panel-foot">
                  <span className="fm-foot-hint">{panel.view === 'preview' ? '' : tx('Ctrl S saves, Ctrl F searches', 'Strg S speichert, Strg F sucht')}</span>
                  <button type="button" className="btn-secondary" onClick={closePanel}>{panel.dirty ? tx('Discard', 'Verwerfen') : tx('Close', 'Schließen')}</button>
                  <button type="button" className="btn-primary" onClick={save} disabled={!panel.dirty || busy === 'save'}>{busy === 'save' ? tx('Saving…', 'Speichert…') : tx('Save', 'Speichern')}</button>
                </div>
              </>
            ) : null}
            {!panel.loading && panel.kind === 'tail' ? (
              <>
                <div className="fm-hint">
                  <span>{panel.truncated ? tx(`Large file (${formatSize(panel.size)}). Showing the last ${formatSize(panel.tail)}, read-only.`, `Große Datei (${formatSize(panel.size)}). Angezeigt werden die letzten ${formatSize(panel.tail)}, nur lesbar.`) : tx('Read-only.', 'Nur lesbar.')}</span>
                  {panel.truncated && panel.tail < 262144 ? <button type="button" className="fm-link" onClick={loadMoreTail} disabled={panel.more}>{panel.more ? tx('Loading…', 'Wird geladen…') : tx('Load more', 'Mehr laden')}</button> : null}
                </div>
                <CodeEditor value={panel.content} name={panel.name.endsWith('.log') ? panel.name : `${panel.name}.log`} tx={tx} readOnly onChange={() => {}} />
              </>
            ) : null}
            {!panel.loading && panel.kind === 'image' ? <div className="fm-image"><img src={panel.url} alt={panel.name} onError={() => setPanel((current) => (current ? { kind: 'binary', path: current.path, name: current.name, size: current.size, reason: tx('The preview could not be loaded.', 'Die Vorschau konnte nicht geladen werden.') } : current))} /></div> : null}
            {!panel.loading && panel.kind === 'pdf' ? (
              <React.Suspense fallback={<div className="fm-panel-state"><span className="spinner" />{tx('Loading…', 'Wird geladen…')}</div>}>
                <PdfView data={panel.data} name={panel.name} tx={tx} onError={() => setPanel((current) => (current && current.kind === 'pdf' ? { kind: 'binary', path: current.path, name: current.name, size: current.size, reason: tx('The PDF could not be shown.', 'Das PDF konnte nicht angezeigt werden.') } : current))} />
              </React.Suspense>
            ) : null}
            {!panel.loading && panel.kind === 'video' ? <div className="fm-media"><video src={panel.url} controls playsInline preload="metadata" aria-label={panel.name} onError={() => setPanel((current) => (current && current.url === panel.url ? { kind: 'binary', path: current.path, name: current.name, size: current.size, reason: tx('The browser cannot play this format. It can be downloaded.', 'Der Browser kann dieses Format nicht abspielen. Es lässt sich herunterladen.') } : current))} /></div> : null}
            {!panel.loading && panel.kind === 'audio' ? <div className="fm-media is-audio"><TypeIcon entry={{ type: 'file', name: panel.name }} size={40} badge /><audio src={panel.url} controls preload="metadata" aria-label={panel.name} onError={() => setPanel((current) => (current && current.url === panel.url ? { kind: 'binary', path: current.path, name: current.name, size: current.size, reason: tx('The browser cannot play this format. It can be downloaded.', 'Der Browser kann dieses Format nicht abspielen. Es lässt sich herunterladen.') } : current))} /></div> : null}
            {!panel.loading && panel.kind === 'binary' ? (
              <div className="fm-panel-state is-column">
                <TypeIcon entry={{ type: 'file', name: panel.name }} size={40} badge />
                <span>{panel.reason}</span>
                {panel.size !== undefined && panel.size !== null ? <small>{formatSize(panel.size)}</small> : null}
                <button type="button" className="btn-primary" onClick={() => transfers.add({ kind: 'download', name: panel.name, size: panel.size ?? null, run: downloadTask(source, [panel.path]) })}><DownloadIcon size={15} /><span>{tx('Download', 'Herunterladen')}</span></button>
              </div>
            ) : null}
          </section>
        ) : null}
      </div>

      {transfers.items.length ? (
        <div className="fm-transfers" aria-label={tx('Transfers', 'Übertragungen')}>
          <div className="fm-transfers-head">
            <strong>{active.length ? tx(`${active.length} transfers running, ${overall} %`, `${active.length} Übertragungen laufen, ${overall} %`) : tx('Transfers finished', 'Übertragungen abgeschlossen')}</strong>
            <span className="fm-actions-gap" />
            <button type="button" className="fm-link" onClick={transfers.clear} disabled={transfers.items.every((item) => ['queued', 'running'].includes(item.state))}>{tx('Clear finished', 'Fertige ausblenden')}</button>
          </div>
          <ul>
            {transfers.items.slice(-60).map((item) => {
              const percent = item.size ? Math.min(100, Math.round((item.loaded / item.size) * 100)) : (item.state === 'done' ? 100 : 0);
              const eta = item.state === 'running' && item.speed > 0 && item.size ? formatEta((item.size - item.loaded) / item.speed, tx) : '';
              const state = item.state === 'queued' ? tx('Waiting', 'Wartet')
                : item.state === 'running' ? (item.phase === 'deliver' ? tx(`Writing into the container, ${percent} %`, `Wird in den Container geschrieben, ${percent} %`) : [item.size ? `${percent} %` : tx('Preparing', 'Wird vorbereitet'), formatSpeed(item.speed, language), eta].filter(Boolean).join(' · '))
                  : item.state === 'done' ? (item.handedOver ? tx('Continues in the downloads of the browser', 'Läuft in den Downloads des Browsers weiter') : tx('Done', 'Fertig'))
                    : item.state === 'cancelled' ? tx('Cancelled', 'Abgebrochen') : item.error;
              return (
                <li key={item.id} className={`is-${item.state}`}>
                  <span className="fm-transfer-kind" aria-hidden="true">{item.kind === 'upload' ? <UploadIcon size={14} /> : <DownloadIcon size={14} />}</span>
                  <span className="fm-transfer-name" title={item.name}>{item.name}</span>
                  <span className="fm-transfer-size mono">{item.size ? formatSize(item.size) : ''}</span>
                  <span className="fm-transfer-state" title={state}>{state}</span>
                  <SegmentBar value={percent} size="thin" tone={item.state === 'failed' ? 'high' : ''} className="fm-transfer-bar" />
                  {['queued', 'running'].includes(item.state)
                    ? <button type="button" className="fm-icon-btn" onClick={() => transfers.cancel(item.id)} aria-label={tx(`Cancel ${item.name}`, `${item.name} abbrechen`)} title={tx('Cancel', 'Abbrechen')}><CloseIcon size={13} /></button>
                    : ['failed', 'cancelled'].includes(item.state)
                      ? <button type="button" className="fm-icon-btn" onClick={() => transfers.retry(item.id)} aria-label={tx(`Try ${item.name} again`, `${item.name} erneut versuchen`)} title={tx('Try again', 'Erneut versuchen')}><RefreshIcon size={13} /></button>
                      : <span className="fm-transfer-done" aria-hidden="true">✓</span>}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {menu ? (
        <div className="fm-menu" role="menu" style={{ left: Math.max(4, menu.x), top: Math.max(4, menu.y) }} onClick={(event) => event.stopPropagation()} onContextMenu={(event) => event.preventDefault()}>
          {menuItems().map((item, index) => (item.separator ? <hr key={`s${index}`} /> : (
            <button type="button" role="menuitem" key={item.label} className={item.danger ? 'danger' : ''} onClick={() => { setMenu(null); item.run(); }}>
              {item.icon}<span>{item.label}</span>{item.hint ? <kbd>{item.hint}</kbd> : null}
            </button>
          )))}
        </div>
      ) : null}
    </div>
  );
}
