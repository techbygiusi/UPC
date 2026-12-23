import React, { useCallback, useEffect, useRef, useState } from 'react';
import SegmentBar from './SegmentBar';
import { UploadIcon, CloseIcon } from './Icons';
import { userApi, getErrorMessage } from '../services/api';
import { readStoredLanguage } from './LanguageSwitch';

// 1.4.33: upload files into a VM. They are copied into the Downloads folder
// of the logged-in VM user via the QEMU Guest Agent.
const zl = (de, en) => (readStoredLanguage() === 'de' ? de : en);

const FAILURES = {
  NO_AGENT: () => zl('Der QEMU Guest Agent läuft nicht in der VM. Windows: virtio-win-guest-tools installieren. Linux: qemu-guest-agent installieren und starten.', 'The QEMU Guest Agent is not running in the VM. Windows: install virtio-win-guest-tools. Linux: install and start qemu-guest-agent.'),
  NO_USER: () => zl('In der VM wurde kein Benutzerprofil gefunden. Bitte einmal anmelden (Einrichtung abschließen) und erneut versuchen.', 'No user profile found in the VM. Log in once (finish the setup) and try again.'),
  NO_DOWNLOADER: () => zl('Die VM hat weder curl, wget noch python3, um die Datei zu holen.', 'The VM has neither curl, wget nor python3 to fetch the file.'),
  FETCH_FAILED: (message) => zl(`Die VM konnte die Datei nicht holen. Ist das Netzwerk der VM eingerichtet? (${message})`, message)
};

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(1)} GB`;
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(value / 1024))} KB`;
}

export default function VmUploadControl({ resourceId, available, onAttention }) {
  const inputRef = useRef(null);
  const [items, setItems] = useState([]); // { key, name, size, sent, state, message, savedPath }
  const cancelledRef = useRef(new Set());
  const attentionRef = useRef(onAttention);
  attentionRef.current = onAttention;

  const update = useCallback((key, patch) => {
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  }, []);

  const uploadOne = useCallback(async (file) => {
    const key = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    setItems((current) => [...current, { key, name: file.name, size: file.size, sent: 0, state: 'uploading', message: '' }]);
    let uploadId = null;
    try {
      const started = (await userApi.startVmUpload(resourceId, { name: file.name, size: file.size })).data;
      uploadId = started.upload.id;
      update(key, { uploadId });
      const chunkSize = Number(started.chunkSize) || 8 * 1024 * 1024;
      let seq = 0;
      for (let offset = 0; offset < file.size; offset += chunkSize) {
        if (cancelledRef.current.has(key)) throw new Error('cancelled');
        const blob = file.slice(offset, Math.min(offset + chunkSize, file.size));
        let attempt = 0;
        // eslint-disable-next-line no-constant-condition
        while (true) {
          try {
            // eslint-disable-next-line no-await-in-loop
            await userApi.uploadVmChunk(uploadId, seq, blob);
            break;
          } catch (err) {
            const status = err?.response?.status;
            attempt += 1;
            if ((status && status < 500 && status !== 408 && status !== 429) || attempt >= 8) throw err;
            // eslint-disable-next-line no-await-in-loop
            await new Promise((resolve) => setTimeout(resolve, Math.min(5000, 800 * attempt)));
          }
        }
        seq += 1;
        update(key, { sent: Math.min(file.size, offset + blob.size) });
      }
      update(key, { state: 'transferring', sent: file.size });
      await userApi.finishVmUpload(uploadId);
      // Wait while the VM fetches the file.
      for (let i = 0; i < 1800; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => setTimeout(resolve, 2000));
        // eslint-disable-next-line no-await-in-loop
        const status = (await userApi.getVmUpload(uploadId).catch(() => ({ data: {} }))).data?.upload;
        if (!status) continue;
        if (status.state === 'done') { update(key, { state: 'done', savedPath: status.savedPath }); return; }
        if (status.state === 'failed') {
          const text = (FAILURES[status.code] || ((message) => message))(status.message);
          update(key, { state: 'failed', message: text || status.message });
          attentionRef.current?.();
          return;
        }
      }
      update(key, { state: 'failed', message: zl('Zeitüberschreitung beim Kopieren in die VM.', 'Timed out while copying into the VM.') });
    } catch (err) {
      if (err?.message === 'cancelled') {
        if (uploadId) userApi.cancelVmUpload(uploadId).catch(() => {});
        setItems((current) => current.filter((item) => item.key !== key));
        return;
      }
      update(key, { state: 'failed', message: getErrorMessage(err, zl('Upload fehlgeschlagen.', 'Upload failed.')) });
      attentionRef.current?.();
    }
  }, [resourceId, update]);

  const onFiles = (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    files.slice(0, 10).forEach((file) => { uploadOne(file); });
  };

  // Finished entries disappear after a while; errors stay until closed.
  useEffect(() => {
    const done = items.filter((item) => item.state === 'done');
    if (!done.length) return undefined;
    const timer = setTimeout(() => setItems((current) => current.filter((item) => item.state !== 'done')), 12000);
    return () => clearTimeout(timer);
  }, [items]);

  const close = (item) => {
    if (item.state === 'uploading') { cancelledRef.current.add(item.key); return; }
    setItems((current) => current.filter((entry) => entry.key !== item.key));
  };

  return (
    <div className="vm-upload">
      <button type="button" className="console-v2-icon" onClick={() => inputRef.current?.click()} disabled={!available} title={zl('Datei in die VM hochladen (landet unter Downloads)', 'Upload a file into the VM (lands in Downloads)')} aria-label={zl('Datei hochladen', 'Upload file')}>
        <UploadIcon size={16} />
      </button>
      <input ref={inputRef} type="file" multiple hidden onChange={onFiles} />
      {items.length ? (
        <div className="vm-upload-panel" role="status">
          {items.map((item) => {
            const percent = item.size ? Math.round((item.sent / item.size) * 100) : 0;
            return (
              <div key={item.key} className={`vm-upload-item is-${item.state}`}>
                <div className="vm-upload-head">
                  <strong title={item.name}>{item.name}</strong>
                  <span className="muted">{formatBytes(item.size)}</span>
                  {item.state !== 'transferring' ? (
                    <button type="button" className="vm-upload-close" onClick={() => close(item)} aria-label={item.state === 'uploading' ? zl('Abbrechen', 'Cancel') : zl('Schließen', 'Close')} title={item.state === 'uploading' ? zl('Abbrechen', 'Cancel') : zl('Schließen', 'Close')}><CloseIcon size={13} /></button>
                  ) : null}
                </div>
                {item.state === 'uploading' ? (
                  <>
                    <SegmentBar value={percent} size="small" label={zl('Hochladen', 'Upload')} className="vm-upload-bar" />
                    <small className="muted">{zl(`Wird hochgeladen, ${percent} %`, `Uploading, ${percent} %`)}</small>
                  </>
                ) : null}
                {item.state === 'transferring' ? (
                  <>
                    <SegmentBar busy size="small" label={zl('Kopieren', 'Copying')} className="vm-upload-bar" />
                    <small className="muted">{zl('Wird in die VM kopiert', 'Copying into the VM')}</small>
                  </>
                ) : null}
                {item.state === 'done' ? <small className="vm-upload-ok">{zl('Gespeichert unter', 'Saved to')} {item.savedPath}</small> : null}
                {item.state === 'failed' ? <small className="vm-upload-error">{item.message}</small> : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
