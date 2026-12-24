#!/usr/bin/env node
/* theme-lint (1.5.129, 1.5.130 strict): static check that the styles read theme tokens instead of fixed values.
   Usage: npm run theme-lint            (fails on every finding, there is no baseline any more)
   Rules (a line marked with "theme-fest:" and a reason is allowed; token definitions --x: … hold the values):
   1. border-radius with a fixed value. Allowed: 0, 50% (real circles), inherit, var(--r-…), calc().
   2. text-transform: uppercase. Use var(--label-transform).
   3. Fixed colours (#hex, rgb(), hsl()) in CSS outside token definitions and var() fallbacks.
   4. Fixed font names in font / font-family. Use var(--font-display|--font-sans|--font-mono|--font-numbers|--term-font).
   5. clip-path (cut corners) outside rules for html[data-deco="neon"|"brackets"].
   6. Blurred box-shadow / text-shadow / drop-shadow (glow, depth) outside rules for html[data-deco="neon"].
   7. Gradients outside rules for html[data-deco=…] (patterns are tokens: --page-pattern).
      Keyframes of the effects (switchable, html[data-fx]) may glow; their colours are tokens too.
   8. JS/JSX: fixed colours in code and inline styles with fixed colours or rounding
      (outside src/themes/, utils/theme.js and the theme previews ThemePicker/ThemeEditor).
   9. Every theme (themeData.js) yields every kit token that has a literal value in selfhosted.css,
      so no theme falls back to a Neon value; custom themes too.
  10. backend/services/mailTokens.json is current (npm run theme-mail-tokens).
  11. (1.5.145) No old theme classes in selectors: body.theme-dark, .theme-light, :not(.theme-dark). <body> always
      carries theme-dark, so such a rule only adds weight and beats the kit and the themes (cause of many
      "theme does not apply" bugs). Write the rule without the class; the look comes from tokens.
  12. (1.5.145) No catch-all rules (subject *, also *::before/*::after) that set a look property (shadow, background,
      colour, border, outline, rounding, filter): they swallow the rules of every theme.
  13. (1.5.145) No !important on the background of <body>: it wipes the page pattern of the themes (--page-pattern).
      Rules 11 to 13 have no "theme-fest:" exception. */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { register } from 'node:module';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const src = join(root, 'src');
const errors = [];

const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (/\.(css|jsx?)$/.test(name)) files.push(path);
  }
})(src);

const TOKEN_FILES = /(^|\/)(themes\/|utils\/theme\.js$|styles\/theme-fonts\.css$)/;
const PREVIEW_FILES = /(ThemePicker|ThemeEditor)\.jsx$/;
const COLOUR = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/;
const GENERIC_FONTS = /^(inherit|initial|unset|sans-serif|serif|monospace|ui-monospace|system-ui|VAR|normal|italic|bold|bolder|lighter|small-caps|\d+|\d*\.?\d+(px|rem|em|%)?(\/[\d.]+(px|rem|em|%)?)?|\/|[\d.]+)$/i;

const dropFallbacks = (value) => {
  let prev;
  let out = value;
  do { prev = out; out = out.replace(/var\(--[\w-]+\s*(?:,\s*(?:[^()]|\([^()]*\))*)?\)/g, 'VAR'); } while (out !== prev);
  return out;
};
const keepNewlines = (m) => m.replace(/[^\n]/g, ' ');

/** Declarations of a CSS file with the selector of their rule and their line. */
function declarations(text) {
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, keepNewlines);
  const out = [];
  const stack = [];
  let buf = '';
  let line = 1;
  let startLine = 1;
  let quote = '';
  let paren = 0;
  const flush = () => {
    const decl = buf.trim();
    if (decl && stack.length) {
      const m = /^([-\w]+)\s*:\s*([\s\S]*)$/.exec(decl);
      if (m) out.push({ prop: m[1].toLowerCase(), value: m[2].trim(), selector: stack.filter((s) => !s.startsWith('@')).pop() || '', at: stack.join(' '), line: startLine, end: line });
    }
    buf = '';
  };
  for (const ch of clean) {
    if (ch === '\n') line += 1;
    if (quote) { buf += ch; if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") { quote = ch; buf += ch; continue; }
    if (ch === '(') paren += 1;
    if (ch === ')') paren = Math.max(0, paren - 1);
    if (paren) { buf += ch; continue; }
    if (ch === '{') { stack.push(buf.trim().replace(/\s+/g, ' ')); buf = ''; startLine = line; continue; }
    if (ch === '}') { flush(); stack.pop(); startLine = line; continue; }
    if (ch === ';') { flush(); startLine = line; continue; }
    if (!buf.trim() && /\S/.test(ch)) startLine = line;
    buf += ch;
  }
  return out;
}

