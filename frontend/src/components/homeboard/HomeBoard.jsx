import React, { useEffect, useMemo, useState } from 'react';
import { AppIcon, appCategoryLabel } from '../AppStoreShared';
import SegmentBar from '../SegmentBar';
import { InlineNotice } from '../UiBits';
import { safeHttpUrl } from '../../utils/safeUrl';
import '../../styles/homeBoard.css';

// 1.5.158: the start page itself. Used by /board, by the menu item "Home" and by the preview in the administration.
// It only draws what the server sent (homeBoardService.boardFor decides who sees what).

const FIXED_GROUPS = { Servers: ['Servers', 'Server'], Links: ['Links', 'Links'] };
export function groupLabel(group, language) {
  if (group.name) return group.name;
  const fixed = FIXED_GROUPS[group.category];
  return fixed ? fixed[language === 'de' ? 1 : 0] : appCategoryLabel(group.category || 'Apps', language);
}

function uptimeText(seconds, de) {
  const value = Number(seconds) || 0;
  if (value >= 86400) return `${Math.floor(value / 86400)} ${de ? 'T' : 'd'}`;
  if (value >= 3600) return `${Math.floor(value / 3600)} h`;
  return `${Math.max(1, Math.floor(value / 60))} min`;
}

// How many of `columns` columns every group takes: free columns go to the groups that have apps for them.
export function groupSpans(sizes, columns) {
  const spans = sizes.map(() => 1);
  for (let start = 0; start < sizes.length; start += columns) {
    const row = sizes.slice(start, start + columns);
    for (let rest = columns - row.length; rest > 0; rest -= 1) {
      let widest = -1;
      row.forEach((size, index) => {
        const at = start + index;
        if (size > spans[at] && (widest < 0 || size / spans[at] > sizes[widest] / spans[widest])) widest = at;
      });
      if (widest < 0) break;
      spans[widest] += 1;
    }
  }
  return spans;
}

// a page with only a few apps gets fewer, wider columns instead of an empty half
function usedColumns(spans, columns) {
  return spans.length > columns ? columns : Math.min(columns, Math.max(2, spans.reduce((sum, span) => sum + span, 0)));
}

function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 5000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function greeting(hour, de) {
  if (hour < 5) return de ? 'Gute Nacht' : 'Good night';
  if (hour < 11) return de ? 'Guten Morgen' : 'Good morning';
  if (hour < 18) return de ? 'Guten Tag' : 'Good afternoon';
  return de ? 'Guten Abend' : 'Good evening';
}

function StatusLine({ apps, de }) {
  const known = apps.filter((app) => app.status === 'running' || app.status === 'stopped');
  if (!known.length) return null;
  const off = known.filter((app) => app.status === 'stopped');
  const running = known.length - off.length;
  if (!off.length) return <p>{known.length === 1 ? (de ? 'Alles läuft.' : 'Everything is running.') : (de ? `Alle ${known.length} Apps laufen.` : `All ${known.length} apps are running.`)}</p>;
  const names = off.length <= 2 ? off.map((app) => app.name).join(de ? ' und ' : ' and ') : (de ? `${off.length} Apps` : `${off.length} apps`);
  const verb = off.length === 1 ? (de ? 'ist aus' : 'is off') : (de ? 'sind aus' : 'are off');
  return <p>{de ? `${running} von ${known.length} Apps laufen.` : `${running} of ${known.length} apps are running.`} <span className="hb-off">{names} {verb}.</span></p>;
}

function Tile({ item, de }) {
  const url = safeHttpUrl(item.url);
  const off = item.status === 'stopped';
  const description = off ? (de ? 'Ausgeschaltet' : 'Switched off') : (de ? item.descriptionDe : item.descriptionEn);
  const values = item.values ? [
    [`${item.values.cpu} %`, 'CPU'], [`${item.values.memory} %`, 'RAM'],
    ...(item.values.uptime ? [[uptimeText(item.values.uptime, de), de ? 'läuft seit' : 'uptime']] : [])
  ] : [];
  const body = (
    <>
      <span className="hb-tile-top">
        <AppIcon src={item.logo} name={item.name} size={44} />
        <span className="hb-tile-text"><strong>{item.name}</strong>{description ? <small>{description}</small> : null}</span>
        {item.status ? <i className={`hb-lamp is-${item.status}`} title={{ running: de ? 'Läuft' : 'Running', stopped: de ? 'Aus' : 'Off' }[item.status] || (de ? 'Status unbekannt' : 'Status unknown')} /> : null}
      </span>
      {values.length ? <span className="hb-values">{values.map(([value, label]) => <span key={label}><b>{value}</b><small>{label}</small></span>)}</span> : null}
    </>
  );
  const className = `hb-tile${off ? ' is-off' : ''}`;
  return url ? <a className={className} href={url} target="_blank" rel="noopener noreferrer">{body}</a> : <div className={className}>{body}</div>;
}

