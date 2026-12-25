// 1.5.139: text colour per ground. A custom theme can have a dark page and a light card (or the other way
// round). themeCss.inkScope() gives one set of text tokens for the page and one for the card. The page set is
// on :root already; this file puts the card set on every element whose background is the card colour, and the
// page set back on every element inside it whose background is the page colour (fields, switches, terminals).
// It does not keep a list of classes: it reads the loaded stylesheets once and takes every rule whose background
// is one of the background tokens below, with the same selector and the same !important. So the text tokens
// follow the background through the normal cascade, and a new card in the CSS gets the right text by itself.
import { inkScope } from '../themes/themeCss';

// A background token is followed through the theme and the kit (--sidebar-bg → var(--surface)) to the end:
// --surface = card ink, --bg = page ink, --chrome-bg = chrome ink (1.5.153, when it has its own colour), anything else (transparent, a fill) = the ink of the parent (inherit).
const BACKGROUND = /(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+?)\s*(!important)?\s*(?=;|$)/gi;
// the colour layer of a background is its last top-level part: var(--name) or var(--name, fallback)
const COLOR_VAR = /^var\(--([\w-]+)\s*(?:,.*)?\)$/;
// token names whose value depends on the ink (followed through var(...) chains, see aliasesOf)
const INK_NAMES = ['heading', 'text', 'text-soft', 'text-faint', 'line-strong', 'neon', 'neon-soft', 'neon-line', 'on-neon', 'ok', 'ok-soft', 'warn', 'warn-soft',
  'danger', 'danger-text', 'danger-soft', 'info', 'info-soft', 'info-line', 'caret', 'scrollbar-thumb', 'scrollbar-image'];

let cache = null;

/** Splits a selector list (or a background value) at the top-level commas, not inside brackets. */
function splitSelectors(text) {
  const out = []; let depth = 0; let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth -= 1;
    else if (ch === ',' && depth === 0) { out.push(text.slice(start, i).trim()); start = i + 1; }
  }
  out.push(text.slice(start).trim());
  return out.filter(Boolean);
}

/** A selector that can carry custom properties: valid and without a pseudo-element. */
function usable(selector, probe) {
  if (/::|:(?:before|after|first-line|first-letter)\b/i.test(selector)) return false;
  try { probe.querySelector(selector); return true; } catch (_) { return false; }
}

function ownSheet(sheet) {
  return sheet.ownerNode && sheet.ownerNode.id === 'upc-theme-css';
}

/** Reads the stylesheets: background rules grouped by condition (@media, @supports) and importance,
    plus the var(...) aliases of the kit token blocks (":root, html body" and the kit's older panel sets).
    1.5.145: the kit no longer names body.theme-dark, so the blocks are matched by their own selectors. */
