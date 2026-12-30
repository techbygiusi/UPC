import React, { useEffect, useMemo, useState } from 'react';
import MarkdownView from './MarkdownView';
import { InlineNotice, EmptyState } from './UiBits';
import { ArrowLeftIcon, GlobeIcon } from './Icons';
import { apiAssetUrl } from '../services/api';
import { AppIcon, AppVerifiedBadge, AppPostInstall, AppImageList, APP_GROUP_LABELS, appCategoryLabel } from './AppStoreShared';

/**
 * 1.5.158: the App Store as a showcase (mockup „A Schaufenster“): a highlight with pictures, then one row
 * of tiles per area. A search or a chosen area shows one grid. A click on a tile opens the detail page
 * with the pictures of the app. Way back: APP_STORE_SHOWCASE=0 (plain grid as before).
 */
const TEXT = {
  en: {
    featured: 'Featured', of: 'of', newest: 'New in the store', apps: 'apps', all: 'All', details: 'Details', install: 'Install', open: 'Open',
    installed: 'Installed', installing: 'Installing', back: 'App Store', whatItDoes: 'What the app does', afterInstall: 'After the installation',
    installation: 'Installation', minimum: 'Minimum', recommended: 'Recommended', address: 'Address', fileManager: 'File manager', yes: 'Yes', no: 'No',
    publisher: 'Project website', source: 'Source', ownApps: 'This portal', images: 'Container images',
    installHint: 'UPC creates a container of its own, installs the app and sets up the access data. Public access is one click away afterwards.',
    updated: 'updated', picture: 'Picture', noMatch: 'No app matches your search.', unavailable: 'Currently not installable (no cluster with enough resources).',
    cores: (n) => `${n} ${n === 1 ? 'core' : 'cores'}`, disk: 'disk', installAgain: 'Install again'
  },
  de: {
    featured: 'Empfohlen', of: 'von', newest: 'Neu im Store', apps: 'Apps', all: 'Alle', details: 'Details', install: 'Installieren', open: 'Öffnen',
    installed: 'Installiert', installing: 'Wird installiert', back: 'App Store', whatItDoes: 'Was die App macht', afterInstall: 'Nach der Installation',
    installation: 'Installation', minimum: 'Mindestens', recommended: 'Empfohlen', address: 'Adresse', fileManager: 'Dateimanager', yes: 'Ja', no: 'Nein',
    publisher: 'Projektseite', source: 'Quelle', ownApps: 'Dieses Portal', images: 'Container-Images',
    installHint: 'UPC legt einen eigenen Container an, installiert die App und richtet die Zugangsdaten ein. Öffentlicher Zugriff ist danach mit einem Klick möglich.',
    updated: 'aktualisiert am', picture: 'Bild', noMatch: 'Keine App passt zu deiner Suche.', unavailable: 'Derzeit nicht installierbar (kein Cluster mit ausreichend Ressourcen).',
    cores: (n) => `${n} ${n === 1 ? 'Kern' : 'Kerne'}`, disk: 'Speicher', installAgain: 'Noch einmal installieren'
  }
};
const ACTIVE = ['queued', 'provisioning', 'installing', 'publishing', 'cancelling'];

const pick = (language, en, de) => (language === 'de' ? (de || en) : (en || de)) || '';
const resources = (app, tx, kind = 'min') => {
  const cores = kind === 'min' ? app.minCores : (app.defaultCores || app.minCores);
  const memory = kind === 'min' ? app.minMemoryMb : (app.defaultMemoryMb || app.minMemoryMb);
  const disk = kind === 'min' ? app.minDiskGb : (app.defaultDiskGb || app.minDiskGb);
  return `${tx.cores(cores)} · ${Math.round(memory / 1024)} GB RAM · ${disk} GB`;
};
const host = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch (_) { return ''; } };
const shotUrl = (shot) => apiAssetUrl(shot?.url || '');
const caption = (shot, language) => pick(language, shot?.captionEn, shot?.captionDe);

/** State of an app for the user: installed (with address), installing or nothing. */
export function useInstallState(deployments) {
  return useMemo(() => {
    const map = new Map();
    (deployments || []).forEach((item) => {
      const key = Number(item.appId);
      if (!key || item.custom) return;
      const current = map.get(key);
      if (item.status === 'ready') { if (!current || current.state !== 'installed') map.set(key, { state: 'installed', url: item.setupPending && item.setupUrl ? item.setupUrl : item.publicUrl || '', deployment: item }); }
      else if (ACTIVE.includes(item.status) && !current) map.set(key, { state: 'installing', deployment: item });
    });
    return map;
  }, [deployments]);
}