export default function HomeBoard({ board, language = 'en', embedded = false, action = null }) {
  const de = language === 'de';
  const now = useNow();
  const [query, setQuery] = useState('');
  const blocks = board.blocks || {};
  const q = query.trim().toLowerCase();
  const allGroups = board.groups || [];
  const groups = useMemo(() => allGroups.filter((group) => !group.links).map((group) => ({
    ...group,
    label: groupLabel(group, language),
    items: group.items.filter((item) => !q || `${item.name} ${item.descriptionEn} ${item.descriptionDe} ${groupLabel(group, language)}`.toLowerCase().includes(q))
  })).filter((group) => group.items.length), [allGroups, q, language]);
  const linkGroup = allGroups.find((group) => group.links);
  const links = (linkGroup?.items || []).filter((item) => safeHttpUrl(item.url) && (!q || item.name.toLowerCase().includes(q)));
  const apps = allGroups.flatMap((group) => group.items).filter((item) => item.kind === 'app');
  const sizes = groups.map((group) => group.items.length);
  const wide = groupSpans(sizes, 4);
  const medium = groupSpans(sizes, 2);
  const usage = blocks.usage ? board.usage : null;
  const meters = usage ? [
    [`${usage.cpu} %`, 'CPU', usage.cpu], [`${usage.memory} %`, 'RAM', usage.memory], [`${usage.storage} %`, de ? 'Speicher' : 'Storage', usage.storage],
    ...(usage.backups ? [[de ? `${usage.backups.saved} von ${usage.backups.total}` : `${usage.backups.saved} of ${usage.backups.total}`, de ? 'gesichert, letzte 7 Tage' : 'backed up, last 7 days', (usage.backups.saved / usage.backups.total) * 100, true]] : [])
  ] : [];
  const tone = (value) => (value >= 90 ? 'high' : value >= 75 ? 'mid' : '');
  const openFirst = (event) => {
    if (event.key !== 'Enter' || !q) return;
    const first = safeHttpUrl([...groups.flatMap((group) => group.items), ...links].find((item) => safeHttpUrl(item.url))?.url);
    if (first) window.open(first, '_blank', 'noopener,noreferrer');
  };
  const nodes = blocks.nodes ? (board.nodes || []) : [];
  const hasHead = blocks.greeting || blocks.clock || action;
  const name = board.viewer?.name ? `, ${String(board.viewer.name).split(' ')[0]}` : '';

  return (
    <div className={`hb${embedded ? ' is-embedded' : ''}`} data-no-i18n="true">
      <div className="hb-inner">
        {hasHead ? (
          <header className="hb-head">
            {blocks.greeting ? <div><h1>{greeting(now.getHours(), de)}{name}</h1><StatusLine apps={apps} de={de} /></div> : <span />}
            <div className="hb-side">
              {blocks.clock ? <div className="hb-clock"><strong>{now.toLocaleTimeString(de ? 'de-DE' : 'en-GB', { hour: '2-digit', minute: '2-digit' })}</strong><span>{now.toLocaleDateString(de ? 'de-DE' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</span></div> : null}
              {action}
            </div>
          </header>
        ) : null}
        {board.maintenance ? <InlineNotice tone="warning" persistent>{`${board.maintenance.title}${board.maintenance.message ? `: ${board.maintenance.message}` : ''}`}</InlineNotice> : null}
        {meters.length ? <div className="hb-meters">{meters.map(([value, label, part, good]) => <div key={label}><b>{value}</b><span>{label}</span><SegmentBar value={part} count={24} tone={good ? (part < 100 ? 'mid' : '') : tone(part)} label={label} /></div>)}</div> : null}
        {blocks.search && apps.length ? <input className="hb-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={openFirst} placeholder={de ? 'App suchen' : 'Search apps'} aria-label={de ? 'App suchen' : 'Search apps'} /> : null}
        {groups.length ? (
          <div className="hb-groups" style={{ '--hb-cols': usedColumns(wide, 4) }}>
            {groups.map((group, index) => (
              <section key={group.id} style={{ '--hb-wide': wide[index], '--hb-medium': medium[index] }}>
                <h2>{group.label}</h2>
                <div className="hb-tiles">{group.items.map((item) => <Tile key={item.id} item={item} de={de} />)}</div>
              </section>
            ))}
          </div>
        ) : null}
        {!groups.length && !links.length ? <p className="hb-empty">{q ? (de ? 'Keine App gefunden.' : 'No app found.') : board.viewer?.role === 'guest' ? (de ? 'Hier ist noch nichts öffentlich.' : 'Nothing is public here yet.') : (de ? 'Hier ist noch keine App.' : 'There is no app here yet.')}</p> : null}
        {nodes.length || links.length ? (
          <div className={`hb-foot${nodes.length && links.length ? ' is-split' : ''}`}>
            {nodes.length ? (
              <section><h2>Nodes</h2><div className="hb-nodes">{nodes.map((node) => (
                <div key={node.name}>
                  <strong><i className={`hb-lamp is-${node.online ? 'running' : 'stopped'}`} />{node.name}</strong>
                  {node.online ? <><span><small>CPU {node.cpu} %</small><SegmentBar value={node.cpu} count={20} tone={tone(node.cpu)} label={`${node.name} CPU`} /></span><span><small>RAM {node.memory} %</small><SegmentBar value={node.memory} count={20} tone={tone(node.memory)} label={`${node.name} RAM`} /></span></> : <span className="hb-off">Offline</span>}
                </div>
              ))}</div></section>
            ) : null}
            {links.length ? <section><h2>{groupLabel(linkGroup, language)}</h2><div className="hb-links">{links.map((item) => <a key={item.id} href={safeHttpUrl(item.url)} target="_blank" rel="noopener noreferrer">{item.name}</a>)}</div></section> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
