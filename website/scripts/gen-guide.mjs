// Generates the user guide in wiki/guide/ from the in-app help (frontend/src/components/help/helpContent.js).
// Run from the repository root: node website/scripts/gen-guide.mjs
// The in-app help stays the single source; rerun this script after changing it.
import { readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = join(root, 'frontend/src/components/help/helpContent.js');
const tmp = join(tmpdir(), `upc-help-${process.pid}.mjs`);
copyFileSync(src, tmp);
const { HELP_GROUPS, HELP_ARTICLES } = await import(pathToFileURL(tmp).href);
rmSync(tmp);

const outDir = join(root, 'wiki/guide');
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const groups = HELP_GROUPS.en;
const order = Object.keys(groups);
const esc = (s) => String(s).replace(/\r/g, '');
// newer screenshots for the docs (website/guide-shots/<name>.jpg) win over the ones of the in-app help
const img = (name) => {
  const base = name.replace(/^classic\//, '');
  return existsSync(join(root, 'website/guide-shots', `${base}.jpg`)) ? `../../website/guide-shots/${base}.jpg` : `../../frontend/public/help/en/dark/${name}.jpg`;
};

const pages = [];
for (const a of HELP_ARTICLES) {
  const en = a.en;
  if (!en) continue;
  const lines = [`# ${en.title}`, '', `_${esc(en.summary)}_`, ''];
  const tags = [];
  if (a.admin) tags.push('Administrators');
  if (a.sharedOnly) tags.push('Mode "Share with friends"');
  if (a.personalOnly) tags.push('Mode "Only for me"');
  if (tags.length) lines.push(`> **Applies to:** ${tags.join(', ')}`, '');
  for (const b of en.blocks || []) {
    if (b.type === 'p') lines.push(esc(b.text), '');
    else if (b.type === 'h') lines.push(`## ${esc(b.text)}`, '');
    else if (b.type === 'img') lines.push(`![${esc(b.caption || '')}](${img(b.src)})`, '', b.caption ? `<sub>${esc(b.caption)}</sub>` : '', '');
    else if (b.type === 'list') { for (const i of b.items) lines.push(`- ${esc(i)}`); lines.push(''); }
    else if (b.type === 'steps') { b.items.forEach((i, n) => lines.push(`${n + 1}. ${esc(i)}`)); lines.push(''); }
    else if (b.type === 'tip') lines.push(`> [!TIP]`, `> ${esc(b.text)}`, '');
    else if (b.type === 'warn') lines.push(`> [!WARNING]`, `> ${esc(b.text)}`, '');
  }
  const file = `${a.key}.md`;
  writeFileSync(join(outDir, file), lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n');
  pages.push({ group: a.group, title: en.title, summary: en.summary, file, admin: !!a.admin, sharedOnly: !!a.sharedOnly, personalOnly: !!a.personalOnly });
}

const index = ['# User guide', '', 'The same chapters as the help inside UPC (question mark in the portal), generated from it. Screenshots show fictional example data.', '', 'UPC works differently in its two usage modes, so the chapters are listed per mode.', ''];
const modes = [
  ['Only for me', (p) => !p.sharedOnly, (g) => (g === 'admin' ? 'Administration' : groups[g])],
  ['Share with friends', (p) => !p.personalOnly, (g) => (g === 'admin' ? 'For administrators' : groups[g])]
];
for (const [name, keep, label] of modes) {
  index.push(`## ${name}`, '');
  for (const g of order) {
    const list = pages.filter((p) => p.group === g && keep(p));
    if (!list.length) continue;
    index.push(`### ${label(g)}`, '');
    for (const p of list) index.push(`- [${p.title}](${p.file}): ${p.summary}${name === 'Share with friends' && p.admin && g !== 'admin' ? ' (administrators)' : ''}`);
    index.push('');
  }
}
writeFileSync(join(outDir, 'README.md'), index.join('\n').trim() + '\n');
writeFileSync(join(outDir, 'pages.json'), JSON.stringify({ groups, order, pages }, null, 2) + '\n');
console.log(`guide: ${pages.length} chapters written to wiki/guide`);