function StateLine({ state, tx }) {
  if (!state) return null;
  return <span className={`status-badge ${state.state === 'installed' ? 'success' : 'neutral'} asx-state`}>{state.state === 'installed' ? tx.installed : tx.installing}</span>;
}

function MainAction({ app, state, tx, onInstall, small = true }) {
  const size = small ? ' btn-small' : '';
  if (state?.state === 'installed' && state.url) {
    return <a className={`btn-secondary${size}`} href={state.url} target="_blank" rel="noopener noreferrer" onClick={(event) => event.stopPropagation()}>{tx.open}</a>;
  }
  if (state?.state === 'installing') return null;
  return (
    <button type="button" className={`btn-primary${size}`} disabled={!app.available} title={app.available ? undefined : tx.unavailable}
      onClick={(event) => { event.stopPropagation(); onInstall(app); }}>{tx.install}</button>
  );
}

function AppTile({ app, state, language, tx, onDetails, onInstall }) {
  const shot = (app.screenshots || [])[0];
  const open = () => onDetails(app);
  return (
    <article className={`asx-tile${app.available ? '' : ' is-unavailable'}`} role="link" tabIndex={0} aria-label={app.name}
      onClick={open} onKeyDown={(event) => { if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) { event.preventDefault(); open(); } }}>
      <div className={`asx-tile-media${shot ? ' has-shot' : ''}`}>
        {shot ? <img src={shotUrl(shot)} alt="" loading="lazy" decoding="async" /> : null}
        <span className="asx-tile-mark"><AppIcon src={app.logoUrl} name={app.name} size={shot ? 36 : 56} /></span>
      </div>
      <div className="asx-tile-body">
        <div className="asx-tile-title">
          <div>
            <h3>{app.name}</h3>
            {app.category ? <small className="asx-kicker">{appCategoryLabel(app.category, language)}</small> : null}
          </div>
          {app.verified ? <AppVerifiedBadge language={language} /> : null}
        </div>
        <p>{pick(language, app.summaryEn, app.summaryDe)}</p>
        <div className="asx-tile-foot">
          {state ? <StateLine state={state} tx={tx} /> : <small className="asx-req">{resources(app, tx)}</small>}
          <MainAction app={app} state={state} tx={tx} onInstall={onInstall} />
        </div>
      </div>
    </article>
  );
}

function Highlight({ apps, installState, language, tx, onDetails, onInstall }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => { if (index >= apps.length) setIndex(0); }, [apps.length, index]);
  useEffect(() => {
    if (apps.length < 2 || paused) return undefined;
    const timer = window.setInterval(() => setIndex((value) => (value + 1) % apps.length), 9000);
    return () => window.clearInterval(timer);
  }, [apps.length, paused]);
  const app = apps[index] || apps[0];
  if (!app) return null;
  const state = installState.get(Number(app.id));
  const shot = (app.screenshots || [])[0];
  return (
    <section className="asx-hero" aria-roledescription="carousel" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
      <div className="asx-hero-text">
        <small className="asx-kicker is-accent">{tx.featured}{apps.length > 1 ? ` · ${index + 1} ${tx.of} ${apps.length}` : ''}</small>
        <div className="asx-hero-name">
          <AppIcon src={app.logoUrl} name={app.name} size={52} />
          <div>
            <h2>{app.name}</h2>
            {app.category ? <small className="asx-kicker">{appCategoryLabel(app.category, language)}</small> : null}
          </div>
        </div>
        <p>{pick(language, app.summaryEn, app.summaryDe)}</p>
        <small className="asx-req">{tx.minimum} {resources(app, tx)}</small>
        <StateLine state={state} tx={tx} />
        <div className="asx-hero-foot">
          {apps.length > 1 ? (
            <div className="asx-dots" role="tablist">
              {apps.map((item, dot) => (
                <button key={item.id} type="button" role="tab" aria-selected={dot === index} aria-label={item.name} className={dot === index ? 'is-active' : ''} onClick={() => setIndex(dot)} />
              ))}
            </div>
          ) : <span />}
          <div className="asx-actions">
            <button type="button" className="btn-secondary" onClick={() => onDetails(app)}>{tx.details}</button>
            <MainAction app={app} state={state} tx={tx} onInstall={onInstall} small={false} />
          </div>
        </div>
      </div>
      <button type="button" className="asx-hero-media" onClick={() => onDetails(app)} aria-label={`${tx.details}: ${app.name}`}>
        {shot ? <img src={shotUrl(shot)} alt={caption(shot, language)} decoding="async" /> : <span className="asx-hero-mark"><AppIcon src={app.logoUrl} name={app.name} size={96} /></span>}
      </button>
    </section>
  );
}

