#!/usr/bin/env node
/* theme-lint (1.5.129): static check that the styles read theme tokens instead of fixed values.
   Usage: npm run theme-lint            (fails when a rule is broken)
          npm run theme-lint -- --list  (also lists every old fixed colour)
   Rules:
   1. border-radius / borderRadius with a fixed value. Allowed: 0, 50% (real circles), inherit,
      tokens (var(--r-…)) and lines marked with "theme-fest:".
   2. text-transform: uppercase. Use var(--label-transform); the Neon kit sets it to uppercase.
   3. Inline styles in JSX with a fixed colour or rounding (outside the theme previews).
   4. Fixed colours (#hex, rgb(), hsl()) in CSS outside token definitions and var() fallbacks.
      Older rules from before the themes still hold fixed colours; they are counted against
      scripts/theme-lint-baseline.json and may only go down. Whether one is visible in a theme is
      checked in the browser (theme audit). New code must use tokens. */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const src = join(root, 'src');
const baselineFile = join(root, 'scripts', 'theme-lint-baseline.json');
const list = process.argv.includes('--list');
const update = process.argv.includes('--update-baseline');

const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (/\.(css|jsx?)$/.test(name)) files.push(path);
  }
})(src);

// token definitions and theme data hold the values themselves
const TOKEN_FILES = /(^|\/)(themes\/|utils\/theme\.js$|styles\/theme-fonts\.css$)/;
const PREVIEW_FILES = /(ThemePicker|ThemeEditor)\.jsx$/;
const errors = [];
const colours = {};

const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
const dropFallbacks = (value) => {
  let prev;
  let out = value;
  do { prev = out; out = out.replace(/var\(--[\w-]+\s*,\s*(?:[^()]|\([^()]*\))*\)/g, 'VAR'); } while (out !== prev);
  return out;
};

for (const file of files) {
  const rel = relative(src, file);
  if (TOKEN_FILES.test(rel)) continue;
  const raw = readFileSync(file, 'utf8');
  const lines = raw.split('\n');
  const isCss = file.endsWith('.css');
  const text = isCss ? stripComments(raw).split('\n') : lines;
  text.forEach((line, index) => {
    if (/theme-fest:/.test(lines[index])) return;
    const at = `${rel}:${index + 1}`;
    if (isCss) {
      for (const m of line.matchAll(/border(?:-(?:top|bottom)-(?:left|right))?-radius\s*:\s*([^;}]+)/g)) {
        const value = dropFallbacks(m[1]).replace(/calc\([^)]*\)/g, 'CALC').replace(/!important/, '').trim();
        const fixed = value.split(/\s+/).filter((part) => !/^(0|0px|50%|inherit|VAR|CALC|var\(--[\w-]+\))$/.test(part));
        if (fixed.length) errors.push(`${at}  fixed rounding "${m[1].trim()}" (use var(--r-card|--r-control|--r-button|--r-small|--r-pill))`);
      }
      if (/text-transform\s*:\s*uppercase/.test(line)) errors.push(`${at}  text-transform: uppercase (use var(--label-transform))`);
      for (const m of line.matchAll(/(?:^|[;{\s])([a-z-]+)\s*:\s*([^;{}]+)/g)) {
        if (m[1].startsWith('--')) continue;
        const found = dropFallbacks(m[2]).match(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g);
        if (found) {
          colours[rel] = (colours[rel] || 0) + found.length;
          if (list) console.log(`${at}  fixed colour in ${m[1]}`);
        }
      }
    } else if (!PREVIEW_FILES.test(rel)) {
      for (const m of line.matchAll(/style=\{\{([^}]*)\}\}/g)) {
        if (/(color|background|border|borderRadius)\s*:\s*['"`](#|rgb|hsl|\d+px)/.test(m[1])) errors.push(`${at}  inline style with a fixed colour or rounding`);
      }
    }
  });
}

const total = Object.values(colours).reduce((a, b) => a + b, 0);
let baseline = {};
try { baseline = JSON.parse(readFileSync(baselineFile, 'utf8')); } catch (_) { baseline = {}; }
if (update) {
  writeFileSync(baselineFile, `${JSON.stringify(colours, null, 2)}\n`);
  console.log(`baseline written: ${total} old fixed colours`);
}
for (const [file, count] of Object.entries(colours)) {
  if (!update && count > (baseline[file] || 0)) errors.push(`${file}  ${count} fixed colours, baseline ${baseline[file] || 0}: new colours must use tokens (var(--bg), var(--surface), var(--neon), …)`);
}

for (const line of errors) console.log(line);
console.log(`theme-lint: ${errors.length} findings; old fixed colours in CSS: ${total} (baseline ${Object.values(baseline).reduce((a, b) => a + b, 0)})`);
process.exit(errors.length ? 1 : 0);