const NEON_DECO = /\[data-deco="neon"\]/;
const OLD_THEME_CLASS = /\.theme-(dark|light)(?![\w-])/;
const LOOK = /^(box-shadow|text-shadow|background(-color|-image)?|color|border(-(top|right|bottom|left))?(-color|-style|-width)?|border-radius|outline(-color)?|filter|backdrop-filter|-webkit-backdrop-filter)$/;
const splitList = (sel) => { const out = []; let depth = 0; let cur = ''; for (const ch of sel) { if (ch === '(') depth += 1; if (ch === ')') depth -= 1; if (ch === ',' && !depth) { out.push(cur.trim()); cur = ''; } else cur += ch; } if (cur.trim()) out.push(cur.trim()); return out; };
const subject = (sel) => { let depth = 0; let last = 0; for (let i = 0; i < sel.length; i += 1) { const ch = sel[i]; if (ch === '(') depth += 1; if (ch === ')') depth -= 1; if (!depth && /[\s>+~]/.test(ch)) last = i + 1; } return sel.slice(last).trim(); };
// a catch-all: the subject is * and everything before it is only html / body / :root (a page-wide rule).
// Rules that hang on a theme attribute (html[data-shape=…], [data-deco=…]) belong to the themes and stay allowed.
const isCatchAll = (sel) => splitList(sel).some((one) => {
  const subj = subject(one);
  if (!/^\*(:not\((?:[^()]|\([^()]*\))*\))*(::?(before|after))?$/.test(subj)) return false;
  const prefix = one.slice(0, one.length - subj.length).trim();
  if (/\[data-(shape|deco|cards|bars|bg|labels|fx|motion|theme)/.test(prefix)) return false;
  return prefix.split(/[\s>+~]+/).filter(Boolean).every((part) => /^(html|body|:root)([.#:[][^\s]*)?$/.test(part));
});
const isBody = (sel) => splitList(sel).some((one) => /^body([.#:][\w-]+(\([^)]*\))?)*$/.test(subject(one)) && !/::/.test(subject(one)));
const seenSelectors = new Set();
const ANY_DECO = /\[data-deco=/;

for (const file of files) {
  const rel = relative(src, file);
  if (TOKEN_FILES.test(rel)) continue;
  const raw = readFileSync(file, 'utf8');
  const lines = raw.split('\n');
  if (file.endsWith('.css')) {
    for (const d of declarations(raw)) {
      const where = `${rel}:${d.line}`;
      if (d.selector && OLD_THEME_CLASS.test(d.selector) && !/@keyframes/.test(d.at) && !seenSelectors.has(`${rel}:${d.selector}`)) {
        seenSelectors.add(`${rel}:${d.selector}`);
        errors.push(`${where}  old theme class in "${d.selector.slice(0, 80)}" (body always has theme-dark; the rule only gains weight over the kit and the themes)`);
      }
      if (d.selector && LOOK.test(d.prop) && isCatchAll(d.selector) && !/@keyframes/.test(d.at)) errors.push(`${where}  catch-all rule "${d.selector.slice(0, 60)}" sets ${d.prop} (swallows the rules of every theme)`);
      if (d.selector && /^background(-color|-image)?$/.test(d.prop) && /!important/.test(d.value) && isBody(d.selector)) errors.push(`${where}  ${d.prop} of <body> with !important (wipes the page pattern of the themes)`);
      if (d.prop.startsWith('--') || lines.slice(d.line - 1, d.end).some((l) => /theme-fest:/.test(l))) continue;
      if (/@font-face/.test(d.at)) continue;
      const at = `${rel}:${d.line}`;
      const value = dropFallbacks(d.value).replace(/!important/g, '').trim();
      const inKeyframes = /@keyframes/.test(d.at);
      if (/^border(-(top|bottom)-(left|right))?-radius$/.test(d.prop)) {
        const fixed = value.replace(/(max|min|clamp)\(.*VAR.*\)/g, 'CALC').replace(/calc\([^)]*\)/g, 'CALC').split(/\s+|\//).filter((part) => part && !/^(0|0px|50%|inherit|VAR|CALC)$/.test(part));
        if (fixed.length) errors.push(`${at}  fixed rounding "${d.value.replace(/\s+/g, ' ')}" (use var(--r-card|--r-control|--r-small|--r-pill|--r-inner|--r-seg))`);
      }
      if (d.prop === 'text-transform' && /uppercase/.test(value)) errors.push(`${at}  text-transform: uppercase (use var(--label-transform))`);
      if (COLOUR.test(value)) errors.push(`${at}  fixed colour in ${d.prop}: ${d.value.replace(/\s+/g, ' ').slice(0, 90)}`);
      if (d.prop === 'font-family' || d.prop === 'font') {
        const names = value.split(',').map((part) => part.trim()).flatMap((part) => (d.prop === 'font' ? part.split(/\s+/) : [part]));
        const fixed = names.filter((name) => name && !GENERIC_FONTS.test(name.replace(/^["']|["']$/g, '')));
        if (fixed.length && /["']|^[A-Z]/.test(fixed.join(' '))) errors.push(`${at}  fixed font "${fixed.join(', ')}" (use var(--font-…))`);
      }
      if (d.prop === 'clip-path' && !/^(none|inherit|VAR)$/.test(value) && !ANY_DECO.test(d.selector) && !inKeyframes) errors.push(`${at}  clip-path outside html[data-deco] rules`);
      if (/^(box-shadow|text-shadow)$/.test(d.prop) || (d.prop === 'filter' && /drop-shadow/.test(value))) {
        const blurred = value.split(/,(?![^(]*\))/).some((part) => {
          const nums = part.replace(/VAR|CALC|inset/g, '').match(/-?[\d.]+(px|rem|em)?/g) || [];
          return nums.length >= 3 && parseFloat(nums[2]) > 0;
        });
        if (blurred && !NEON_DECO.test(d.selector) && !inKeyframes) errors.push(`${at}  blurred ${d.prop} (glow or depth) outside html[data-deco="neon"] rules`);
      }
      if (/gradient\(/.test(value) && !ANY_DECO.test(d.selector) && !inKeyframes) errors.push(`${at}  gradient outside html[data-deco] rules (patterns: var(--page-pattern))`);
    }
  } else if (!PREVIEW_FILES.test(rel)) {
    lines.forEach((line, index) => {
      if (/theme-fest:/.test(line) || /^\s*(\/\/|\*|\/\*)/.test(line)) return;
      const at = `${rel}:${index + 1}`;
      for (const m of line.matchAll(/style=\{\{([^}]*)\}\}/g)) {
        if (/(color|background|border|borderRadius|boxShadow)\s*:\s*['"`](#|rgb|hsl|linear|radial|\d+px)/.test(m[1])) errors.push(`${at}  inline style with a fixed colour, gradient or rounding`);
      }
      const code = line.replace(/\/\/.*$/, '');
      if (/['"`][^'"`]*(#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?![\w-])|rgba?\(\d)/.test(code) && !/href=|to=|#\/|['"`]#[a-z]/.test(code)) errors.push(`${at}  fixed colour in code (read a token, e.g. getComputedStyle(document.body).getPropertyValue('--neon'))`);
    });
  }
}

// 9. tokens of every theme
register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  try { return await next(spec, ctx); } catch (e) { if (/^\\.\\.?\\//.test(spec) && !/\\.m?js$/.test(spec)) return next(spec + '.js', ctx); throw e; }
}`)}`, pathToFileURL('./'));
// the same in every theme: layout and timing, not look
const STRUCTURE = ['--cut-sm', '--cut-md', '--dur-fast', '--dur-slow', '--portal-sidebar', '--control-height', '--control-height-small'];
const kit = readFileSync(join(src, 'styles', 'selfhosted.css'), 'utf8');
const blockStart = kit.search(/:root,\s*html body\s*[,{]/);
const block = kit.slice(blockStart, kit.indexOf('\n}', blockStart)).replace(/\/\*[\s\S]*?\*\//g, '');
const literal = [...block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)]
  .filter(([, , value]) => /[#\d"']|url\(|gradient|rgba?\(/.test(dropFallbacks(value).replace(/VAR/g, '')))
  .map(([, name]) => name)
  .filter((name) => !STRUCTURE.includes(name));
const { THEMES, themeTokens, buildThemeCss, customFromTheme } = await import(pathToFileURL(join(src, 'themes', 'themeCss.js')).href);
for (const t of THEMES.filter((x) => x.id !== 'neon')) {
  const tok = themeTokens(t);
  const missing = literal.filter((name) => !(name in tok));
  if (missing.length) errors.push(`themes/themeData.js  theme "${t.id}" leaves ${missing.length} kit tokens at the Neon value: ${missing.join(', ')}`);
}
const customCss = buildThemeCss(customFromTheme('klar', 'Lint'));
const missingCustom = literal.filter((name) => !customCss.includes(`${name}:`));
if (missingCustom.length) errors.push(`themes/themeCss.js  custom themes leave kit tokens at the Neon value: ${missingCustom.join(', ')}`);

// 10. mail tokens
const { mailTokens } = await import(pathToFileURL(join(root, 'scripts', 'theme-mail-tokens.mjs')).href);
let mailNow = '';
try { mailNow = readFileSync(join(root, '..', 'backend', 'services', 'mailTokens.json'), 'utf8'); } catch (_) { /* missing */ }
if (mailNow && mailNow !== await mailTokens()) errors.push('backend/services/mailTokens.json is out of date (npm run theme-mail-tokens)');

for (const line of errors) console.log(line);
console.log(`theme-lint: ${errors.length} findings, ${literal.length} kit tokens checked per theme`);
process.exit(errors.length ? 1 : 0);
