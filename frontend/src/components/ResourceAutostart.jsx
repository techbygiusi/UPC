import React, { useEffect, useState } from 'react';
import { userApi, getErrorMessage } from '../services/api';
import { InlineNotice, DetailPanel } from './UiBits';

const TEXT = {
  en: {
    title: 'Automatic start',
    subtitle: 'Choose whether this should start automatically when its Proxmox node boots.',
    label: 'Start automatically on node boot',
    hintOn: 'Enabled. Proxmox starts it automatically after the node boots.',
    hintOff: 'Disabled. It stays stopped after a node boot until it is started manually.',
    loadFailed: 'Automatic start setting could not be loaded.',
    saveFailed: 'Automatic start setting could not be changed.',
    savedOn: 'Automatic start enabled.',
    savedOff: 'Automatic start disabled.'
  },
  de: {
    title: 'Automatisch starten',
    subtitle: 'Lege fest, ob er beim Start seiner Proxmox-Node automatisch gestartet werden soll.',
    label: 'Beim Start der Node automatisch starten',
    hintOn: 'Aktiviert. Proxmox startet ihn nach dem Start der Node automatisch.',
    hintOff: 'Deaktiviert. Er bleibt nach einem Node-Start gestoppt, bis er manuell gestartet wird.',
    loadFailed: 'Die Autostart-Einstellung konnte nicht geladen werden.',
    saveFailed: 'Die Autostart-Einstellung konnte nicht geändert werden.',
    savedOn: 'Automatischer Start aktiviert.',
    savedOff: 'Automatischer Start deaktiviert.'
  }
};

export default function ResourceAutostart({ resource, language = 'en', mac = false }) {
  const text = TEXT[language === 'de' ? 'de' : 'en'];
  const [enabled, setEnabled] = useState(false);
  const [canManage, setCanManage] = useState(resource?.canManageAutostart === true);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setNotice('');
    userApi.getResourceAutostart(resource.id)
      .then((response) => {
        if (!active) return;
        setEnabled(response.data?.enabled === true);
        setCanManage(response.data?.canManage === true);
      })
      .catch((err) => {
        if (active) setError(getErrorMessage(err, text.loadFailed));
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [resource.id, text.loadFailed]);

  const change = async (nextEnabled) => {
    if (!canManage || busy || loading) return;
    const previous = enabled;
    setEnabled(nextEnabled);
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await userApi.setResourceAutostart(resource.id, nextEnabled);
      const saved = response.data?.enabled === true;
      setEnabled(saved);
      setNotice(saved ? text.savedOn : text.savedOff);
    } catch (err) {
      setEnabled(previous);
      setError(getErrorMessage(err, text.saveFailed));
    } finally {
      setBusy(false);
    }
  };

  if (mac) {
    return (
      <div className="mac-access">
        {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
        {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
        <h2 className="mac-section-title">{text.title}</h2>
        <dl className="mac-list mac-form-list">
          <div className="mac-toggle-row">
            <dt><span>{text.label}</span><small>{enabled ? text.hintOn : text.hintOff}</small></dt>
            <dd><button type="button" role="switch" aria-checked={enabled} aria-label={text.label} className={`toggle-clean ${enabled ? 'active' : ''}`} disabled={!canManage || busy || loading} onClick={() => change(!enabled)}><span /></button></dd>
          </div>
        </dl>
      </div>
    );
  }

  return (
    <DetailPanel title={text.title} hint={text.subtitle}>
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
      <div className="svc-setting-row">
        <div className="toggle-text">
          <strong>{text.label}</strong>
          <small>{enabled ? text.hintOn : text.hintOff}</small>
        </div>
        <span className={`toggle-switch ${enabled ? 'is-on' : ''} ${busy || loading ? 'is-busy' : ''}`}>
          <input
            type="checkbox"
            checked={enabled}
            disabled={!canManage || busy || loading}
            onChange={(event) => change(event.target.checked)}
            aria-label={text.label}
          />
          <span className="toggle-knob" aria-hidden="true" />
        </span>
      </div>
    </DetailPanel>
  );
}
