import React, { useCallback, useEffect, useState } from 'react';
import { presenceApi, getErrorMessage } from '../services/api';
import { auditActionLabel } from '../utils/auditActions';
import '../styles/dashboardTiles.css';

/*
 * 1.5.158: who is using the portal right now (administrators, "Share with friends").
 * Data: GET /admin/presence (kept in the memory of the backend, see services/presenceService.js).
 * Shown as the module "Active now" in Admin › Overview and as a column in Admin › Users.
 */
const REFRESH_MS = 20000;

export function usePresence(enabled = true) {
  const [state, setState] = useState({ data: null, error: '' });
  const load = useCallback(async () => {
    try {
      const response = await presenceApi.list();
      setState({ data: response.data || null, error: '' });
    } catch (err) {
      setState((current) => ({ data: current.data, error: getErrorMessage(err, 'Not available') }));
    }
  }, []);
  useEffect(() => {
    if (!enabled) return undefined;
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [enabled, load]);
  return { ...state, reload: load };
}

const USER_TABS = {
  dashboard: ['Dashboard', 'Dashboard'], services: ['Server', 'Servers'], apps: ['Apps', 'Apps'], appstore: ['App Store', 'App Store'],
  'public-access': ['Öffentlicher Zugriff', 'Public Access'], backups: ['Backups', 'Backups'], updates: ['Updates', 'Updates'],
  tasks: ['Aufgaben', 'Tasks'], logs: ['Logs', 'Logs'], settings: ['Einstellungen', 'Settings'], ipam: ['IP-Adressen', 'IP addresses'], racks: ['Racks', 'Racks'],
};
const ADMIN_TABS = {
  overview: ['Übersicht', 'Overview'], services: ['Server', 'Servers'], apps: ['Apps', 'Apps'], users: ['Benutzer', 'Users'], groups: ['Gruppen', 'Groups'],
  clusters: ['Cluster', 'Clusters'], templates: ['Vorlagen', 'Templates'], selfservice: ['Self-Service', 'Self-Service'], backups: ['Backups', 'Backups'],
  'node-backups': ['Node-Backups', 'Node backups'], updates: ['Node-Updates', 'Node updates'], pbs: ['Backup Server', 'Backup Server'], healthdisplay: ['Dashboard', 'Dashboard'],
  appstore: ['App Store', 'App Store'], maintenance: ['Wartung', 'Maintenance'], audit: ['Audit-Log', 'Audit Log'], email: ['E-Mail', 'Email'], pangolin: ['Pangolin', 'Pangolin'],
  hermes: ['Orion', 'Orion'], orion: ['Orion', 'Orion'], sso: ['Pocket ID', 'Pocket ID'], settings: ['Benutzereinstellungen', 'User settings'], portalsettings: ['Portal-Einstellungen', 'Portal settings'],
};
const words = (key) => String(key || '').replace(/[-_]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
const pick = (table, key, de) => (table[key] ? table[key][de ? 0 : 1] : words(key));

/** Readable place: "Server › web01", "Administration › Benutzer", "Konsole › web01". */
export function placeLabel(place, de) {
  if (!place) return '';
  const name = place.resourceName || '';
  const join = (...parts) => parts.filter(Boolean).join(' › ');
  switch (place.view) {
    case 'user': return join(pick(USER_TABS, place.tab, de), name);
    case 'admin': return join(de ? 'Administration' : 'Administration', pick(ADMIN_TABS, place.tab, de), name);
    case 'console': return join(de ? 'Konsole' : 'Console', name);
    case 'files': return join(de ? 'Dateimanager' : 'File manager', name);
    case 'appfiles': return de ? 'Dateien einer App' : 'Files of an app';
    case 'board': return de ? 'Startseite' : 'Home';
    default: return de ? 'Portal' : 'Portal';
  }
}

const toDate = (value) => {
  if (!value) return null;
  const text = String(value);
  const date = new Date(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(text) ? `${text.replace(' ', 'T')}Z` : text);
  return Number.isNaN(date.getTime()) ? null : date;
};
/** "seit 4 min", "seit 10:42" */
export function sinceLabel(value, de, now = Date.now()) {
  const date = toDate(value);
  if (!date) return '';
  const minutes = Math.max(Math.round((now - date.getTime()) / 60000), 0);
  if (minutes < 1) return de ? 'gerade eben' : 'just now';
  if (minutes < 60) return de ? `seit ${minutes} min` : `for ${minutes} min`;
  return de ? `seit ${date.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}` : `since ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}
/** "zuletzt heute 09:12", "zuletzt 24.12." for users without an open tab */
export function lastSeenLabel(value, de) {
  const date = toDate(value);
  if (!date) return de ? 'noch nie angemeldet' : 'never signed in';
  const today = new Date();
  const time = date.toLocaleTimeString(de ? 'de-DE' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
  if (date.toDateString() === today.toDateString()) return de ? `zuletzt heute ${time}` : `last seen today ${time}`;
  const day = date.toLocaleDateString(de ? 'de-DE' : 'en-GB', { day: '2-digit', month: '2-digit', year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
  return de ? `zuletzt ${day}` : `last seen ${day}`;
}

/** Status of one user for lists: { tone: 'ok'|'idle'|'off', label, place } */
export function userPresence(data, userId, de) {
  if (!data?.enabled) return null;
  const entry = (data.users || []).find((item) => String(item.id) === String(userId));
  if (entry) {
    return {
      tone: entry.active ? 'ok' : 'idle',
      label: entry.active ? (de ? 'Aktiv' : 'Active') : (de ? 'Inaktiv' : 'Idle'),
      place: placeLabel(entry.place, de),
      since: sinceLabel(entry.since, de)
    };
  }
  return { tone: 'off', label: 'Offline', place: lastSeenLabel(data.lastSeen?.[String(userId)], de), since: '' };
}

const MAX_ROWS = 5;

/** Body of the module "Active now" (without the card). */
export function ActiveNowBody({ state, de, selfId = null, onOpenUser = null, onOpenUsers = null }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(timer); }, []);
  const { data, error } = state;
  if (!data && error) return <p className="dt-row-side is-danger">{error}</p>;
  if (!data) return <p className="dt-soft">{de ? 'Lädt…' : 'Loading…'}</p>;
  if (!data.enabled) {
    return <p className="dt-empty">{data.reason === 'off'
      ? (de ? 'Die Anzeige ist auf diesem Portal ausgeschaltet (PRESENCE=0).' : 'This portal does not show activity (PRESENCE=0).')
      : (de ? 'Nur bei „Share with friends“.' : 'Only with “Share with friends”.')}</p>;
  }
  const users = data.users || [];
  const shown = users.slice(0, MAX_ROWS);
  const rest = users.length - shown.length;
  const idleText = data.idleCount ? (de ? `, ${data.idleCount} inaktiv` : `, ${data.idleCount} idle`) : '';
  const hint = de ? `Inaktiv: Tab offen, aber ${data.idleMinutes || 5} min ohne Klick oder Taste.` : `Idle: tab open, but no click or key press for ${data.idleMinutes || 5} min.`;
  return (
    <div className="dt-body dt-active-now">
      <p className="dt-big" title={hint}><strong>{data.activeCount}</strong><span>{de ? 'aktiv' : 'active'}{idleText}</span></p>
      {shown.length ? (
        <div className="dt-active-table" role="table" aria-label={de ? 'Gerade aktiv' : 'Active now'}>
          <div className="dt-active-line is-head" role="row">
            <span role="columnheader">{de ? 'Benutzer' : 'User'}</span>
            <span role="columnheader">{de ? 'Seite' : 'Page'}</span>
            <span role="columnheader">{de ? 'Dort seit' : 'There for'}</span>
            <span role="columnheader">{de ? 'Gerät' : 'Device'}</span>
            <span role="columnheader">{de ? 'Letzte Aktion' : 'Last action'}</span>
          </div>
          {shown.map((item) => {
            const action = item.lastAction ? auditActionLabel(item.lastAction.action, de ? 'de' : 'en') : '';
            const self = selfId !== null && String(item.id) === String(selfId);
            const name = `${item.name}${self ? (de ? ' (du)' : ' (you)') : ''}`;
            const place = placeLabel(item.place, de);
            const device = [item.devices?.[0], item.tabs > 1 ? (de ? `${item.tabs} Tabs` : `${item.tabs} tabs`) : ''].filter(Boolean).join(' · ');
            return (
              <div className={`dt-active-line ${item.active ? '' : 'is-idle'}`.trim()} role="row" key={item.id}>
                <span className="dt-active-name" role="cell">
                  <i className={`dt-dot ${item.active ? 'is-ok' : 'is-off'}`} aria-hidden="true" />
                  {onOpenUser && !self ? <button type="button" className="dt-link" onClick={() => onOpenUser(item.id)} title={item.email}>{name}</button> : <span title={item.email}>{name}</span>}
                  {!item.active ? <small>{de ? 'inaktiv' : 'idle'}</small> : null}
                </span>
                <span className="dt-active-place" role="cell" title={place}>{place}</span>
                <span role="cell">{sinceLabel(item.since, de, now).replace(/^(seit|for) /, '')}</span>
                <span role="cell" title={device}>{device || '—'}</span>
                <span role="cell" title={action}>{action || '—'}</span>
              </div>
            );
          })}
        </div>
      ) : <p className="dt-empty">{de ? 'Gerade ist niemand angemeldet.' : 'Nobody is signed in right now.'}</p>}
      {rest > 0 || onOpenUsers ? (
        <div className="dt-actions">
          {rest > 0 ? <span className="dt-soft dt-active-more">{de ? `+${rest} weitere` : `+${rest} more`}</span> : null}
          {onOpenUsers ? <button type="button" className="btn-secondary btn-small" onClick={onOpenUsers}>{de ? 'Benutzer öffnen' : 'Open users'}</button> : null}
        </div>
      ) : null}
    </div>
  );
}