/** Showcase: highlight, newest apps, one row per area. With search or area: one grid. */
export function AppShowcase({ apps, filtered, grouping, categories, category, setCategory, query, installState, language, onDetails, onInstall }) {
  const tx = TEXT[language === 'de' ? 'de' : 'en'];
  const labels = APP_GROUP_LABELS[language === 'de' ? 'de' : 'en'];
  const browsing = !!category || !!query.trim();
  const tile = (app) => <AppTile key={app.id} app={app} state={installState.get(Number(app.id))} language={language} tx={tx} onDetails={onDetails} onInstall={onInstall} />;

  const featured = useMemo(() => {
    // chosen by the administrator (Admin › App Store › app › „Show in the highlight“), in catalog order
    const chosen = apps.filter((app) => app.featured);
    if (chosen.length) return chosen.slice(0, 5);
    const withShots = apps.filter((app) => (app.screenshots || []).length);
    const fresh = withShots.filter((app) => !installState.has(Number(app.id)) && app.available);
    return (fresh.length >= 2 ? fresh : withShots).slice().sort((a, b) => Number(!!b.verified) - Number(!!a.verified) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))).slice(0, 3);
  }, [apps, installState]);
  // „New in the store“ only when the newest apps really differ from the rest (not all saved at the same time)
  const newest = useMemo(() => {
    const sorted = apps.slice().sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    if (sorted.length <= 8 || String(sorted[3]?.updatedAt || '').slice(0, 10) === String(sorted[sorted.length - 1]?.updatedAt || '').slice(0, 10)) return [];
    return sorted.slice(0, 4);
  }, [apps]);

  if (browsing) {
    if (!filtered.length) return <EmptyState title={tx.noMatch} text="" />;
    return <div className="asx-grid">{filtered.map(tile)}</div>;
  }
  return (
    <>
      {featured.length ? <Highlight apps={featured} installState={installState} language={language} tx={tx} onDetails={onDetails} onInstall={onInstall} /> : null}
      {newest.length ? (
        <section className="asx-section">
          <header className="asx-section-head"><h3>{tx.newest}</h3></header>
          <div className="asx-grid is-row">{newest.map(tile)}</div>
        </section>
      ) : null}
      {categories.map((key) => {
        const list = apps.filter((app) => grouping.groupOf(app) === key);
        if (!list.length) return null;
        return (
          <section key={key} className="asx-section">
            <header className="asx-section-head">
              <h3>{labels[key]}</h3>
              <small>{list.length} {tx.apps}</small>
              {list.length > 4 ? <button type="button" className="asx-more" onClick={() => setCategory(key)}>{tx.all} {list.length}</button> : null}
            </header>
            <div className="asx-grid is-row">{list.slice(0, 4).map(tile)}</div>
          </section>
        );
      })}
    </>
  );
}

