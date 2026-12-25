// UPC start page: boot sequence, search, rack, decrypting headings, rocket. No dependencies.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const root = document.documentElement;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  // effects can be switched off with the search action Effects off; reduced motion in the system always wins
  const store = { get: (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* private mode */ } } };
  let fxOn = !reduced.matches && store.get('upc-effects') !== 'off';
  const fx = () => fxOn;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const glitch = (n) => { if (!fx() || !n) return; n.classList.remove('glitch'); void n.offsetWidth; n.classList.add('glitch'); setTimeout(() => n.classList.remove('glitch'), 300); };
  const DOCS = 'docs/index.html';
  const VERSION = document.body.dataset.version;
  const GH = document.body.dataset.gh;
  const REPO = $('#repo-url').textContent.trim();

  /* ---------- 1. boot ---------- */
  const boot = $('.boot'); const bootLog = $('.boot-log'); const segs = $('.segs');
  for (let i = 0; i < 32; i++) segs.append(el('span'));
  const BOOT = [
    ['i', `UPC ${VERSION} (tty1)`], ['i', 'Ultimate Private Cloud for Proxmox VE'], ['', ''],
    ['ok', 'Loaded neon theme'], ['ok', 'Mounted /opt/upc'], ['ok', 'Started backend'], ['ok', 'Reached Proxmox API on port 8006'],
    ['ok', 'pve-01 online'], ['ok', 'pve-02 online'], ['ok', 'pve-03 online'], ['ok', 'Quorum: cluster online'],
    ['ok', 'Tiks connected'], ['ok', 'Backup server found'], ['ok', 'App Store ready'], ['ok', 'Orion is listening'],
    ['ok', 'Search is ready'], ['', ''], ['i', 'Welcome.']
  ];
  let bootTimers = []; let booting = false; let queuedHeads = [];
  const endBoot = (quick) => {
    if (!booting) return;
    booting = false; bootTimers.forEach(clearTimeout); bootTimers = [];
    const done = () => { boot.hidden = true; boot.className = 'boot'; glitch($('.hero h1')); queuedHeads.forEach(decrypt); queuedHeads = []; };
    if (quick || !fx()) done(); else { boot.classList.add('out'); setTimeout(done, 260); }
  };
  const startBoot = () => {
    root.classList.remove('pre-boot');
    if (!fx()) { boot.hidden = true; return; }
    bootTimers.forEach(clearTimeout); bootTimers = []; booting = true;
    boot.className = 'boot'; boot.hidden = false; bootLog.replaceChildren(); $$('span', segs).forEach((s) => s.classList.remove('on'));
    const at = (ms, f) => bootTimers.push(setTimeout(f, ms));
    let t = 120;
    BOOT.forEach(([k, text], i) => {
      t += [60, 110, 70, 150, 90][i % 5];
      at(t, () => {
        if (k === 'ok') bootLog.append('[  ', el('b', '', 'OK'), `  ] ${text}\n`); else bootLog.append(el('i', '', text), '\n');
        const n = Math.round((i + 1) / BOOT.length * segs.children.length);
        $$('span', segs).forEach((s, j) => s.classList.toggle('on', j < n));
      });
    });
    at(t + 260, () => boot.classList.add('title'));
    at(t + 1050, () => endBoot(false));
  };
  boot.addEventListener('click', () => endBoot(true));

  /* ---------- 2. search: works like Ctrl K in UPC, with sample data and the actions of this page ---------- */
  const pane = $('.find'); const input = $('#find'); const res = $('#find-res');
  const go = (id) => { const t = document.getElementById(id); if (t) t.scrollIntoView({ behavior: fx() ? 'smooth' : 'auto' }); };
  // portal results open the matching screenshot in the gallery
  const shot = (name) => () => { const b = $(`[data-shot="${name}"]`); if (b) b.click(); go('screens'); return 'Opening the screenshot.'; };
  const open = (href, text) => () => { if (/^https?:/.test(href)) window.open(href, '_blank', 'noopener'); else location.href = href; return text; };
  const APPS = [['VA', 'Vaultwarden'], ['UK', 'Uptime Kuma'], ['GI', 'Gitea'], ['IM', 'Immich'], ['PN', 'Paperless-ngx'], ['NE', 'Nextcloud'], ['N8', 'n8n'], ['OW', 'Open WebUI'], ['BS', 'BookStack'], ['NA', 'Navidrome']]; // all of them are in the official app repository, the rack tiles use them
  const ITEMS = [
    // sample data of a small cluster, as the portal would find it
    { g: 'Servers', n: 'vault', p: 'Servers › pve3', ic: 'VA', m: 'running', mc: 'ok', k: 'vaultwarden password', run: shot('server-detail') },
    { g: 'Servers', n: 'immich', p: 'Servers › pve1', ic: 'IM', m: 'running', mc: 'ok', k: 'photos', run: shot('server-detail') },
    { g: 'Servers', n: 'minecraft', p: 'Servers › pve3', ic: 'MC', m: 'stopped', k: 'game', run: shot('server-detail') },
    { g: 'Apps', n: 'Vaultwarden', p: 'App Store › Installed', ic: 'VA', k: 'vault password', run: shot('appstore') },
    { g: 'Apps', n: 'Nextcloud', p: 'App Store', ic: 'NE', k: 'files cloud', run: shot('appstore') },
    { g: 'Pages', n: 'Backup Center', p: 'Admin › Backup Center', ic: 'BC', m: '421 backups', k: 'backup pbs restore', run: shot('backups') },
    { g: 'Pages', n: 'Updates', p: 'Admin › Patch management', ic: 'UP', m: '12 pending', mc: 'warn', k: 'update patch cve cvss', run: shot('updates') },
    { g: 'Pages', n: 'Files', p: 'Servers › vault › Files', ic: 'FI', k: 'files upload download edit vault', run: shot('files') },
    { g: 'Pages', n: 'Terminal', p: 'Servers › vault › Terminal', ic: 'TE', k: 'console shell ssh vault', run: shot('terminal') },
    { g: 'Pages', n: 'Custom Dashboard', p: 'Dashboard › Custom', ic: 'CD', k: 'dashboard wall status', run: shot('custom-dashboard') },
    { g: 'Nodes', n: 'pve1', p: 'Cluster › Nodes', ic: 'P1', m: 'restart needed', mc: 'warn', k: 'update reboot node', run: shot('dashboard') },
    { g: 'Settings', n: 'Backup Server', p: 'Admin › Portal settings › Backup Server', ic: 'PB', k: 'backup pbs datastore', run: shot('backups') },
    { g: 'Settings', n: 'Update check time', p: 'Admin › Patch management › Schedule', ic: 'UP', k: 'update schedule', run: shot('updates') },
    { g: 'Settings', n: 'Pocket ID', p: 'User settings › Pocket ID', ic: 'ID', k: 'pocket sso login oidc passkey', run: open(DOCS, 'Opening the docs.') },
    { g: 'Settings', n: 'Public address', p: 'Admin › Public Access › Pangolin', ic: 'PA', k: 'pangolin domain public', run: shot('public-access') },
    { g: 'Actions', n: 'Restart vault', p: 'Servers › vault › Actions', ic: '↻', k: 'vault reboot', run: () => 'In UPC this asks once, then restarts vault.' },
    { g: 'Actions', n: 'Back up vault now', p: 'Servers › vault › Backups', ic: 'BK', k: 'vault backup snapshot', run: () => 'In UPC this starts a backup of vault.' },
    // this website
    { g: 'This website', n: 'Live demo', p: 'Start page › Try it', ic: 'LD', k: 'demo live try test portal sample', run: () => { go('demo'); return 'Opening the live demo.'; } },
    { g: 'This website', n: 'Install UPC', p: 'Start page › Install', ic: 'IN', k: 'install setup docker get', run: () => { go('install'); return 'Opening the install steps.'; } },
    { g: 'This website', n: 'Screenshots', p: 'Start page › Screens', ic: 'SC', k: 'screens screenshots portal', run: () => { go('screens'); return 'Opening the screenshots.'; } },
    { g: 'This website', n: 'Rack', p: 'Start page › Features', ic: 'RK', k: 'rack features hardware', run: () => { go('features'); return 'Opening the rack.'; } },
    { g: 'This website', n: 'Only for me or Share with friends', p: 'Start page › Modes', ic: 'MO', k: 'mode modes friends share me', run: () => { go('modes'); return 'Opening the two modes.'; } },
    { g: 'This website', n: 'Design your UPC', p: 'Design', ic: 'DE', k: 'design theme editor colour', run: open('design.html', 'Opening the Design page.') },
    { g: 'This website', n: 'Official app repository', p: 'Start page › Apps', ic: 'AR', k: 'repo repository apps catalog', run: () => { go('repository'); return 'Opening the app repository.'; } },
    { g: 'This website', n: 'Documentation', p: 'Docs', ic: 'DO', k: 'docs wiki help', run: open(DOCS, 'Opening the docs.') },
    { g: 'This website', n: 'Source code', p: 'GitHub', ic: 'GH', k: 'github source code agpl', run: open(GH, 'Opening GitHub.') },
    { g: 'Actions', n: 'Rocket', p: 'This page', ic: 'RO', k: 'rocket launch fly', run: () => { if (!fx()) return 'Effects are off. The rocket stays on the pad.'; launch(); return '3 2 1 lift-off'; } },
    { g: 'Actions', n: 'Effects off', p: 'This page', ic: 'FX', k: 'effects glitch motion off', run: () => { setFx(false); store.set('upc-effects', 'off'); stopDemo(); return 'Effects are off.'; } },
    { g: 'Actions', n: 'Effects on', p: 'This page', ic: 'FX', k: 'effects glitch motion on', run: () => { if (reduced.matches) return 'Your system asks for less motion, so effects stay off.'; setFx(true); store.set('upc-effects', 'on'); return 'Effects are on.'; } },
    { g: 'Actions', n: 'Boot this page again', p: 'This page', ic: 'BO', k: 'reboot boot restart page', run: () => { if (!fx()) return 'Effects are off, so there is no boot sequence.'; setTimeout(startBoot, 700); return 'Only this page. UPC never restarts your nodes by itself.'; } }
  ];
  // one action per UPC theme: the search takes its colours, the rest of the page stays Neon
  (window.UPC_THEMES || []).forEach((t) => ITEMS.push({ g: 'Actions', n: `Theme ${t.name}`, p: 'User settings › Appearance', ic: 'TH', k: `theme colour color ${t.id} ${t.mood}`, run: () => { paintFind(t); return `Theme ${t.name}. ${t.mood}`; } }));
  const FAVS = ['vault', 'Vaultwarden', 'Backup Center', 'Updates', 'Files', 'pve1', 'Public address', 'Custom Dashboard', 'Install UPC', 'Rack', 'Documentation', 'Rocket'];
  const RECENT = ['Backup Center', 'vault', 'Updates'];
  const byName = (n) => ITEMS.find((x) => x.n === n);
  const FIND_VARS = ['--bg', '--surface', '--line', '--line-strong', '--heading', '--text', '--soft', '--neon', '--neon-line'];
  function paintFind(t) {
    const c = t.c;
    if (t.id === 'neon') FIND_VARS.forEach((v) => pane.style.removeProperty(v));
    else Object.entries({ '--bg': c.bg, '--surface': c.surface, '--line': c.line, '--line-strong': c.line, '--heading': c.heading, '--text': c.text, '--soft': c.soft, '--neon': c.accent, '--neon-line': c.accent }).forEach(([k, v]) => pane.style.setProperty(k, v));
    glitch(pane);
  }
  let hits = []; let sel = 0; let msg = null;
  const itemEl = (x, i) => {
    const b = el('button', 'find-it' + (i === sel && input.value.trim() ? ' sel' : '')); b.type = 'button';
    const tx = el('span'); tx.append(el('b', '', x.n), el('small', '', x.p));
    b.append(el('span', 'ic', x.ic), tx);
    if (x.m) b.append(el('em', x.mc || '', x.m));
    b.addEventListener('click', () => { sel = i; run(x); });
    return b;
  };
  function draw() {
    const q = input.value.trim().toLowerCase();
    const parts = [];
    if (msg) parts.push(msg);
    if (!q) {
      hits = [];
      parts.push(el('h4', '', 'Favourites'));
      const f = el('div', 'find-favs');
      FAVS.map(byName).forEach((x) => { const b = el('button', '', x.ic); b.type = 'button'; b.title = x.n; b.setAttribute('aria-label', x.n); b.addEventListener('click', () => run(x)); f.append(b); });
      parts.push(f, el('h4', '', 'Recent'));
      RECENT.map(byName).forEach((x) => parts.push(itemEl(x, -1)));
    } else {
      const words = q.split(/\s+/);
      hits = ITEMS.filter((x) => words.every((w) => `${x.n} ${x.p} ${x.k}`.toLowerCase().includes(w)));
      // grouped like the portal, the first group of a hit decides the order
      const groups = [...new Set(hits.map((x) => x.g))];
      hits = groups.flatMap((g) => hits.filter((x) => x.g === g));
      sel = Math.max(0, Math.min(sel, hits.length - 1));
      if (!hits.length) parts.push(el('p', 'find-none', 'Nothing found. Try vault, backup, update, theme or rocket.'));
      let g = '';
      hits.forEach((x, i) => { if (x.g !== g) { g = x.g; parts.push(el('h4', '', g)); } parts.push(itemEl(x, i)); });
    }
    res.replaceChildren(...parts);
    const s = $('.find-it.sel', res);
    if (s) { const top = s.offsetTop - res.offsetTop; if (top < res.scrollTop || top + s.offsetHeight > res.scrollTop + res.clientHeight) res.scrollTop = top - 40; }
  }
  function run(x) {
    if (!x) return;
    const text = x.run();
    msg = text ? el('p', 'find-msg', text) : null;
    draw(); res.scrollTop = 0;
  }
  input.addEventListener('input', () => { sel = 0; msg = null; draw(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, Math.min(hits.length - 1, sel + (e.key === 'ArrowDown' ? 1 : -1))); draw(); }
    if (e.key === 'Enter') { e.preventDefault(); run(hits[sel]); }
    if (e.key === 'Escape') { input.value = ''; msg = null; draw(); }
  });
  // short demo: types a few searches until the visitor touches the search; off with effects off
  let demo = 0; let inView = true;
  const stopDemo = () => { demo++; };
  ['pointerdown', 'focusin', 'keydown'].forEach((t) => pane.addEventListener(t, (e) => { if (e.isTrusted) stopDemo(); }, true));
  new IntersectionObserver((es) => es.forEach((e) => { inView = e.isIntersecting; })).observe(pane);
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  async function playDemo() {
    const me = ++demo; const live = () => me === demo && fx();
    const PLAN = [['vault', 2], ['backup', 1], ['update', 1], ['pocket', 0], ['theme', 2], ['rocket', 0]];
    await pause(1200);
    for (let n = 0; live(); n++) {
      while (live() && (booting || !inView || document.hidden)) await pause(500);
      const [w, down] = PLAN[n % PLAN.length];
      for (const ch of w) { if (!live()) return; input.value += ch; sel = 0; msg = null; draw(); await pause(110); }
      for (let d = 0; d < down; d++) { await pause(800); if (!live()) return; sel++; draw(); }
      await pause(2600); if (!live()) return;
      input.value = ''; sel = 0; draw();
      await pause(1400);
    }
  }
  // typed from another place on the page: the search runs it like a visitor would
  function runQuery(q) {
    stopDemo(); input.value = q; sel = 0; msg = null; draw(); run(hits[0]);
  }
  draw();
  if (fx()) playDemo();

  /* ---------- 3. rack ---------- */
  const T = () => `${(1.3 + Math.random() * 3).toFixed(2)}s`;
  const many = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
  const HW = {
    bar: () => `<span class="bar">${many(18, (i) => `<span class="${i < 13 ? 'on' : ''}"></span>`)}</span>`,
    ports: () => `<span class="ports">${many(24, (i) => `<span class="${i % 7 === 3 ? '' : 'l'}" style="--t:${T()}"></span>`)}</span>`,
    bays: (n) => `<span class="bays">${many(n, () => `<span style="--t:${T()}"></span>`)}</span>`,
    tiles: () => `<span class="mono">${APPS.slice(0, 6).map(([m]) => `<span>${m}</span>`).join('')}</span>`,
    wave: () => `<span class="wave">${many(20, (i) => `<span style="--h:${6 + Math.round(Math.abs(Math.sin(i * 1.3)) * 20)}px;--t:${(0.5 + (i % 5) * 0.17).toFixed(2)}s"></span>`)}</span>`,
    vents: () => `<span class="vents">${many(22, () => '<span></span>')}</span>`,
    lock: () => '<span class="lock"><b>2FA</b> on   <b>SSO</b> on</span>',
    upd: () => '<span class="lock">3 updates, 1 with <b>CVSS</b></span>'
  };
  const UNITS = [
    { n: 'Cluster health', s: 'The whole cluster at a glance', u: 1, hw: 'bar', img: 'dashboard', t: 'Nodes, quorum, Ceph and storage on one screen, plus a shareable Custom Dashboard for a wall display.', log: ['nodes and quorum', 'Ceph and storage', 'Custom Dashboard'] },
    { n: 'Public Access', s: 'Online without opening your router', u: 1, hw: 'ports', img: 'public-access', t: 'Publish websites and TCP or UDP ports through Pangolin under your own domains, without opening your router.', log: ['websites', 'TCP and UDP ports', 'your own domains'] },
    { n: 'Security', s: 'Know who signs in', u: 1, hw: 'lock', t: 'Two-factor, Pocket ID single sign-on, signed-in devices, audit log and a strict Content-Security-Policy.', log: ['second factor', 'Pocket ID single sign-on', 'signed-in devices', 'audit log'] },
    { n: 'Servers', s: 'Containers and VMs, right in the browser', u: 2, hw: 'bays', a: 14, img: 'server-detail', t: 'Containers and VMs: create, start, stop, clone, resize. Terminal, VNC and RDP right in the browser, plus a file manager.', log: ['create, start, stop, clone, resize', 'Terminal, VNC and RDP', 'file manager'] },
    { n: 'App Store', s: 'Every app in its own container', u: 2, hw: 'tiles', img: 'appstore', t: 'Docker Compose apps installed into their own container, with credentials, public address and nightly updates.', log: ['own container', 'credentials', 'public address', 'nightly updates'] },
    { n: 'Orion', s: 'An assistant on your terms', u: 1, hw: 'wave', t: 'An assistant through Hermes Agent, OpenClaw or any OpenAI compatible model API, only with the permissions you switch on.', log: ['connected to your model', 'only the permissions you switch on'] },
    { n: 'Patch management', s: 'Knows what is outdated', u: 1, hw: 'upd', warn: 1, img: 'updates', t: 'Daily update check of nodes, containers and Linux VMs, vulnerability data from OSV with CVSS. Never restarts anything by itself.', log: ['daily check', 'vulnerabilities from OSV', 'no automatic restarts'] },
    { n: 'Backups', s: 'Back up, restore, roll back', u: 2, hw: 'bays', a: 10, img: 'backups', t: 'Proxmox Backup Server, backup jobs of the cluster, restore and protection. Snapshots right on the details page.', log: ['Proxmox Backup Server', 'backup jobs', 'restore and protection', 'snapshots'] },
    { n: 'Homelab tools', s: 'Everything else around the rack', u: 1, hw: 'vents', t: 'IP address management, racks, scheduled tasks and scripts, logs and outage mails.', log: ['IP addresses and racks', 'tasks and scripts', 'logs and outage mails'] }
  ];
  const rack = $('.rack'); const info = $('.info');
  let u = UNITS.reduce((s, x) => s + x.u, 0);
  UNITS.forEach((x, i) => {
    const li = el('li'); const b = el('button', 'unit'); b.type = 'button'; b.style.setProperty('--u', x.u); b.setAttribute('aria-controls', 'unit-info'); b.setAttribute('aria-expanded', 'false');
    b.innerHTML = `<span class="ear">${u}</span><span class="face"><span class="led${x.warn ? ' warn' : ''}" style="--t:${T()}"></span><span class="name">${x.n}</span><span class="sub">${x.s}</span><span class="hw" aria-hidden="true">${HW[x.hw](x.a)}</span></span><span class="ear">${u}</span>`;
    u -= x.u; b.addEventListener('click', () => pick(i)); li.append(b); rack.append(li);
  });
  // all devices start closed; a click opens one, a second click closes it again
  function pick(i) {
    const btns = $$('.unit', rack); const x = UNITS[i]; const close = btns[i].getAttribute('aria-expanded') === 'true';
    const before = btns[i].getBoundingClientRect().top;
    btns.forEach((b, k) => b.setAttribute('aria-expanded', String(k === i && !close)));
    info.hidden = close;
    if (!close) {
      const left = el('div'); left.append(el('p', '', x.t));
      if (x.img) { const m = el('button', 'more', 'Show it in the portal'); m.type = 'button'; m.addEventListener('click', () => { $(`[data-shot="${x.img}"]`).click(); go('screens'); }); left.append(m); }
      const pre = el('pre'); x.log.forEach((l) => pre.append('[  ', el('b', '', 'OK'), `  ] ${l}\n`));
      info.replaceChildren(left, pre); rack.children[i].append(info);
    }
    // the clicked device stays where it is, even if another one above it closes
    window.scrollBy({ top: btns[i].getBoundingClientRect().top - before, behavior: 'instant' });
    if (!close) glitch($('.name', btns[i]));
  }

  /* ---------- 4. decrypting headings ---------- */
  const SIGNS = '01#$%&/<>[]{}=+*?ABCDEFX7';
  const waiting = new Set($$('.block-head h2'));
  function decrypt(h) {
    if (!fx() || h.dataset.busy) return;
    h.dataset.busy = '1'; const text = h.textContent; h.setAttribute('aria-label', text);
    const box = el('span'); box.setAttribute('aria-hidden', 'true'); const chars = [];
    text.split(' ').forEach((w, i) => { if (i) box.append(' '); const s = el('span', 'dec-w'); [...w].forEach((c) => { const n = el('span', 'dec-c', c); s.append(n); chars.push([n, c]); }); box.append(s); });
    h.replaceChildren(box);
    chars.map(([n]) => n.getBoundingClientRect().width).forEach((w, i) => { chars[i][0].style.width = `${w}px`; });
    const t0 = performance.now(); let last = 0;
    const tick = (t) => {
      const done = (t - t0) / 34 - 6;
      if (t - last > 45 || last === 0) { last = t; chars.forEach(([n, c], i) => { const ok = i < done; n.textContent = ok ? c : SIGNS[Math.floor(Math.random() * SIGNS.length)]; n.classList.toggle('x', !ok); }); }
      if (done < chars.length + 2 && fx()) requestAnimationFrame(tick); else { h.textContent = text; h.removeAttribute('aria-label'); delete h.dataset.busy; }
    };
    requestAnimationFrame(tick);
  }
  const seen = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting && waiting.has(e.target)) { waiting.delete(e.target); if (booting) queuedHeads.push(e.target); else decrypt(e.target); } }), { rootMargin: '0px 0px -12% 0px' });
  waiting.forEach((h) => seen.observe(h));

  /* ---------- 5. rocket ---------- */
  const ROCKET = '<svg viewBox="0 0 24 24" width="92" height="92" fill="#070909" stroke="#c5ff3a" stroke-width="1.3" stroke-linecap="square"><g transform="rotate(-45 12 12)"><path d="M12.5 15.5 8.5 11.5c1.6-4.4 4.8-7.2 10-7.9.3 0 .5.2.5.5-.7 5.2-3.5 8.4-7.9 10z"/><path d="M8.5 11.5H5.2l2.4-3.1c.4-.5 1-.8 1.6-.8h2.2"/><path d="M12.5 15.5v3.3l3.1-2.4c.5-.4.8-1 .8-1.6v-2.2"/><circle cx="15" cy="9" r="1.3"/><path d="M6.5 15.5c-1.3.4-2 1.7-2 3.9 2.2 0 3.5-.7 3.9-2" stroke="#ffe500"/></g></svg>';
  let flying = false;
  function launch() {
    if (flying || !fx()) return;
    flying = true; root.classList.add('launching');
    const W = innerWidth; const H = innerHeight; const full = root.scrollHeight - H;
    // starts where the rocket in the scrollbar is right now
    const a = [W - 8, 20 + (full > 0 ? scrollY / full : 0) * (H - 40)];
    const pts = [a, [W * 0.93, H * 1.25], [W * 0.62, H * 0.62], [-W * 0.12, -H * 0.2]];
    const at = (t, i) => { const m = 1 - t; return m * m * m * pts[0][i] + 3 * m * m * t * pts[1][i] + 3 * m * t * t * pts[2][i] + t * t * t * pts[3][i]; };
    const r = el('div', 'rocket'); r.innerHTML = ROCKET; document.body.append(r);
    const t0 = performance.now(); let last = 0;
    const fly = (now) => {
      const p = Math.min(1, (now - t0) / 2600); const t = p * p * (1.6 - 0.6 * p);
      const x = at(t, 0); const y = at(t, 1); const dx = at(t + 0.01, 0) - x; const dy = at(t + 0.01, 1) - y; const ang = Math.atan2(dy, dx);
      r.style.transform = `translate(${x - 46}px, ${y - 46}px) rotate(${ang * 180 / Math.PI + 90}deg)`;
      if (now - last > 28) { last = now; const s = el('span', 'spark'); const j = (Math.random() - 0.5) * 22; s.style.left = `${x - Math.cos(ang) * 50 - Math.sin(ang) * j}px`; s.style.top = `${y - Math.sin(ang) * 50 + Math.cos(ang) * j}px`; if (Math.random() > 0.75) s.style.background = 'var(--warn)'; document.body.append(s); setTimeout(() => s.remove(), 700); }
      if (p < 1) requestAnimationFrame(fly); else { r.remove(); flying = false; root.classList.remove('launching'); glitch($('.hero h1')); }
    };
    requestAnimationFrame(fly);
  }

  /* ---------- keys: skip boot, Konami code, start typing anywhere ---------- */
  const CODE = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a']; let keys = [];
  document.addEventListener('keydown', (e) => {
    // Ctrl K as in UPC
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !booting) { e.preventDefault(); stopDemo(); go('top'); input.focus({ preventScroll: true }); input.select(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (booting) { e.preventDefault(); endBoot(true); return; }
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    keys = [...keys, k].slice(-CODE.length);
    if (keys.join() === CODE.join()) { e.preventDefault(); input.value = ''; keys = []; launch(); return; }
    if (/^[a-z]$/.test(k) && !e.target.closest('input, textarea, button, a, summary, [contenteditable]') && pane.getBoundingClientRect().bottom > 80 && pane.getBoundingClientRect().top < innerHeight) { stopDemo(); if (!input.matches(':focus')) { input.value = ''; draw(); } input.focus({ preventScroll: true }); }
  });

  /* ---------- effects on or off, first visit ---------- */
  function setFx(on) { fxOn = on; root.dataset.fx = on ? 'on' : 'off'; }
  setFx(fxOn);
  reduced.addEventListener('change', () => setFx(!reduced.matches && store.get('upc-effects') !== 'off'));
  if (root.classList.contains('pre-boot')) { store.set('upc-boot-seen', '1'); startBoot(); }
  /* ---------- make it yours: one tile per theme, the button runs the theme in the search above ---------- */
  const make = $('[data-make]');
  if (make) (window.UPC_THEMES || []).forEach((t) => {
    const li = el('li'); const a = el('a'); a.href = `design.html#${t.id}`;
    const im = el('img'); im.src = `design/${t.id}-thumb.webp`; im.alt = `UPC in the theme ${t.name}`; im.width = 640; im.height = 360; im.loading = 'lazy';
    a.append(im, el('span', '', t.name)); li.append(a); make.append(li);
  });
  /* ---------- live demo: loads the portal into the frame on request; phones open it as a page ---------- */
  const demoBox = $('[data-demo]');
  if (demoBox) {
    const frameBox = $('.demo-frame', demoBox); let frame = null;
    const wide = () => matchMedia('(min-width: 761px)').matches;
    const mark = (page) => $$('[data-demo-go]', demoBox).forEach((a) => a.setAttribute('aria-current', String(a.dataset.demoGo === page)));
    const startDemo = (page) => {
      if (!wide()) { location.href = `demo/#${page}`; return; }
      if (!frame) { frame = el('iframe'); frame.title = 'UPC live demo'; frame.setAttribute('allow', 'clipboard-write'); frameBox.append(frame); demoBox.classList.add('live'); }
      // a running demo changes the page itself, so a chosen theme or language stays
      const m = page.match(/^(admin|user)-?(.*)$/);
      let inside = null; try { inside = frame.contentWindow.__demoGo; } catch (e) { inside = null; }
      if (inside && m) inside((m[1] === 'admin' ? 'admin' : 'dashboard') + (m[2] ? `?tab=${m[2]}` : ''));
      else frame.src = `demo/?embed=1&v=${Date.now().toString(36)}#${page}`;
      mark(page);
    };
    $$('[data-demo-start]').forEach((b) => b.addEventListener('click', (e) => {
      e.preventDefault(); go('demo');
      if (wide()) { if (!frame) startDemo('user'); } else if (b.closest('[data-demo]')) startDemo('user');
    }));
    $$('[data-demo-go]', demoBox).forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); startDemo(a.dataset.demoGo); frameBox.scrollIntoView({ behavior: fx() ? 'smooth' : 'auto', block: 'nearest' }); }));
  }

  $$('[data-run-top]').forEach((b) => b.addEventListener('click', () => { go('top'); runQuery(b.dataset.runTop); }));
})();
