import React, { useCallback, useEffect, useRef, useState } from 'react';
import PortalSelect from './PortalSelect';
import { userApi, getErrorMessage } from '../services/api';
import { copyTextToClipboard } from '../utils/clipboard';
import { SecretInput, downloadTextFile, AppPostInstall } from './AppStoreShared';
import { DownloadIcon } from './Icons';

function useText(language) {
  return useCallback((en, de) => (language === 'de' ? de : en), [language]);
}

/** One value with copy (and reveal for secrets). Values are fetched on demand. */
function ValueRow({ deploymentId, item, language, initialValue = '' }) {
  const L = useText(language);
  const [value, setValue] = useState(initialValue);
  const [visible, setVisible] = useState(!item.secret && !!initialValue);
  const [state, setState] = useState('');

  const load = async () => {
    if (value) return value;
    const response = await userApi.revealAppStoreValue(deploymentId, item.key);
    const next = response.data?.value || '';
    setValue(next);
    return next;
  };

  const reveal = async () => {
    try {
      if (!visible) await load();
      setVisible((current) => !current);
    } catch (err) { setState(getErrorMessage(err, L('Could not load the value.', 'Wert konnte nicht geladen werden.'))); }
  };

  const copy = async () => {
    try {
      const text = await load();
      await copyTextToClipboard(text);
      setState(L('Copied', 'Kopiert'));
      window.setTimeout(() => setState(''), 1800);
    } catch (err) { setState(getErrorMessage(err, L('Copy failed.', 'Kopieren fehlgeschlagen.'))); }
  };

  const label = (language === 'de' ? item.labelDe : item.labelEn) || item.key;
  const hint = language === 'de' ? item.hintDe : item.hintEn;
  return (
    <div className="app-store-value-row">
      <div className="app-store-value-text">
        <strong>{label}</strong>
        <code>{visible && value ? value : '••••••••••••'}</code>
        {hint ? <small>{hint}</small> : null}
      </div>
      <div className="app-store-value-actions">
        {state ? <small className="app-store-value-state">{state}</small> : null}
        {item.secret !== false ? <button type="button" className="btn-secondary btn-small" onClick={reveal}>{visible ? L('Hide', 'Verbergen') : L('Show', 'Anzeigen')}</button> : null}
        <button type="button" className="btn-primary btn-small" onClick={copy}>{L('Copy', 'Kopieren')}</button>
      </div>
    </div>
  );
}

/** Values read from the app log after installation (e.g. an admin key). */
export function AppOutputValues({ deploymentId, outputs = [], language, onRefresh = null, refreshing = false }) {
  const L = useText(language);
  if (!outputs.length) return null;
  return (
    <div className="app-store-values">
      <div className="app-store-values-head">
        <strong>{L('Important values', 'Wichtige Werte')}</strong>
        {onRefresh ? <button type="button" className="btn-secondary btn-small" onClick={onRefresh} disabled={refreshing}>{refreshing ? L('Reading…', 'Wird gelesen…') : L('Read again from log', 'Erneut aus Log lesen')}</button> : null}
      </div>
      {outputs.map((item) => (item.found === false && !item.value ? (
        <div key={item.key} className="app-store-value-row is-missing">
          <div className="app-store-value-text">
            <strong>{(language === 'de' ? item.labelDe : item.labelEn) || item.key}</strong>
            <small>{L('Not found in the app log yet.', 'Noch nicht im App-Log gefunden.')}</small>
          </div>
        </div>
      ) : <ValueRow key={`${item.key}-${item.value || ''}`} deploymentId={deploymentId} item={item} language={language} initialValue={item.value || ''} />))}
    </div>
  );
}