function Gallery({ app, language }) {
  const shots = app.screenshots || [];
  const [index, setIndex] = useState(0);
  if (!shots.length) return null;
  const current = shots[Math.min(index, shots.length - 1)];
  const text = caption(current, language);
  // 1.5.161: the thumbnails stand beside the picture in exactly its height (up to three fill it, more
  // scroll inside), the caption below both. Before, two 16:10 thumbnails ended far above the picture.
  return (
    <div className={`asx-gallery${shots.length > 1 ? '' : ' is-single'}`} style={{ '--asx-thumb-rows': Math.min(Math.max(shots.length, 1), 3) }}>
      <img className="asx-gallery-main" src={shotUrl(current)} alt={text || app.name} decoding="async" />
      {text ? <p className="asx-gallery-caption">{text}</p> : null}
      {shots.length > 1 ? (
        <div className="asx-gallery-thumbs">
          <div className="asx-gallery-strip">
            {shots.map((shot, dot) => (
              <button key={shot.id || dot} type="button" className={dot === index ? 'is-active' : ''} aria-label={`${TEXT[language === 'de' ? 'de' : 'en'].picture} ${dot + 1}`} aria-pressed={dot === index} onClick={() => setIndex(dot)}>
                <img src={shotUrl(shot)} alt="" loading="lazy" decoding="async" />
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Detail page of an app (replaces the details popup). */
export function AppDetailPage({ app, state, language, onBack, onInstall }) {
  const tx = TEXT[language === 'de' ? 'de' : 'en'];
  const description = pick(language, app.descriptionEn, app.descriptionDe) || pick(language, app.summaryEn, app.summaryDe);
  const updated = app.updatedAt ? new Date(String(app.updatedAt).replace(' ', 'T') + (String(app.updatedAt).includes('Z') || String(app.updatedAt).includes('+') ? '' : 'Z')) : null;
  const ports = (app.ports || []).map((port) => `${port.name} · ${String(port.protocol || 'tcp').toUpperCase()} ${port.targetPort}`);
  const hasAfter = pick(language, app.postInstallEn, app.postInstallDe) || (app.postInstallCommands || []).length;
  return (
    <div className="asx-detail">
      <nav className="asx-crumbs" aria-label="Breadcrumb">
        <button type="button" className="asx-back" onClick={onBack} aria-label={tx.back}><ArrowLeftIcon size={18} /></button>
        <button type="button" className="asx-crumb" onClick={onBack}>{tx.back}</button>
        <span aria-hidden="true">›</span>
        <strong>{app.name}</strong>
      </nav>
      <header className="asx-detail-head">
        <AppIcon src={app.logoUrl} name={app.name} size={72} logo />
        <div>
          <h2>{app.name}</h2>
          <div className="asx-detail-meta">
            {app.category ? <small className="asx-kicker">{appCategoryLabel(app.category, language)}</small> : null}
            {app.verified ? <AppVerifiedBadge language={language} /> : null}
            {updated && !Number.isNaN(updated.getTime()) ? <small>{tx.updated} {updated.toLocaleDateString(language === 'de' ? 'de-DE' : 'en-GB')}</small> : null}
            <StateLine state={state} tx={tx} />
          </div>
        </div>
      </header>
      <Gallery app={app} language={language} />
      <div className="asx-detail-cols">
        <section className="asx-panel">
          <h3>{tx.whatItDoes}</h3>
          {description ? <div className="app-store-description"><MarkdownView content={description} language={language} /></div> : null}
          {hasAfter ? <AppPostInstall notesEn={app.postInstallEn} notesDe={app.postInstallDe} commands={app.postInstallCommands} language={language} preview ports={app.ports} slug={app.slug} title={tx.afterInstall} /> : null}
          {(app.images || []).length ? <AppImageList images={app.images} language={language} /> : null}
        </section>
        <section className="asx-panel asx-install">
          <h3>{tx.installation}</h3>
          <dl className="asx-kv">
            <div><dt>{tx.minimum}</dt><dd>{resources(app, tx)}</dd></div>
            {app.defaultCores && (app.defaultCores !== app.minCores || app.defaultMemoryMb !== app.minMemoryMb || app.defaultDiskGb !== app.minDiskGb) ? <div><dt>{tx.recommended}</dt><dd>{resources(app, tx, 'default')}</dd></div> : null}
            {ports.length ? <div><dt>{tx.address}</dt><dd><GlobeIcon size={14} /> {ports.join(', ')}</dd></div> : null}
            <div><dt>{tx.fileManager}</dt><dd>{app.fileManager ? tx.yes : tx.no}</dd></div>
            <div><dt>{tx.source}</dt><dd>{app.sourceName || tx.ownApps}</dd></div>
            {app.websiteUrl ? <div><dt>{tx.publisher}</dt><dd><a href={app.websiteUrl} target="_blank" rel="noopener noreferrer">{host(app.websiteUrl) || app.websiteUrl}</a></dd></div> : null}
          </dl>
          <p className="asx-hint">{tx.installHint}</p>
          {!app.available ? <InlineNotice tone="warning" persistent>{tx.unavailable}</InlineNotice> : null}
          <div className="form-actions">
            {state?.state === 'installed' && state.url ? <a className="btn-secondary" href={state.url} target="_blank" rel="noopener noreferrer">{tx.open}</a> : null}
            <button type="button" className="btn-primary" onClick={() => onInstall(app)} disabled={!app.available}>{state?.state === 'installed' ? tx.installAgain : tx.install}</button>
          </div>
        </section>
      </div>
    </div>
  );
}
