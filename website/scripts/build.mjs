// Builds the UPC website into website/dist: the landing page (website/static) plus every wiki page
// rendered to HTML under docs/. Run from anywhere: node website/scripts/build.mjs
// Set SITE_REPO=owner/name to point links at another repository.
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname, relative, posix, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Marked } from 'marked';

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, '..');
const root = join(site, '..');
const dist = join(site, 'dist');
const REPO = process.env.SITE_REPO || 'techbygiusi/UPC';
const GH = `https://github.com/${REPO}`;
const SITE_URL = (process.env.SITE_URL || 'https://upc.techbygiusi.com').replace(/\/+$/, '');
const VERSION = JSON.parse(readFileSync(join(root, 'portal-release.json'), 'utf8')).version;

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(join(site, 'static'), dist, { recursive: true });
mkdirSync(join(dist, 'assets/fonts'), { recursive: true });
for (const f of readdirSync(join(root, 'frontend/src/assets/fonts'))) cpSync(join(root, 'frontend/src/assets/fonts', f), join(dist, 'assets/fonts', f));
cpSync(join(root, 'frontend/public/favicon.svg'), join(dist, 'favicon.svg'));
cpSync(join(root, 'frontend/public/favicon.ico'), join(dist, 'favicon.ico'));
cpSync(join(root, 'frontend/public/apple-touch-icon.png'), join(dist, 'apple-touch-icon.png'));

