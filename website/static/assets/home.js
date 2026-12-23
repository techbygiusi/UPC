// UPC start page: boot sequence, terminal, rack, decrypting headings, rocket. No dependencies.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const root = document.documentElement;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  // effects can be switched off with `effects off`; reduced motion in the system always wins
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
    ['ok', 'Started terminal for guest'], ['', ''], ['i', 'Welcome.']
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

  /* ---------- 2. terminal ---------- */
  const out = $('.tty-out'); const form = $('.tty-in'); const input = $('input', form); const label = $('label', form);
  let user = 'guest'; const history = []; let hpos = 0; let started = Date.now();
  const prompt = () => `${user}@upc:~$`;
  const add = (n) => { out.append(n); out.scrollTop = out.scrollHeight; return n; };
  const say = (text, cls = '') => add(el('p', cls, text));
  const row = (name, text, run) => {
    const r = el('div', 'tty-row'); let k;
    if (run) { k = el('button', '', name); k.type = 'button'; k.addEventListener('click', (e) => press(e, run)); } else k = el('b', '', name);
    r.append(k, el('span', '', text)); return add(r);
  };
  // segment bar with 20 parts, drawn instead of typed so every system shows it alike
  const meter = (on) => { const m = el('span', 'meter'); m.setAttribute('aria-hidden', 'true'); for (let i = 0; i < 20; i++) m.append(el('i', i < on ? 'on' : '')); return m; };
  const go = (id) => { const t = document.getElementById(id); if (t) t.scrollIntoView({ behavior: fx() ? 'smooth' : 'auto' }); };
  const link = (text, href) => { const p = el('p'); const a = el('a', '', text); a.href = href; a.target = '_blank'; a.rel = 'noopener'; p.append(a); add(p); };
  const APPS = [['VA', 'Vaultwarden'], ['UK', 'Uptime Kuma'], ['GI', 'Gitea'], ['IM', 'Immich'], ['PN', 'Paperless-ngx'], ['NE', 'Nextcloud'], ['N8', 'n8n'], ['OW', 'Open WebUI'], ['BS', 'BookStack'], ['NA', 'Navidrome']]; // all of them are in the official app repository
  const CMDS = {
    help: { d: 'Show all commands', f: () => { Object.entries(CMDS).forEach(([k, c]) => { if (c.d) row(k, c.d, k); }); say('There are a few more. Try things.', 'dim'); } },
    install: { d: 'Get UPC running', f: () => {
      const text = $('#cmd').innerText.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n').trim().replace(/\n{2,}/g, '\n');
      say('Run this on a Linux host next to your Proxmox:', 'dim'); add(el('pre', '', text));
      const b = el('button', 'copy', 'Copy'); b.type = 'button';
      b.addEventListener('click', async () => { try { await window.upcCopy(text); b.textContent = 'Copied'; b.classList.add('done'); } catch (_) { b.textContent = 'Select and copy it by hand'; } setTimeout(() => { b.textContent = 'Copy'; b.classList.remove('done'); }, 1600); });
      add(b); say('Then open http://<host>:3000', 'ok');
    } },
    apps: { d: 'Some apps from the App Store', f: () => { const g = el('div', 'tty-apps'); APPS.forEach(([m, n]) => { const s = el('span'); s.append(el('i', '', m), n); g.append(s); }); add(g); say('Each one gets its own container.', 'dim'); row('repo', 'All apps of the official repository', 'repo'); } },
    repo: { d: 'The official app repository', f: (a) => {
      if (a[0] === 'steps') { go('repository'); return; }
      link(REPO, REPO); say('In UPC: Admin, App Store, App Store Servers. Paste the address, click Add server.');
      say('Then enable the apps you want.', 'dim'); row('show', 'All steps on this page', 'repo steps');
    } },
    mode: { d: 'Switch: mode me, mode friends', f: (a) => {
      const w = a.join(' ');
      if (/^(me|only|personal)/.test(w)) { user = 'me'; say('Mode: Only for me', 'ok'); say('Your own cockpit. No users, no sharing, no firewall rules in your way.'); }
      else if (/^(friends?|share)/.test(w)) { user = 'friends'; say('Mode: Share with friends', 'ok'); say('Users, groups and self-service. Their servers are isolated from your LAN and from each other.'); }
      else { row('mode me', 'Only for me', 'mode me'); row('mode friends', 'Share with friends', 'mode friends'); return; }
      label.textContent = prompt(); glitch(label);
    } },
    status: { d: 'State of a sample cluster', f: () => { say('Sample data', 'dim'); [['pve-01', 4], ['pve-02', 5], ['pve-03', 2]].forEach(([n, c]) => row(n, 'online  cpu ').lastChild.append(meter(c), ` ${c * 5} %`)); row('quorum', 'OK'); row('tiks', '3 of 3 connected'); } },
    theme: { d: 'Recolour this terminal: theme set crimson', f: (a) => {
      const T = window.UPC_THEMES || [];
      const name = a[0] === 'set' ? a.slice(1).join('-') : a.join('-');
      const t = T.find((x) => x.id === name || x.name.toLowerCase().replace(/\s+/g, '-') === name);
      if (!name || !t) {
        if (name) say(`theme: ${name}: no such theme`, 'bad');
        T.forEach((x) => row(x.id, x.mood, `theme set ${x.id}`));
        say('Or build your own in the editor.', 'dim'); row('design', 'Open the Design page', 'design'); return;
      }
      paintTty(t); say(`Theme ${t.name}. Effect: ${t.fxName}.`, 'ok'); say(t.mood);
      const p = el('p'); const l = el('a', '', `See the whole portal in ${t.name}`); l.href = `design.html#${t.id}`; p.append(l); add(p);
      if (t.id !== 'neon') row('theme set neon', 'Back to Neon', 'theme set neon');
    } },
    design: { f: () => { say('Opening the Design page.', 'ok'); location.href = 'design.html'; } },
    rack: { d: 'Look at the hardware', f: () => { say('Opening the rack.', 'ok'); go('features'); } },
    screens: { d: 'See the portal', f: () => { say('Opening the screenshots.', 'ok'); go('screens'); } },
    docs: { d: 'Read the wiki', f: () => link('Open the documentation', DOCS) },
    github: { d: 'Read the source', f: () => { link('Open UPC on GitHub', GH); say('AGPL-3.0. Every line is public.', 'dim'); } },
    rocket: { d: 'Start the rocket', f: () => { if (!fx()) { say('Effects are off. The rocket stays on the pad.', 'dim'); return; } say('3 2 1 lift-off', 'ok'); launch(); } },
    effects: { d: 'effects off, effects on', f: (a) => {
      if (reduced.matches) { say('Your system asks for less motion, so effects stay off.', 'dim'); return; }
      if (a[0] === 'on' || a[0] === 'off') { setFx(a[0] === 'on'); store.set('upc-effects', a[0]); }
      say(`Effects are ${fx() ? 'on' : 'off'}.`, 'ok');
    } },
    reboot: { d: 'Boot this page again', f: () => { if (!fx()) { say('Effects are off, so there is no boot sequence.', 'dim'); return; } say('Only this page. UPC never restarts your nodes by itself.', 'dim'); setTimeout(startBoot, 900); } },
    clear: { d: 'Empty the screen', f: () => out.replaceChildren() },
    // not listed in help
    whoami: { f: () => say(user === 'guest' ? 'guest. Install UPC and you are the admin.' : user) },
    version: { f: () => say(`UPC ${VERSION}`) },
    uptime: { f: () => say(`${Math.round((Date.now() - started) / 1000)} seconds on this page`) },
    ls: { f: () => say('apps  backups  console  nodes  racks  servers  .secret', 'hi') },
    cat: { f: (a) => (a[0] === '.secret' ? say('↑ ↑ ↓ ↓ ← → ← → B A', 'ok') : say(`cat: ${a[0] || ''}: try .secret`, 'bad')) },
    orion: { f: () => { say('orion: Hi. I only do what you switch on for me.', 'ok'); } },
    tiks: { f: () => say('tik  tik  tik    3 nodes, all connected (sample data)', 'ok') },
    sudo: { f: () => { say('guest is not in the sudoers file. This incident will be reported to Orion.', 'bad'); glitch($('.tty')); } },
    rm: { f: () => { say('Nice try.', 'bad'); glitch($('.hero h1')); glitch($('.tty')); } },
    hack: { f: () => { $$('.hero h1, .tty, .top').forEach(glitch); say('Access granted. It was open source all along.', 'ok'); } },
    exit: { f: () => say('There is no way out. Try install.', 'dim') }
  };
  // `theme set <name>`: the terminal takes the colours of a UPC theme, the rest of the page stays Neon
  const TTY_VARS = ['--bg', '--surface', '--line', '--line-strong', '--heading', '--text', '--soft', '--neon', '--neon-line'];
  function paintTty(t) {
    const tty = $('.tty'); const c = t.c;
    if (t.id === 'neon') TTY_VARS.forEach((v) => tty.style.removeProperty(v));
    else Object.entries({ '--bg': c.bg, '--surface': c.surface, '--line': c.line, '--line-strong': c.line, '--heading': c.heading, '--text': c.text, '--soft': c.soft, '--neon': c.accent, '--neon-line': c.accent }).forEach(([k, v]) => tty.style.setProperty(k, v));
    glitch(tty);
  }
  const near = (w) => Object.keys(CMDS).find((k) => k.startsWith(w.slice(0, 2)));
  function exec(line) {
    const text = line.trim(); const p = el('p', 'in'); p.append(el('b', '', prompt()), ' ' + text); add(p);
    if (!text) return;
    history.push(text); hpos = history.length;
    const [c, ...args] = text.toLowerCase().split(/\s+/);
    if (Object.hasOwn(CMDS, c)) CMDS[c].f(args);
    else { say(`${c}: command not found`, 'bad'); const n = near(c); if (n) row(n, 'Did you mean this?', n); else row('help', 'Show all commands', 'help'); }
    // long answers start at their first line
    if (p.isConnected && out.scrollHeight - p.offsetTop + out.offsetTop > out.clientHeight) out.scrollTop = p.offsetTop - 12;
  }
  // buttons: a double click or a bouncing mouse button sends two clicks, the command runs once
  let pressed = ''; let pressedAt = -1e9;
  function press(e, cmd) {
    const now = performance.now(); const twice = e.detail > 1 || (cmd === pressed && now - pressedAt < 600);
    pressed = cmd; pressedAt = now;
    if (!twice) exec(cmd);
  }
  form.addEventListener('submit', (e) => { e.preventDefault(); const v = input.value; input.value = ''; exec(v); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); hpos = Math.max(0, Math.min(history.length, hpos + (e.key === 'ArrowUp' ? -1 : 1))); input.value = history[hpos] || ''; }
    if (e.key === 'Tab' && !e.shiftKey && input.value && !input.value.includes(' ')) { const hit = Object.keys(CMDS).filter((k) => k.startsWith(input.value.toLowerCase())); if (hit.length === 1 && hit[0] !== input.value) { e.preventDefault(); input.value = hit[0]; } }
    if (e.key.toLowerCase() === 'l' && e.ctrlKey) { e.preventDefault(); out.replaceChildren(); }
  });
  $$('[data-run]').forEach((b) => b.addEventListener('click', (e) => press(e, b.dataset.run)));
  label.textContent = prompt();
  say(`UPC ${VERSION} · Ultimate Private Cloud`, 'hi'); say('You are connected as guest. Just start typing.', 'dim'); say('');
  row('help', 'Show all commands', 'help'); row('install', 'Get UPC running', 'install'); row('rack', 'Look at the hardware', 'rack'); say('');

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
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (booting) { e.preventDefault(); endBoot(true); return; }
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    keys = [...keys, k].slice(-CODE.length);
    if (keys.join() === CODE.join()) { e.preventDefault(); input.value = ''; keys = []; launch(); return; }
    if (/^[a-z]$/.test(k) && !e.target.closest('input, textarea, button, a, summary, [contenteditable]') && form.getBoundingClientRect().bottom > 80 && form.getBoundingClientRect().top < innerHeight) input.focus({ preventScroll: true });
  });

  /* ---------- effects on or off, first visit ---------- */
  function setFx(on) { fxOn = on; root.dataset.fx = on ? 'on' : 'off'; }
  setFx(fxOn);
  reduced.addEventListener('change', () => setFx(!reduced.matches && store.get('upc-effects') !== 'off'));
  if (root.classList.contains('pre-boot')) { store.set('upc-boot-seen', '1'); startBoot(); }
  /* ---------- make it yours: one tile per theme, the button runs the command in the terminal above ---------- */
  const make = $('[data-make]');
  if (make) (window.UPC_THEMES || []).forEach((t) => {
    const li = el('li'); const a = el('a'); a.href = `design.html#${t.id}`;
    const im = el('img'); im.src = `design/${t.id}-thumb.webp`; im.alt = `UPC in the theme ${t.name}`; im.width = 640; im.height = 360; im.loading = 'lazy';
    a.append(im, el('span', '', t.name)); li.append(a); make.append(li);
  });
  $$('[data-run-top]').forEach((b) => b.addEventListener('click', () => { go('top'); exec(b.dataset.runTop); }));
})();
