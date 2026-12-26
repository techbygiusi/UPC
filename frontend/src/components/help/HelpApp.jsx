import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SearchIcon, ChevronRightIcon, ChevronDownIcon } from '../Icons';
import { HELP_ARTICLES, HELP_GROUPS, ARTICLE_ALIASES } from './helpContent';
import '../../styles/helpNeon.css';
import { withEditionHelp } from '../../editions';

/**
 * 1.4.154: user documentation (Help page, reachable through the search and Settings).
 * Content lives in helpContent.js, screenshots in public/help/<lang>/<theme>/classic/<name>.jpg.
 * 1.5.47: only the classic chapters remain (the desktop look was removed).
 */


// 1.4.157: screenshots exist per language and theme (public/help/<lang>/<light|dark>/<name>.jpg).
const imageUrl = (lang, name, theme) => `${process.env.PUBLIC_URL || ''}/help/${lang}/${theme}/${name}.jpg`;
const currentTheme = () => (typeof document !== 'undefined' && document.body.classList.contains('theme-dark') ? 'dark' : 'light');
function useTheme() {
  const [theme, setTheme] = useState(currentTheme);
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return undefined;
    const observer = new MutationObserver(() => setTheme(currentTheme()));
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);
  return theme;
}

function blockText(block) {
  if (block.text) return block.text;
  if (Array.isArray(block.items)) return block.items.join(' ');
  return block.caption || '';
}

// 1.5.60: neon design kit (no coloured icons, no boxes in boxes, square corners)
function Block({ block, lang, theme }) {
  if (block.type === 'h') return <h2 className="upc-help-h">{block.text}</h2>;
  if (block.type === 'p') return <p className="upc-help-p">{block.text}</p>;
  if (block.type === 'tip') return <p className="upc-help-tip"><span>{lang === 'de' ? 'Tipp' : 'Tip'}</span>{block.text}</p>;
  // 1.5.100: important notice (e.g. nothing restarts automatically)
  if (block.type === 'warn') return <p className="upc-help-tip is-warn"><span>{lang === 'de' ? 'Wichtig' : 'Important'}</span>{block.text}</p>;
  if (block.type === 'list') return <ul className="upc-help-list">{block.items.map((item) => <li key={item}>{item}</li>)}</ul>;
  if (block.type === 'steps') {
    return (
      <ol className="upc-help-steps">
        {block.items.map((item, index) => <li key={item}><span className="upc-help-step-no">{String(index + 1).padStart(2, '0')}</span><span>{item}</span></li>)}
      </ol>
    );
  }
  if (block.type === 'img') {
    const src = block.url || imageUrl(lang, block.src, theme); // 1.5.156: url = screenshot of an edition
    return (
      <figure className="upc-help-figure">
        <a href={src} target="_blank" rel="noreferrer" title={block.caption}><img src={src} alt={block.caption || ''} loading="lazy" /></a>
        {block.caption ? <figcaption>{block.caption}</figcaption> : null}
      </figure>
    );
  }
  return null;
}

// 1.5.58: chapters that fit the reader: admin chapters only for administrators, "sharedOnly" only in
// "Share with friends", "personalOnly" only in "Only for me".
// 1.5.62: the Administration chapters only appear in the admin area's help, never in the user view
function visibleArticles(user, where = 'user') {
  const admin = user?.role === 'admin' && where === 'admin';
  const personal = user?.portalMode === 'personal';
  return HELP_ARTICLES.filter((item) => (!item.admin || admin) && (!item.sharedOnly || !personal) && (!item.personalOnly || personal));
}

