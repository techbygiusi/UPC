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

/* ---------- pages: source file (repo relative) -> output (dist relative) ---------- */
const guide = JSON.parse(readFileSync(join(root, 'wiki/guide/pages.json'), 'utf8'));
const nav = [
  { title: 'Start here', items: [
    ['wiki/README.md', 'docs/index.html', 'Overview'],
    ['wiki/installation.md', 'docs/installation.html', 'Installation'],
    ['wiki/first-setup.md', 'docs/first-setup.html', 'First setup'],
    ['wiki/configuration.md', 'docs/configuration.html', 'Configuration'],
    ['wiki/reverse-proxy.md', 'docs/reverse-proxy.html', 'HTTPS and reverse proxy'],
    ['wiki/single-sign-on.md', 'docs/single-sign-on.html', 'Single sign-on and MFA'],
    ['wiki/updating.md', 'docs/updating.html', 'Updating and backups'],
    ['wiki/tiks.md', 'docs/tiks.html', 'Tiks: node agents'],
    ['deploy/guacd-gateway/README.md', 'docs/remote-desktop-gateway.html', 'Remote desktop gateway'],
    ['wiki/troubleshooting.md', 'docs/troubleshooting.html', 'Troubleshooting and FAQ'],
    ['CHANGELOG.md', 'docs/changelog.html', 'Changelog']
  ] },
  { title: 'User guide', items: [['wiki/guide/README.md', 'docs/guide/index.html', 'All chapters']] },
  ...guide.order.map((g) => ({
    title: guide.groups[g], sub: true,
    items: guide.pages.filter((p) => p.group === g).map((p) => [`wiki/guide/${p.file}`, `docs/guide/${p.file.replace(/\.md$/, '.html')}`, p.title])
  })).filter((g) => g.items.length)
];
const pages = nav.flatMap((g) => g.items.map(([src, out, title]) => ({ src, out, title, group: g.title })));
const bySrc = new Map(pages.map((p) => [p.src, p]));

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slug = (s) => String(s).toLowerCase().replace(/<[^>]+>/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const shotDir = 'assets/guide';
mkdirSync(join(dist, shotDir), { recursive: true });

function resolveLink(href, page) {
  if (/^(https?:|mailto:|#)/.test(href)) return href;
  const [path, hash] = href.split('#');
  const target = posix.normalize(posix.join(posix.dirname(page.src), path));
  const rel = (to) => posix.relative(posix.dirname(page.out), to) || basename(to);
  if (bySrc.has(target)) return rel(bySrc.get(target).out) + (hash ? `#${hash}` : '');
  if (/\.(jpe?g|png|webp|svg)$/i.test(target) && existsSync(join(root, target))) {
    const name = target.replace(/^frontend\/public\/help\/en\/dark\/classic\//, '').replace(/[\/]/g, '-');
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
  let src = readFileSync(join(root, page.src), 'utf8');
  src = src.replace(/^<sub>.*<\/sub>\s*$/gm, '');
  const html = md.parse(src);
  return { html, toc };
}

const layout = ({ title, body, page, toc, prev, next }) => {
  const base = posix.relative(posix.dirname(page.out), '.') || '.';
  const rel = (to) => posix.relative(posix.dirname(page.out), to) || basename(to);
  const navHtml = nav.map((g) => `<div class="side-group${g.sub ? ' sub' : ''}"><p class="side-title">${esc(g.title)}</p>${g.items.map(([, out, t]) => `<a href="${rel(out)}"${out === page.out ? ' aria-current="page"' : ''}>${esc(t)}</a>`).join('')}</div>`).join('');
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
    <a href="${rel('docs/installation.html')}">Install</a>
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

pages.forEach((page, i) => {
  const { html, toc } = render(page);
  const out = join(dist, page.out);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, layout({ title: page.title, body: html, page, toc, prev: pages[i - 1], next: pages[i + 1] }));
});

/* ---------- landing page placeholders ---------- */
const indexPath = join(dist, 'index.html');
writeFileSync(indexPath, readFileSync(indexPath, 'utf8').replaceAll('{{VERSION}}', VERSION).replaceAll('{{GH}}', GH).replaceAll('{{CHAPTERS}}', String(guide.pages.length)).replaceAll('{{SITE}}', SITE_URL));
writeFileSync(join(dist, '.nojekyll'), '');
console.log(`site: ${pages.length} docs pages, version ${VERSION}, written to ${relative(process.cwd(), dist) || '.'}`);
