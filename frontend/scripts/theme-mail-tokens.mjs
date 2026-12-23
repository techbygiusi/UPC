// 1.5.130: writes backend/services/mailTokens.json from the theme tokens (src/themes/themeCss.js), so the
// mails use the same colours, fonts and corners as the portal. Run after every change to a theme:
//   npm run theme-mail-tokens        (npm run theme-lint fails while the file is out of date)
import { register } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

// the theme modules import without file extension (Vite style)
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  try { return await next(spec, ctx); } catch (e) { if (/^\\.\\.?\\//.test(spec) && !/\\.m?js$/.test(spec)) return next(spec + '.js', ctx); throw e; }
}`), pathToFileURL('./'));

const here = path.dirname(fileURLToPath(import.meta.url));
const target = path.resolve(here, '../../backend/services/mailTokens.json');

export async function mailTokens() {
  const { THEMES, themeTokens } = await import(pathToFileURL(path.resolve(here, '../src/themes/themeCss.js')).href);
  const out = {};
  for (const t of THEMES) {
    if (t.id === 'neon') continue; // Neon: the mail templates are written in the Neon kit
    const tok = themeTokens(t);
    const val = (name, depth = 0) => {
      const v = String(tok[name] ?? '').trim();
      const m = /^var\((--[\w-]+)\)$/.exec(v);
      return m && depth < 8 ? val(m[1], depth + 1) : v;
    };
    const family = (name) => (/^"([^"]+)"/.exec(val(name)) || [])[1];
    out[t.id] = {
      bg: val('--bg'), surface: val('--surface'), line: val('--line'), strong: val('--line-strong'), heading: val('--heading'),
      text: val('--text'), muted: val('--text-soft'), accent: val('--neon'), fill: val('--fill'), on: val('--on-fill'),
      ok: val('--ok'), warn: val('--warn'), danger: val('--danger'),
      caps: val('--label-transform') === 'uppercase', radius: parseInt(val('--r-card'), 10) || 0, buttonRadius: parseInt(val('--r-control'), 10) || 0,
      fonts: [family('--font-display'), family('--font-sans'), family('--font-mono')], light: tok['color-scheme'] === 'light', deco: t.deco || 'none'
    };
  }
  return `${JSON.stringify(out, null, 1)}\n`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const json = await mailTokens();
  if (process.argv.includes('--check')) {
    let now = '';
    try { now = readFileSync(target, 'utf8'); } catch (_) { /* missing */ }
    if (now !== json) { console.error('backend/services/mailTokens.json is out of date: npm run theme-mail-tokens'); process.exit(1); }
  } else {
    writeFileSync(target, json);
    console.log(`written ${path.relative(process.cwd(), target)}`);
  }
}