export default function HelpApp({ language = 'en', user = null, where = 'user', initialArticle = '', focusKey = 0, onOpenApp, onOpenSettings }) {
  const lang = language === 'de' ? 'de' : 'en';
  const de = lang === 'de';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ARTICLES = useMemo(() => withEditionHelp(visibleArticles(user, where), { user, where }), [user?.role, user?.portalMode, user?.edition?.id, where]); // 1.5.156: chapters of an edition
  const resolveKey = (key) => {
    if (!key) return '';
    if (ARTICLES.some((item) => item.key === key)) return key;
    const alias = ARTICLE_ALIASES[key] || '';
    return alias && ARTICLES.some((item) => item.key === alias) ? alias : '';
  };
  const [query, setQuery] = useState('');
  const theme = useTheme();
  const [active, setActive] = useState(() => resolveKey(initialArticle) || ARTICLES[0].key);
  const scrollRef = useRef(null);
  const [listOpen, setListOpen] = useState(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { const key = resolveKey(initialArticle); if (key) setActive(key); }, [initialArticle, focusKey]);
  useEffect(() => { scrollRef.current?.scrollIntoView?.({ block: 'start' }); setListOpen(false); }, [active]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return ARTICLES;
    return ARTICLES.filter((article) => {
      const text = article[lang];
      return `${text.title} ${text.summary} ${text.blocks.map(blockText).join(' ')}`.toLowerCase().includes(term);
    });
  }, [query, lang, ARTICLES]);
  const article = ARTICLES.find((item) => item.key === active) || ARTICLES[0];
  const text = article[lang];
  const index = ARTICLES.indexOf(article);
  const next = ARTICLES[index + 1] || null;
  const groups = Array.from(new Set(filtered.map((item) => item.group)));

  // admin chapters: "Open page" leads into the administration (in the user view only in "Only for me")
  const adminLink = article.adminTab && user?.role === 'admin' ? (where === 'admin' ? () => onOpenApp?.(article.adminTab) : (user?.portalMode === 'personal' ? () => { window.location.assign(article.adminTab === 'overview' ? '/admin' : `/admin?tab=${article.adminTab === 'hermes' ? 'orion' : article.adminTab}`); /* 1.5.149: Orion address */ } : null)) : null;
  const action = adminLink
    ? { label: de ? 'Seite öffnen' : 'Open page', run: adminLink }
    : article.app && onOpenApp && where === 'user'
    ? { label: de ? 'Seite öffnen' : 'Open page', run: () => onOpenApp(article.app) }
    : article.settings && onOpenSettings && where === 'user'
      ? { label: de ? 'In Einstellungen öffnen' : 'Open in Settings', run: () => onOpenSettings(article.settings) }
      : null;

  return (
    <div className={`upc-help ${listOpen ? 'list-open' : ''}`}>
      <aside className="upc-help-nav">
        <button type="button" className="upc-help-nav-toggle" onClick={() => setListOpen((open) => !open)} aria-expanded={listOpen}>
          <span>{text.title}</span><ChevronDownIcon size={16} />
        </button>
        <div className="upc-help-nav-body">
          <label className="upc-help-search">
            <SearchIcon size={15} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={de ? 'Hilfe durchsuchen' : 'Search help'} />
          </label>
          <nav aria-label={de ? 'Kapitel' : 'Chapters'}>
            {groups.map((group) => (
              <div key={group} className="upc-help-group">
                <span className="upc-help-group-label">{HELP_GROUPS[lang][group]}</span>
                {filtered.filter((item) => item.group === group).map((item) => (
                  <button key={item.key} type="button" className={`upc-help-item ${item.key === article.key ? 'active' : ''}`} aria-current={item.key === article.key ? 'page' : undefined} onClick={() => setActive(item.key)}>
                    {item[lang].title}
                  </button>
                ))}
              </div>
            ))}
            {!filtered.length ? <span className="upc-help-empty">{de ? 'Kein Treffer' : 'No match'}</span> : null}
          </nav>
        </div>
      </aside>
      <article className="upc-help-article" ref={scrollRef}>
        <header className="upc-help-head">
          <div>
            <span className="upc-help-eyebrow">{HELP_GROUPS[lang][article.group]}</span>
            <h1>{text.title}</h1>
            <p>{text.summary}</p>
          </div>
          {action ? <button type="button" className="btn-secondary upc-help-open" onClick={action.run}>{action.label}</button> : null}
        </header>
        {text.blocks.map((block, blockIndex) => <Block key={`${article.key}-${blockIndex}`} block={block} lang={lang} theme={theme} />)}
        {next ? (
          <div className="upc-help-next-row">
            <button type="button" className="btn-secondary upc-help-next" onClick={() => setActive(next.key)}>
              <span>{de ? 'Weiter' : 'Next'}: {next[lang].title}</span>
              <ChevronRightIcon size={15} />
            </button>
          </div>
        ) : null}
      </article>
    </div>
  );
}