/* ---------- docs per usage mode: source file (repo relative) -> output (dist relative) ---------- */
const guide = JSON.parse(readFileSync(join(root, 'wiki/guide/pages.json'), 'utf8'));
const MODES = {
  personal: { name: 'Only for me', tag: 'Single user', text: 'A clean cockpit for your own Proxmox. You are the only account: user view and administration in one, nothing about users, groups or sharing.', points: ['No users or groups', 'No firewall rules on your servers', 'Cluster health, updates and backups on top'], firewall: 'UPC creates **no firewall rules** in this mode. Switching to "Share with friends" creates them for every server UPC made, see [Firewall and usage modes](firewall.html).' },
  shared: { name: 'Share with friends', tag: 'Multi user', text: 'Invite friends and give them servers, containers, VMs and apps. Users get their own view, administrators manage clusters, users, groups and self-service.', points: ['Users and groups', 'Share servers and apps', 'Servers of users isolated by firewall'], firewall: 'Every server UPC creates is **isolated by firewall rules**: internet yes, your LAN, the Proxmox hosts and other users\' servers no. Switching to "Only for me" removes these rules. Why and how: [Firewall and usage modes](firewall.html).' }
};
const runPages = [
  ['wiki/installation.md', 'installation', 'Installation'],
  ['wiki/first-setup.md', 'first-setup', 'First setup'],
  ['wiki/configuration.md', 'configuration', 'Configuration'],
  ['wiki/reverse-proxy.md', 'reverse-proxy', 'HTTPS and reverse proxy'],
  ['wiki/firewall.md', 'firewall', 'Firewall and usage modes'],
  ['wiki/single-sign-on.md', 'single-sign-on', 'Single sign-on and MFA'],
  ['wiki/updating.md', 'updating', 'Updating and backups'],
  ['wiki/tiks.md', 'tiks', 'Tiks: node agents'],
  ['deploy/guacd-gateway/README.md', 'remote-desktop-gateway', 'Remote desktop gateway'],
  ['wiki/troubleshooting.md', 'troubleshooting', 'Troubleshooting and FAQ'],
  ['CHANGELOG.md', 'changelog', 'Changelog']
];
function chaptersFor(mode) {
  return guide.pages.filter((p) => (mode === 'personal' ? !p.sharedOnly : !p.personalOnly));
}
function guideGroups(mode) {
  const list = chaptersFor(mode);
  const groups = [];
  for (const g of guide.order) {
    const items = list.filter((p) => p.group === g);
    if (!items.length) continue;
    const title = g === 'admin' ? (mode === 'personal' ? 'Administration' : 'For administrators') : guide.groups[g];
    groups.push({ key: g, title, items });
  }
  if (mode === 'shared') {
    // users first, the administrator chapters (and admin-only operations) after them
    const user = groups.filter((g) => g.key !== 'admin').map((g) => ({ ...g, items: g.items.filter((p) => !p.admin) })).filter((g) => g.items.length);
    const adminOps = groups.filter((g) => g.key !== 'admin').flatMap((g) => g.items.filter((p) => p.admin));
    const admin = groups.find((g) => g.key === 'admin');
    if (admin) admin.items = [...admin.items, ...adminOps];
    return [...user.map((g) => ({ ...g, title: g.title })), ...(admin ? [admin] : [])];
  }
  return groups;
}
function buildNav(mode) {
  const pre = `docs/${mode}`;
  const gg = guideGroups(mode);
  return [
    { title: 'Run UPC', items: [[`@index`, `${pre}/index.html`, 'Overview'], ...runPages.map(([src, slugName, title]) => [src, `${pre}/${slugName}.html`, title])] },
    ...gg.map((g, i) => ({ title: g.title, sub: i > 0 || mode === 'personal' ? true : true, items: g.items.map((p) => [`wiki/guide/${p.file}`, `${pre}/guide/${p.file.replace(/\.md$/, '.html')}`, p.title]) }))
  ];
}
function modeIndexMd(mode) {
  const m = MODES[mode];
  const lines = [`# ${m.name}`, '', m.text, '', '> [!IMPORTANT]', `> ${m.firewall}`, '', '## Run UPC', ''];
  for (const [src, slugName, title] of runPages) lines.push(`- [${title}](${slugName}.html)`);
  lines.push('');
  for (const g of guideGroups(mode)) {
    lines.push(`## ${g.title}`, '');
    for (const p of g.items) lines.push(`- [${p.title}](guide/${p.file.replace(/\.md$/, '.html')}): ${p.summary}`);
    lines.push('');
  }
  return lines.join('\n');
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slug = (s) => String(s).toLowerCase().replace(/<[^>]+>/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const shotDir = 'assets/guide';
mkdirSync(join(dist, shotDir), { recursive: true });

function resolveLink(href, page) {
  if (/^(https?:|mailto:|#)/.test(href)) return href;
  const [path, hash] = href.split('#');
  const target = posix.normalize(posix.join(posix.dirname(page.src), path));
  const rel = (to) => posix.relative(posix.dirname(page.out), to) || basename(to);
  if (page.bySrc.has(target)) return rel(page.bySrc.get(target).out) + (hash ? `#${hash}` : '');
  if (/\.(jpe?g|png|webp|svg)$/i.test(target) && existsSync(join(root, target))) {
    const name = target.replace(/^frontend\/public\/help\/en\/dark\/classic\//, '').replace(/^website\/guide-shots\//, '').replace(/[\/]/g, '-');
    cpSync(join(root, target), join(dist, shotDir, name));
    return rel(`${shotDir}/${name}`);
  }
  if (existsSync(join(root, target))) return `${GH}/blob/main/${target}`;
  return href;
}

function render(page) {
  const md = new Marked({ gfm: true });
  const toc = [];
  md.use({
    renderer: {
      heading({ tokens, depth }) {
        const text = this.parser.parseInline(tokens);
        const id = slug(text);
        if (depth === 2) toc.push({ id, text });
        return `<h${depth} id="${id}">${text}${depth > 1 ? ` <a class="anchor" href="#${id}" aria-label="Link">#</a>` : ''}</h${depth}>\n`;
      },
      link({ href, title, tokens }) {
        const url = resolveLink(href, page);
        const ext = /^https?:/.test(url);
        return `<a href="${esc(url)}"${title ? ` title="${esc(title)}"` : ''}${ext ? ' target="_blank" rel="noopener"' : ''}>${this.parser.parseInline(tokens)}</a>`;
      },
      image({ href, text }) {
        return `<figure class="shot"><a href="${esc(resolveLink(href, page))}" class="zoom"><img src="${esc(resolveLink(href, page))}" alt="${esc(text)}" loading="lazy" width="1920" height="1080"></a></figure>`;
      },
      blockquote({ tokens }) {
        const body = this.parser.parse(tokens);
        const m = body.match(/^<p>\[!(TIP|NOTE|WARNING|IMPORTANT|CAUTION)\]\s*/);
        if (!m) return `<blockquote>${body}</blockquote>`;
        const kind = m[1].toLowerCase();
        return `<div class="callout ${kind}"><span class="callout-tag">${kind === 'important' ? 'Important' : kind === 'warning' || kind === 'caution' ? 'Warning' : 'Tip'}</span>${body.replace(m[0], '<p>')}</div>`;
      }
    }
  });
  let src = page.md ?? readFileSync(join(root, page.src), 'utf8');
  src = src.replace(/^<sub>.*<\/sub>\s*$/gm, '');
  const html = md.parse(src);
  return { html, toc };
}

const layout = ({ title, body, page, toc, prev, next }) => {
  const base = posix.relative(posix.dirname(page.out), '.') || '.';
  const rel = (to) => posix.relative(posix.dirname(page.out), to) || basename(to);
  const href = (m) => rel(page.twins?.[m] || `docs/${m}/index.html`);
  const modeHtml = page.nav.length ? `<div class="mode-switch" role="group" aria-label="Usage mode"><p class="side-title">Usage mode</p><div class="seg"><a href="${href('personal')}"${page.mode === 'personal' ? ' aria-current="true"' : ''} data-mode="personal">Only for me</a><a href="${href('shared')}"${page.mode === 'shared' ? ' aria-current="true"' : ''} data-mode="shared">Share with friends</a></div></div>` : '';
  const navHtml = modeHtml + page.nav.map((g) => `<div class="side-group${g.sub ? ' sub' : ''}"><p class="side-title">${esc(g.title)}</p>${g.items.map(([, out, t]) => `<a href="${rel(out)}"${out === page.out ? ' aria-current="page"' : ''}>${esc(t)}</a>`).join('')}</div>`).join('');
  const tocHtml = toc.length > 1 ? `<nav class="toc" aria-label="On this page"><p class="side-title">On this page</p>${toc.map((h) => `<a href="#${h.id}">${h.text}</a>`).join('')}</nav>` : '';
  const pager = `<nav class="pager">${prev ? `<a href="${rel(prev.out)}" class="prev"><span>Previous</span>${esc(prev.title)}</a>` : '<span></span>'}${next ? `<a href="${rel(next.out)}" class="next"><span>Next</span>${esc(next.title)}</a>` : ''}</nav>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · UPC Docs</title>
<meta name="description" content="UPC documentation: ${esc(title)}">
<meta name="theme-color" content="#070909">
<link rel="icon" href="${base}/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${base}/assets/site.css">
<script src="${base}/assets/site.js" defer></script>
</head>
<body class="docs">
<header class="top">
  <a class="brand" href="${base}/index.html" aria-label="UPC home"><span class="wordmark">UPC<i>.</i></span><span class="brand-sub">Docs</span></a>
  <button class="menu-btn" aria-label="Open the menu" aria-expanded="false" data-menu><span></span><span></span></button>
  <nav class="top-nav">
    <a href="${base}/index.html#screens">Screens</a>
    <a href="${base}/index.html#features">Features</a>
    <a href="${rel(page.nav.length ? `docs/${page.mode}/installation.html` : 'docs/index.html#installation')}">Install</a>
    <a href="${rel('docs/index.html')}" aria-current="page">Docs</a>
    <a href="${GH}" target="_blank" rel="noopener">GitHub</a>
  </nav>
</header>
<div class="docs-shell">
  <aside class="side" data-side>${navHtml}</aside>
  <main class="doc">
    <p class="crumb"><span>${esc(page.group)}</span></p>
    <article class="prose">${body}</article>
    <p class="edit"><a href="${GH}/blob/main/${page.src}" target="_blank" rel="noopener">Edit this page on GitHub</a></p>
    ${pager}
  </main>
  ${tocHtml}
</div>
<footer class="foot small"><span>UPC ${VERSION} · AGPL-3.0</span><span>Not affiliated with Proxmox Server Solutions GmbH.</span></footer>
</body>
</html>
`;
};

let pageCount = 0;
for (const mode of Object.keys(MODES)) {
  const nav = buildNav(mode);
  const pages = nav.flatMap((g) => g.items.map(([src, out, title]) => ({ src, out, title, group: g.title, mode, nav })));
  const bySrc = new Map(pages.map((p) => [p.src, p]));
  const otherMode = mode === 'personal' ? 'shared' : 'personal';
  const otherOuts = new Set(buildNav(otherMode).flatMap((g) => g.items.map(([, out]) => out)));
  pages.forEach((page, i) => {
    page.bySrc = bySrc;
    const twinOut = page.out.replace(`docs/${mode}/`, `docs/${otherMode}/`);
    page.twins = { [otherMode]: otherOuts.has(twinOut) ? twinOut : `docs/${otherMode}/index.html`, [mode]: page.out };
    if (page.src === '@index') { page.md = modeIndexMd(mode); page.src = 'wiki/README.md'; page.title = MODES[mode].name; }
    const { html, toc } = render(page);
    const out = join(dist, page.out);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, layout({ title: page.title, body: html, page, toc, prev: pages[i - 1], next: pages[i + 1] }));
    pageCount++;
  });
}

/* ---------- docs start: choose the usage mode first, like in the setup ---------- */
{
  const card = (mode) => { const m = MODES[mode]; return `<a class="choice reveal" href="${mode}/index.html" data-mode="${mode}"><span class="tag">${m.tag}</span><b>${m.name}</b><p>${m.text}</p><ul>${m.points.map((x) => `<li>${esc(x)}</li>`).join('')}</ul><span class="go">Open the docs</span></a>`; };
  const body = `<h1>Documentation</h1><p class="lead-sm">UPC looks and works differently in its two usage modes: other menus, other pages, other options. Pick the mode you set up (or plan to) and you only get the articles that fit it. You can switch at any time in the sidebar.</p><div class="choices">${card('personal')}${card('shared')}</div><p class="note">Not sure? Start with <a href="personal/index.html" data-mode="personal">Only for me</a>. You can change the mode later under Admin · Settings, nothing is lost.</p>`;
  const page = { out: 'docs/index.html', src: 'wiki/README.md', group: 'Docs', mode: 'personal', nav: [], twins: {} };
  let html = layout({ title: 'Documentation', body, page, toc: [] });
  html = html.replace('<aside class="side" data-side>', '<aside class="side" data-side hidden>').replace('<body class="docs">', '<body class="docs chooser">').replace(/<p class="edit">[\s\S]*?<\/p>/, '').replace(/<p class="crumb">[\s\S]*?<\/p>/, '<p class="crumb"><span>Start</span></p>');
  writeFileSync(join(dist, 'docs/index.html'), html);
}

/* ---------- landing page placeholders ---------- */
const indexPath = join(dist, 'index.html');
writeFileSync(indexPath, readFileSync(indexPath, 'utf8').replaceAll('{{VERSION}}', VERSION).replaceAll('{{GH}}', GH).replaceAll('{{CHAPTERS}}', String(guide.pages.length)).replaceAll('{{SITE}}', SITE_URL));
writeFileSync(join(dist, '.nojekyll'), '');
console.log(`site: ${pageCount} docs pages, version ${VERSION}, written to ${relative(process.cwd(), dist) || '.'}`);
