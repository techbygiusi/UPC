// Builds the UPC website into website/dist: the landing page (website/static) plus every wiki page
// rendered to HTML under docs/. Run from anywhere: node website/scripts/build.mjs
// Set SITE_REPO=owner/name to point links at another repository.
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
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

// Browsers keep assets for some minutes. The content hash in the address makes a new page always load its own files.
const stamp = (data) => createHash('sha256').update(data).digest('hex').slice(0, 10);
const CSS = `assets/site.css?v=${stamp(readFileSync(join(dist, 'assets/site.css')))}`;
const JS = `assets/site.js?v=${stamp(readFileSync(join(dist, 'assets/site.js')))}`;
const BUILD = Date.now().toString(36); // for the search index, it changes with the pages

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
  ['wiki/themes.md', 'themes', 'Themes'],
  ['wiki/templates.md', 'templates', 'Templates'],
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
// line icons for the cards on the overview (24 x 24, stroke only)
const icon = (d) => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" aria-hidden="true">${d}</svg>`;
const START_CARDS = [
  ['installation.html', 'Installation', 'Requirements, install with Docker Compose and the first start.', '<path d="M12 4v10M8 10.5l4 4 4-4M4 16v4h16v-4"/>'],
  ['first-setup.html', 'First setup', 'The setup assistant: usage mode, administrator, Proxmox and e-mail.', '<path d="M13 3 5 13.5h6L10 21l9-11h-6.5z"/>'],
  ['guide/servers.html', 'Servers', 'Create, open and manage containers and VMs.', '<path d="M4 4h16v7H4zM4 13h16v7H4zM7.5 7.5h.01M7.5 16.5h.01"/>'],
  ['guide/appstore.html', 'App Store', 'Find and install ready-made applications.', '<path d="M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM16.75 13.5V20M13.5 16.75H20"/>'],
  ['guide/backups.html', 'Backups and snapshots', 'Back up, restore and schedule regular backups.', '<path d="M4 4v5h5M4.6 9A8 8 0 1 1 4 13M12 8.5V13l3 2"/>'],
  ['tiks.html', 'Tiks', 'The agents on your Proxmox nodes: when you need them and how to install them.', '<path d="m5 7 5 5-5 5M12.5 17H19"/>']
];
function modeIndexMd(mode) {
  const m = MODES[mode];
  const cards = START_CARDS.map(([href, title, text, d]) => `<a class="card" href="${href}">${icon(d)}<b>${title}</b><span>${text}</span></a>`).join('');
  const lines = [`# ${m.name}`, '', m.text, '', `<div class="cards">${cards}</div>`, '', '> [!IMPORTANT]', `> ${m.firewall}`, '', '## Run UPC', ''];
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

/* ---------- search: one entry per page section, one index per usage mode ---------- */
const plain = (h) => h.replace(/<a class="anchor"[\s\S]*?<\/a>/g, '').replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
function searchEntries(page, html) {
  const base = { u: page.out.replace(/^docs\//, ''), t: page.title, g: page.group };
  // the changelog and the overview would match nearly every word: find them by title only
  if (page.src === 'CHANGELOG.md' || page.md) return [{ ...base, h: '', x: '' }];
  return html.split(/(?=<h2 id=")/).map((part) => {
    const m = part.match(/^<h2 id="([^"]*)">([\s\S]*?)<\/h2>/);
    const rest = m ? part.slice(m[0].length) : part.replace(/<h1[\s\S]*?<\/h1>/, '');
    return { ...base, ...(m ? { u: `${base.u}#${m[1]}`, h: plain(m[2]) } : { h: '' }), x: plain(rest) };
  });
}

const layout = ({ title, body, page, toc, prev, next }) => {
  const base = posix.relative(posix.dirname(page.out), '.') || '.';
  const rel = (to) => posix.relative(posix.dirname(page.out), to) || basename(to);
  const href = (m) => rel(page.twins?.[m] || `docs/${m}/index.html`);
  const current = page.start ? '' : page.mode;
  const modeHtml = `<div class="seg" role="group" aria-label="Usage mode">${Object.keys(MODES).map((m) => `<a href="${href(m)}"${current === m ? ' aria-current="true"' : ''} data-mode="${m}">${MODES[m].name}</a>`).join('')}</div>`;
  const isLog = page.src === 'CHANGELOG.md';
  const tabs = [
    [current ? `docs/${current}/index.html` : 'docs/index.html', 'Documentation', !isLog],
    [current ? `docs/${current}/changelog.html` : 'docs/personal/changelog.html', 'Changelog', isLog],
    ['index.html', 'Website', false]
  ].map(([to, t, on]) => `<a href="${rel(to)}"${on ? ' aria-current="true"' : ''}>${t}</a>`).join('');
  const github = `<a class="gh" href="${GH}" target="_blank" rel="noopener">GitHub</a>`;
  const navHtml = `<div class="side-group side-links">${tabs}${github}</div>` + page.nav.map((g) => `<div class="side-group"><p class="side-title">${esc(g.title)}</p>${g.items.map(([, out, t]) => `<a href="${rel(out)}"${out === page.out ? ' aria-current="page"' : ''}>${esc(t)}</a>`).join('')}</div>`).join('');
  const tocHtml = toc.length ? `<nav class="toc" aria-label="On this page" data-toc><p class="side-title">On this page</p>${toc.map((h) => `<a href="#${h.id}">${h.text}</a>`).join('')}</nav>` : '';
  const pager = `<nav class="pager">${prev ? `<a href="${rel(prev.out)}" class="prev"><span>Previous</span>${esc(prev.title)}</a>` : '<span></span>'}${next ? `<a href="${rel(next.out)}" class="next"><span>Next</span>${esc(next.title)}</a>` : ''}</nav>`;
  return `<!DOCTYPE html>
<html lang="en" class="docs-page">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · UPC Docs</title>
<meta name="description" content="UPC documentation: ${esc(title)}">
<meta name="theme-color" content="#070909">
<link rel="icon" href="${base}/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${base}/${CSS}">
<script src="${base}/${JS}" defer></script>
</head>
<body class="docs">
<header class="top docs-top">
  <div class="docs-bar">
    <a class="brand" href="${base}/index.html" aria-label="UPC home"><span class="wordmark">UPC<i>.</i></span><span class="brand-sub">Docs</span></a>
    <button class="search-btn" type="button" data-search="${rel('docs')}" data-search-mode="${current}" data-search-v="${BUILD}" aria-label="Search the docs"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 5 5"/></svg><span>Search</span><kbd>Ctrl K</kbd></button>
    <div class="docs-right">${modeHtml}${github}</div>
    <button class="menu-btn" aria-label="Open the menu" aria-expanded="false" data-menu><span></span><span></span></button>
  </div>
  <nav class="docs-tabs" aria-label="Sections">${tabs}</nav>
</header>
<div class="docs-shell">
  <aside class="side" data-side>${navHtml}</aside>
  <main class="doc">
    <p class="crumb"><span>${esc(page.group)}</span></p>
    <article class="prose">${body}</article>
    <p class="edit"><a href="${GH}/blob/main/${page.src}" target="_blank" rel="noopener">Edit this page on GitHub</a></p>
    ${pager}
    <footer class="foot small"><span>UPC ${VERSION} · AGPL-3.0</span><span>Not affiliated with Proxmox Server Solutions GmbH.</span></footer>
  </main>
  ${tocHtml}
</div>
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
  const search = [];
  pages.forEach((page, i) => {
    page.bySrc = bySrc;
    const twinOut = page.out.replace(`docs/${mode}/`, `docs/${otherMode}/`);
    page.twins = { [otherMode]: otherOuts.has(twinOut) ? twinOut : `docs/${otherMode}/index.html`, [mode]: page.out };
    if (page.src === '@index') { page.md = modeIndexMd(mode); page.src = 'wiki/README.md'; page.title = MODES[mode].name; }
    const { html, toc } = render(page);
    search.push(...searchEntries(page, html));
    const out = join(dist, page.out);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, layout({ title: page.title, body: html, page, toc, prev: pages[i - 1], next: pages[i + 1] }));
    pageCount++;
  });
  writeFileSync(join(dist, `docs/search-${mode}.json`), JSON.stringify(search));
}

/* ---------- docs start: choose the usage mode first, like in the setup ---------- */
{
  const MODE_ICONS = {
    personal: '<path d="M8 4h8v7H8zM4 20v-5h16v5"/>',
    shared: '<path d="M5.5 5h6v5.5h-6zM2.5 19v-4.5h12V19M15 5h4v5.5h-4M17.5 14.5h4V19"/>'
  };
  const card = (mode) => { const m = MODES[mode]; return `<a class="card choice" href="${mode}/index.html" data-mode="${mode}">${icon(MODE_ICONS[mode])}<b>${m.name}</b><span>${m.text}</span><ul>${m.points.map((x) => `<li>${esc(x)}</li>`).join('')}</ul><span class="go">Open the docs</span></a>`; };
  // these pages exist in both modes; site.js points them at the mode used last
  const run = START_CARDS.filter(([href]) => !href.startsWith('guide/')).map(([href, title, text, d]) => `<a class="card" href="personal/${href}" data-any-mode>${icon(d)}<b>${title}</b><span>${text}</span></a>`).join('');
  const body = `<h1>Documentation</h1><p>UPC looks and works differently in its two usage modes: other menus, other pages, other options. Pick yours and you only get the articles that fit it. You can switch at any time at the top.</p>
<h2 id="usage-mode">Choose your usage mode</h2><div class="cards">${card('personal')}${card('shared')}</div><p>Not sure? Start with <a href="personal/index.html" data-mode="personal">Only for me</a>. You can change the mode later in the portal settings, nothing is lost.</p>
<h2 id="run-upc">Run UPC</h2><div class="cards three">${run}</div>`;
  const nav = [
    { title: 'Documentation', items: [['', 'docs/index.html', 'Start']] },
    { title: 'Usage mode', items: Object.keys(MODES).map((m) => ['', `docs/${m}/index.html`, MODES[m].name]) },
    { title: 'Run UPC', items: runPages.map(([src, slugName, title]) => [src, `docs/personal/${slugName}.html`, title]) }
  ];
  const page = { out: 'docs/index.html', src: 'wiki/README.md', group: 'Start', mode: 'personal', start: true, nav, twins: {} };
  const toc = [{ id: 'usage-mode', text: 'Choose your usage mode' }, { id: 'run-upc', text: 'Run UPC' }];
  let html = layout({ title: 'Documentation', body, page, toc });
  html = html.replace('<body class="docs">', '<body class="docs chooser">').replace(/<p class="edit">[\s\S]*?<\/p>/, '').replace(/<nav class="pager">[\s\S]*?<\/nav>/, '');
  writeFileSync(join(dist, 'docs/index.html'), html);
}

/* ---------- landing page and design page: placeholders, every asset address with its content hash ---------- */
for (const name of ['index.html', 'design.html']) {
  const file = join(dist, name);
  const html = readFileSync(file, 'utf8')
    .replace(/(["'])assets\/([\w.-]+\.(?:css|js))\1/g, (m, q, f) => `${q}assets/${f}?v=${stamp(readFileSync(join(dist, 'assets', f)))}${q}`)
    .replaceAll('{{VERSION}}', VERSION).replaceAll('{{GH}}', GH).replaceAll('{{CHAPTERS}}', String(guide.pages.length)).replaceAll('{{SITE}}', SITE_URL);
  writeFileSync(file, html);
}
{
  // the 404 page is served for any missing address, so its own files need addresses from the root
  const file = join(dist, '404.html');
  writeFileSync(file, readFileSync(file, 'utf8').replace('/assets/site.css', `/${CSS}`));
}

/* ---------- for search engines: every page of the site in sitemap.xml, the live demo stays out ---------- */
{
  const pages = [];
  const walk = (dir) => {
    for (const f of readdirSync(join(dist, dir), { withFileTypes: true })) {
      const rel = posix.join(dir, f.name);
      if (f.isDirectory()) { if (rel !== 'demo') walk(rel); } else if (f.name.endsWith('.html') && rel !== '404.html') pages.push(rel);
    }
  };
  walk('');
  const urls = pages.sort().map((p) => `${SITE_URL}/${p === 'index.html' ? '' : p}`);
  writeFileSync(join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${esc(u)}</loc></url>`).join('\n')}\n</urlset>\n`);
  writeFileSync(join(dist, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /demo/\n\nSitemap: ${SITE_URL}/sitemap.xml\n`);
}
writeFileSync(join(dist, '.nojekyll'), '');
console.log(`site: ${pageCount} docs pages, version ${VERSION}, written to ${relative(process.cwd(), dist) || '.'}`);