const KIT_BLOCK = /(^|,\s*)html body(\.ui-elevated-panels| \.settings-v8| \.mac-app)?\s*(,|$)/;
function scan() {
  const groups = new Map();
  const kitAliases = {};
  const probe = document.createDocumentFragment();
  const visit = (rules, cond) => {
    for (const rule of Array.from(rules || [])) {
      if (rule.cssRules && rule.conditionText !== undefined) {
        const at = rule.constructor && rule.constructor.name === 'CSSSupportsRule' ? '@supports' : '@media';
        visit(rule.cssRules, [...cond, `${at} ${rule.conditionText}`]);
        continue;
      }
      if (rule.cssRules && !rule.selectorText) { visit(rule.cssRules, cond); continue; }
      if (!rule.selectorText || !rule.style) continue;
      const css = rule.style.cssText;
      if (!cond.length && KIT_BLOCK.test(rule.selectorText)) {
        for (let i = 0; i < rule.style.length; i += 1) {
          const name = rule.style[i];
          if (name.startsWith('--')) {
            const value = rule.style.getPropertyValue(name).trim();
            if (/var\(--/.test(value)) kitAliases[name] = value;
          }
        }
      }
      if (!/background/i.test(css)) continue;
      let token = null; let important = false; let m;
      BACKGROUND.lastIndex = 0;
      while ((m = BACKGROUND.exec(css))) {
        const layers = splitSelectors(m[1]);
        const last = (layers[layers.length - 1] || '').trim();
        const v = last.match(COLOR_VAR);
        // the last background declaration of the rule decides (later ones override earlier ones);
        // any other colour, or a shorthand without one (none, 0 0), is not the card: the parent's ink shows
        token = v ? `--${v[1]}` : 'other';
        important = !!m[2];
      }
      if (!token) continue;
      const selectors = splitSelectors(rule.selectorText).filter((s) => usable(s, probe));
      if (!selectors.length) continue;
      const key = `${cond.join('\u0000')}\u0001${important ? '1' : '0'}`;
      if (!groups.has(key)) groups.set(key, { cond, important, byToken: new Map() });
      const byToken = groups.get(key).byToken;
      if (!byToken.has(token)) byToken.set(token, new Set());
      selectors.forEach((s) => byToken.get(token).add(s));
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    if (ownSheet(sheet)) continue;
    let rules = null;
    try { rules = sheet.cssRules; } catch (_) { continue; /* another origin */ }
    visit(rules, []);
  }
  return { groups: [...groups.values()], kitAliases };
}

function sheetsKey() {
  return Array.from(document.styleSheets).filter((s) => !ownSheet(s)).map((s) => {
    try { return `${s.href || 'inline'}:${s.cssRules.length}`; } catch (_) { return 'x'; }
  }).join('|');
}

function scanned() {
  const key = sheetsKey();
  if (!cache || cache.key !== key) cache = { key, ...scan() };
  return cache;
}

/** Tag and class names in the last compound of a selector (the element the rule paints). */
function lastClasses(selector) {
  const last = (selector.split(/\s+|>|\+|~/).filter(Boolean).pop() || '').replace(/\([^)]*\)/g, '');
  const tag = last.match(/^[a-z][\w-]*/i);
  return [...(tag ? [tag[0].toLowerCase()] : []), ...(last.match(/[.#][\w-]+/g) || [])];
}

/** Follows a token through the theme and the kit to card, page or inherit. */
function kindOf(token, values, chrome) {
  let name = token;
  for (let i = 0; i < 8; i += 1) {
    // 1.5.153: sidebar and account menu with their own colour (only then; otherwise --chrome-bg is the card)
    if (chrome && name === '--chrome-bg') return 'chrome';
    if (name === '--surface') return 'card';
    if (name === '--bg') return 'page';
    const value = String(values[name] || '').trim();
    const v = value.match(COLOR_VAR);
    if (!v) return 'inherit';
    name = `--${v[1]}`;
  }
  return 'inherit';
}

/** Aliases that depend on the ink, directly or through another alias. */
function aliasesOf(all) {
  const ink = new Set(INK_NAMES.map((n) => `--${n}`));
  const out = {};
  let grew = true;
  while (grew) {
    grew = false;
    Object.entries(all).forEach(([name, value]) => {
      if (out[name] || ink.has(name)) return;
      const refs = String(value).match(/--[\w-]+/g) || [];
      if (refs.some((r) => ink.has(r) || out[r])) { out[name] = value; ink.add(name); grew = true; }
    });
  }
  return out;
}

const block = (tokens, aliases, important) => {
  const bang = important ? ' !important' : '';
  return [...Object.entries(tokens), ...Object.entries(aliases)].map(([n, v]) => `${n}:${v}${bang}`).join(';');
};

/** CSS for the card ink and the page ink inside cards, or '' when the selection needs only one ink. */
export function inkScopeCss(selection) {
  if (typeof document === 'undefined') return '';
  const scope = inkScope(selection);
  if (!scope) return '';
  const { groups, kitAliases } = scanned();
  const values = { ...kitAliases, ...scope.aliases, ...scope.backgrounds };
  const aliases = aliasesOf({ ...kitAliases, ...scope.aliases });
  const inherit = Object.fromEntries(Object.keys({ ...scope.card, ...aliases }).map((n) => [n, 'inherit']));
  const chrome = !!scope.chrome;
  // a see-through rule only matters for an element that a card rule also paints: keep the ones whose last
  // part names a class of a card selector (keeps the CSS small)
  const cardClasses = new Set();
  groups.forEach((g) => g.byToken.forEach((selectors, token) => {
    if (token !== 'other' && kindOf(token, values, chrome) === 'card') selectors.forEach((s) => lastClasses(s).forEach((c) => cardClasses.add(c)));
  }));
  const out = [];
  groups.forEach((g) => {
    const sel = { card: [], page: [], inherit: [], chrome: [] };
    g.byToken.forEach((selectors, token) => { sel[token === 'other' ? 'inherit' : kindOf(token, values, chrome)].push(...selectors); });
    sel.inherit = sel.inherit.filter((s) => lastClasses(s).some((c) => cardClasses.has(c)));
    // order: card, then see-through, then chrome, then page: with the same specificity a field in a card keeps the page ink
    const rules = [];
    if (sel.card.length) rules.push(`${sel.card.join(',')}{${block(scope.card, aliases, g.important)}}`);
    if (sel.inherit.length) rules.push(`${sel.inherit.join(',')}{${block(inherit, {}, g.important)}}`);
    if (sel.chrome.length) rules.push(`${sel.chrome.join(',')}{${block(scope.chrome, aliases, g.important)}}`);
    if (sel.page.length) rules.push(`${sel.page.join(',')}{${block(scope.page, aliases, g.important)}}`);
    // `color` itself is inherited as a finished colour: the ground sets it again (without weight, so every rule
    // that gives the element its own colour still wins)
    const ground = [...sel.card, ...sel.chrome, ...sel.page];
    if (ground.length) rules.push(`:where(${ground.join(',')}){color:var(--text)}`);
    let css = rules.join('');
    [...g.cond].reverse().forEach((c) => { css = `${c}{${css}}`; });
    out.push(css);
  });
  return out.join('\n');
}

/** Calls `onChange` when a stylesheet loads later (a page that brings its own CSS). */
export function watchStylesheets(onChange) {
  if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') return;
  let timer = null;
  const later = () => { clearTimeout(timer); timer = setTimeout(() => { if (sheetsKey() !== cache?.key) onChange(); }, 50); };
  new MutationObserver((list) => {
    list.forEach((m) => m.addedNodes.forEach((node) => {
      if (node.id === 'upc-theme-css') return;
      if (node.tagName === 'LINK') node.addEventListener('load', later, { once: true });
      else if (node.tagName === 'STYLE') later();
    }));
  }).observe(document.head, { childList: true });
}