/** Editable app settings (environment values) of one installation. */
export function AppSettingsPanel({ deploymentId, language, onApplied = null }) {
  const L = useText(language);
  const [settings, setSettings] = useState(null);
  const [form, setForm] = useState({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const apply = (next) => {
    setSettings(next);
    const values = {};
    (next?.variables || []).forEach((variable) => {
      if (!['secret', 'password'].includes(variable.type)) values[variable.key] = variable.value ?? '';
      else if (variable.type === 'password') values[variable.key] = '';
    });
    setForm(values);
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await userApi.getAppStoreDeploymentSettings(deploymentId);
      apply(response.data?.settings || null);
    } catch (err) {
      setError(getErrorMessage(err, L('The app settings could not be loaded.', 'Die App-Einstellungen konnten nicht geladen werden.')));
    } finally {
      setLoading(false);
    }
  }, [deploymentId, L]);

  useEffect(() => { load(); }, [load]);

  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await userApi.saveAppStoreDeploymentSettings(deploymentId, form);
      setNotice(response.data?.changed
        ? L('Saved. The app is restarted with the new settings – follow the progress in the installation log.', 'Gespeichert. Die App wird mit den neuen Einstellungen neu gestartet – den Fortschritt siehst du im Installationsprotokoll.')
        : L('Nothing changed.', 'Keine Änderungen.'));
      if (response.data?.changed) onApplied?.(response.data?.deployment);
      await load();
    } catch (err) {
      setError(getErrorMessage(err, L('The settings could not be saved.', 'Die Einstellungen konnten nicht gespeichert werden.')));
    } finally {
      setBusy(false);
    }
  };

  const refreshOutputs = async () => {
    setRefreshing(true);
    setError('');
    try {
      const response = await userApi.refreshAppStoreOutputs(deploymentId);
      apply(response.data?.settings || settings);
    } catch (err) {
      setError(getErrorMessage(err, L('The log could not be read.', 'Das Log konnte nicht gelesen werden.')));
    } finally {
      setRefreshing(false);
    }
  };

  const exportConfig = async () => {
    setExporting(true);
    setError('');
    try {
      const response = await userApi.exportAppStoreConfig(deploymentId);
      downloadTextFile(response.data?.filename || 'app-config.txt', response.data?.text || '');
    } catch (err) {
      setError(getErrorMessage(err, L('The configuration could not be exported.', 'Die Konfiguration konnte nicht exportiert werden.')));
    } finally {
      setExporting(false);
    }
  };

  if (loading) return <div className="app-store-panel-loading">{L('Loading…', 'Wird geladen…')}</div>;
  const variables = settings?.variables || [];
  const editable = variables.filter((variable) => variable.type !== 'secret');
  const secrets = variables.filter((variable) => variable.type === 'secret' && variable.hasValue);
  const running = ['checking', 'updating'].includes(settings?.updateStatus);

  const newRequired = editable.filter((variable) => variable.isNew && variable.required && !variable.hasValue && !String(form[variable.key] ?? '').trim());
  const hasNotes = !!(settings?.postInstallEn || settings?.postInstallDe || (settings?.postInstallCommands || []).length);

  return (
    <div className="app-store-settings-panel is-clean">
      {error ? <div className="alert alert-danger">{error}</div> : null}
      {notice ? <div className="inline-notice success">{notice}</div> : null}
      {settings?.recipeUpdatePending && editable.some((variable) => variable.isNew) ? (
        <div className="inline-notice info">{L('The app has new settings. Fill them in and save to apply the update.', 'Die App hat neue Einstellungen. Ausfüllen und speichern, um das Update anzuwenden.')}</div>
      ) : null}

      <AppOutputValues deploymentId={deploymentId} outputs={settings?.outputs || []} language={language} onRefresh={refreshOutputs} refreshing={refreshing} />

      {secrets.length ? (
        <div className="app-store-values">
          <div className="app-store-values-head"><strong>{L('Secrets', 'Secrets')}</strong></div>
          {secrets.map((variable) => <ValueRow key={variable.key} deploymentId={deploymentId} item={{ ...variable, hintEn: '', hintDe: '', secret: true }} language={language} />)}
        </div>
      ) : null}

      {editable.length ? (
        <form className="app-store-settings-form" onSubmit={save}>
          <div className="app-store-values-head"><strong>{L('Settings', 'Einstellungen')}</strong></div>
          <div className="clean-form-grid compact two-up">
            {editable.map((variable) => {
              const label = (language === 'de' ? variable.labelDe : variable.labelEn) || variable.key;
              const hint = language === 'de' ? variable.hintDe : variable.hintEn;
              const value = form[variable.key] ?? '';
              const set = (next) => setForm((current) => ({ ...current, [variable.key]: next }));
              return (
                <label key={variable.key} title={hint || undefined}>
                  <span className="app-store-setting-label">
                    {label}{variable.required ? ' *' : ''}
                    {variable.isNew ? <em className="app-store-new-badge">{L('New', 'Neu')}</em> : null}
                  </span>
                  {variable.type === 'select' ? (
                    <PortalSelect value={value} onChange={(event) => set(event.target.value)}>
                      {(variable.options || []).map((option) => <option key={option} value={option}>{option}</option>)}
                    </PortalSelect>
                  ) : variable.type === 'password' ? (
                    <SecretInput
                      value={value}
                      onChange={set}
                      language={language}
                      placeholder={variable.hasValue ? L('Unchanged', 'Unverändert') : ''}
                      generate={!/SMTP|MAIL|IMAP|POP3|API|TOKEN|LICEN[CS]E|OAUTH|CLIENT_SECRET/i.test(`${variable.key} ${variable.labelEn || ''}`)}
                      onReveal={variable.hasValue ? async () => (await userApi.revealAppStoreValue(deploymentId, variable.key)).data?.value || '' : null}
                    />
                  ) : (
                    <input
                      type={variable.type === 'number' ? 'number' : variable.type === 'email' ? 'email' : 'text'}
                      value={value}
                      min={variable.type === 'number' ? variable.min : undefined}
                      max={variable.type === 'number' ? variable.max : undefined}
                      autoComplete="off"
                      onChange={(event) => set(event.target.value)}
                    />
                  )}
                </label>
              );
            })}
          </div>
        </form>
      ) : null}

      {hasNotes ? (
        <details className="app-store-notes-disclosure">
          <summary>{L('After the installation', 'Nach der Installation')}</summary>
          <AppPostInstall notesEn={settings?.postInstallEn} notesDe={settings?.postInstallDe} commands={settings?.postInstallCommands || []} language={language} title={false} />
        </details>
      ) : null}

      <div className="app-store-settings-actions">
        <button type="button" className="btn-secondary btn-small" onClick={exportConfig} disabled={exporting} title={L('All settings, secrets and credentials as a text file', 'Alle Einstellungen, Secrets und Zugangsdaten als Textdatei')}>
          <DownloadIcon size={16} /> {exporting ? '…' : L('Export config', 'Konfiguration exportieren')}
        </button>
        {editable.length ? (
          <button type="button" className="btn-primary" onClick={save} disabled={busy || running || newRequired.length > 0} title={newRequired.length ? L('Fill in the new required fields first', 'Zuerst die neuen Pflichtfelder ausfüllen') : L('Rewrites the configuration and restarts the app', 'Schreibt die Konfiguration neu und startet die App neu')}>
            {busy ? '…' : running ? L('Update running…', 'Update läuft…') : L('Save & restart', 'Speichern & neu starten')}
          </button>
        ) : null}
      </div>
    </div>
  );
}


// Last fetched logs per installation: shown instantly when the panel is
// opened again while the fresh logs load in the background.
const logsCache = new Map();

/** Live logs of the running app (docker compose logs). */
export function AppLogsPanel({ deploymentId, language }) {
  const L = useText(language);
  const [logs, setLogs] = useState(() => logsCache.get(deploymentId) || '');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [tail, setTail] = useState(200);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const boxRef = useRef(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await userApi.getAppStoreDeploymentLogs(deploymentId, tail);
      setLogs(response.data?.logs || '');
      logsCache.set(deploymentId, response.data?.logs || '');
      setError(response.data?.error || '');
    } catch (err) {
      setError(getErrorMessage(err, L('The logs could not be loaded.', 'Die Logs konnten nicht geladen werden.')));
    } finally {
      setLoading(false);
    }
  }, [deploymentId, tail, L]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!autoRefresh) return undefined;
    const timer = window.setInterval(() => { if (document.visibilityState !== 'hidden') load(); }, 5000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, load]);
  useEffect(() => {
    const box = boxRef.current;
    if (box) window.requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
  }, [logs]);

  return (
    <div className="app-store-logs-panel">
      <div className="app-store-logs-toolbar">
        <PortalSelect value={String(tail)} onChange={(event) => setTail(Number(event.target.value))}>
          {[100, 200, 500, 1000].map((count) => <option key={count} value={count}>{L(`Last ${count} lines`, `Letzte ${count} Zeilen`)}</option>)}
        </PortalSelect>
        <button type="button" role="switch" aria-checked={autoRefresh} className={`app-store-switch ${autoRefresh ? 'on' : ''}`} onClick={() => setAutoRefresh((current) => !current)}>
          <span className={`toggle-clean ${autoRefresh ? 'active' : ''}`} aria-hidden="true"><span /></span>
          <span className="app-store-switch-label">{L('Auto refresh', 'Automatisch aktualisieren')}</span>
        </button>
        <button type="button" className="btn-secondary btn-small" onClick={load} disabled={loading}>{loading ? L('Loading…', 'Wird geladen…') : L('Refresh', 'Aktualisieren')}</button>
        <button type="button" className="btn-secondary btn-small" onClick={() => copyTextToClipboard(logs)} disabled={!logs}>{L('Copy', 'Kopieren')}</button>
      </div>
      {error ? <div className="alert alert-danger">{error}</div> : null}
      <pre className="app-store-logs" ref={boxRef}>{logs || (loading ? L('Loading logs…', 'Logs werden geladen…') : L('No log output yet.', 'Noch keine Log-Ausgabe.'))}</pre>
    </div>
  );
}

/** Collapsible logs; only fetched when opened. */
export function AppLogsDisclosure({ deploymentId, language }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="service-app-logs" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{language === 'de' ? 'App-Logs anzeigen' : 'Show app logs'}</summary>
      {open ? <AppLogsPanel deploymentId={deploymentId} language={language} /> : null}
    </details>
  );
}
