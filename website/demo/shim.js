/* UPC live demo: the real portal frontend without a backend.
   Every /api request is answered from recorded sample data (window.__DEMO_API, see data.js).
   Changes (POST, PUT, DELETE) are accepted, but nothing is saved. Loaded before the app. */
(function () {
  var here = document.currentScript && document.currentScript.src ? new URL('.', document.currentScript.src) : new URL('.', location.href);
  var dir = here.pathname; // "/demo/"
  window.__DEMO_ROUTER = dir.replace(/\/$/, '') || undefined;
  // relative addresses (./brand/…, ./help/…, ./static/…) also work on deeper pages such as /demo/console/1
  var base = document.createElement('base'); base.href = dir; document.head.appendChild(base);

  // where to start: ?p=<path> (set by the 404 page after a reload on a deep link), #admin-<tab>, #user-<tab>, or the page itself
  var rest = location.pathname.indexOf(dir) === 0 ? location.pathname.slice(dir.length) : '';
  var params = new URLSearchParams(location.search);
  var hash = (location.hash || '').replace(/^#/, '');
  var target = null;
  if (params.get('p')) target = String(params.get('p')).replace(/^\/+/, '');
  else if (/^(admin|user)(-[a-z0-9-]+)?$/.test(hash)) { var m = hash.match(/^(admin|user)-?(.*)$/); target = (m[1] === 'admin' ? 'admin' : 'dashboard') + (m[2] ? '?tab=' + m[2] : ''); }
  else if (!rest || /\.html?$/.test(rest)) target = 'dashboard';
  if (target !== null && !/^[a-z0-9/?&=._%-]*$/i.test(target)) target = 'dashboard';
  if (target !== null) history.replaceState(null, '', dir + target);
  var embedded = params.get('embed') === '1' || window.parent !== window;

  var go = function (u) {
    u = String(u || '');
    if (u.indexOf('/api/') === 0) return;
    if (/^[a-z][a-z0-9+.-]*:/i.test(u)) { if (/^https?:/i.test(u) && !/example\.|\.lan\b|\/\/1(0|92)\./.test(u)) realOpen(u, '_blank', 'noopener'); else note('The demo has no real servers behind it, so this link stays closed.'); return; }
    history.pushState(null, '', dir + u.replace(/^\.?\//, ''));
    window.dispatchEvent(new PopStateEvent('popstate'));
    window.scrollTo(0, 0);
  };
  window.__demoGo = go;
  var realOpen = window.open.bind(window);
  window.open = function (u) {
    if (u && u !== 'about:blank') go(u);
    var fake = { closed: false, opener: null, close: function () {}, focus: function () {}, document: { title: '' } };
    fake.location = {}; Object.defineProperty(fake.location, 'href', { set: go, get: function () { return ''; } });
    fake.location.assign = go; fake.location.replace = go;
    return fake;
  };

  /* ---------- sample data ---------- */
  var API = window.__DEMO_API || {};
  var keys = Object.keys(API);
  // answers changed during this visit (theme, language): kept for the browser tab, gone when it closes
  var memory = {};
  try { memory = JSON.parse(sessionStorage.getItem('upc-demo-memory') || '{}') || {}; } catch (e) { memory = {}; }
  var keep = function () { try { sessionStorage.setItem('upc-demo-memory', JSON.stringify(memory)); } catch (e) { /* no storage: lasts until a reload */ } };
  var clean = function (u) {
    var a = document.createElement('a'); a.href = u;
    var path = a.pathname.replace(/^.*?(\/api\/)/, '/api/');
    var q = (a.search || '').replace(/^\?/, '').split('&').filter(function (x) { return x && !/^(_|t|ts|_t)=/.test(x); }).join('&');
    return { path: path, key: path + (q ? '?' + q : '') };
  };
  var json = function (o) { return { s: 200, b: JSON.stringify(o) }; };
  var patchUser = function (change) {
    try { var v = JSON.parse((memory['/api/auth/verify'] || API['/api/auth/verify']).b); change(v.user); memory['/api/auth/verify'] = json(v); keep(); localStorage.setItem('user', JSON.stringify(v.user)); } catch (e) { /* keeps the recorded answer */ }
  };
  var lookup = function (method, u, body) {
    var c = clean(u);
    if (/\/resources\/\d+\/files(\/(content|search))?$/.test(c.path) && method === 'GET') return files(c, u);
    if (method === 'POST' && /\/resources\/\d+\/console$/.test(c.path)) { consoleHost = hostOf(c.path + '/'); setTimeout(function () { note('Demo shell: type help to see what works.'); }, 900); return json({ mode: 'proxmox', wsPath: '/api/console/ws?token=demo', user: 'portal@pve', ticket: 'demo' }); }
    if (method !== 'GET') {
      var data = {}; try { data = JSON.parse(body || '{}') || {}; } catch (e) { data = {}; }
      if (/\/auth\/logout$/.test(c.path)) { setTimeout(function () { location.href = dir + '../'; }, 50); return json({ ok: true }); }
      // looks and language are personal and harmless: they work for this visit
      if (/\/user\/theme$/.test(c.path)) { var own = { id: data.theme || 'neon', custom: data.custom || null }; patchUser(function (x) { x.ownTheme = own; x.portalTheme = own; x.ownThemeChosen = true; }); memory['/api/auth/theme'] = json({ theme: own }); keep(); return json({ ok: true, theme: own, ownTheme: own, portalTheme: own }); }
      if (/\/user\/language$/.test(c.path)) { patchUser(function (x) { x.preferredLanguage = data.language || 'en'; }); return json({ ok: true, language: data.language }); }
      // reads that travel as POST (list of templates, update check) have a recorded answer
      if (API[method + ' ' + c.path]) return API[method + ' ' + c.path];
      (window.__demoWrites = window.__demoWrites || []).push(method + ' ' + c.key);
      note('Demo with sample data: nothing is saved.');
      return json({ ok: true, success: true, demo: true });
    }
    if (memory[c.key]) return memory[c.key];
    if (API[c.key]) return API[c.key];
    var best = null;
    keys.forEach(function (k) { if (k.charAt(0) === '/' && k.split('?')[0] === c.path && (!best || API[k].b.length > API[best].b.length)) best = k; });
    if (best) return API[best];
    // the same kind of address with another number (/resources/9/… answers like /resources/1/…)
    var shape = c.path.replace(/\/\d+(?=\/|$)/g, '/#');
    keys.forEach(function (k) { if (!best && k.split('?')[0].replace(/\/\d+(?=\/|$)/g, '/#') === shape) best = k; });
    if (best) return API[best];
    (window.__demoMiss = window.__demoMiss || []).push(c.key);
    return { s: 200, b: '{}' };
  };

  /* ---------- console and file manager: an invented server, so both pages have something to show ---------- */
  var names = {}; try { (JSON.parse(API['/api/user/resources'].b).resources || []).forEach(function (r) { names[r.id] = r.name; }); } catch (e) { /* default name below */ }
  var hostOf = function (path) { var m = /resources\/(\d+)\//.exec(path); return (m && names[m[1]]) || 'web-01'; };
  var day = function (n, h, mi) { var d = new Date(Date.now() - n * 864e5); if (n) d.setHours(h || 10, mi || 24, 12, 0); return d.toISOString(); };
  var D = function (name, n, owner) { return { name: name, type: 'dir', size: null, modified: day(n, 9, 12), mode: '755', owner: owner || 'www-data', group: owner || 'www-data' }; };
  var F = function (name, size, n, mode) { return { name: name, type: 'file', size: size, modified: day(n, 14, 3), mode: mode || '644', owner: 'www-data', group: 'www-data' }; };
  var COMPOSE = 'services:\n  shop:\n    image: registry.example.net/shop:2.4.0\n    restart: unless-stopped\n    ports:\n      - "8080:8080"\n    environment:\n      NODE_ENV: production\n      DB_HOST: 10.10.0.102\n      CACHE_URL: redis://cache:6379\n    volumes:\n      - ./uploads:/app/uploads\n      - ./config:/app/config:ro\n    depends_on:\n      - cache\n\n  cache:\n    image: redis:7-alpine\n    restart: unless-stopped\n    volumes:\n      - cache:/data\n\nvolumes:\n  cache:\n';
  var TEXT = { 'docker-compose.yml': COMPOSE, 'README.md': '# Shop\n\nSample files of the UPC live demo. Nothing here is real.\n\n- `deploy.sh` pulls the new image and restarts the stack\n- `docker-compose.yml` describes the shop and its cache\n', 'deploy.sh': '#!/bin/sh\nset -e\ndocker compose pull\ndocker compose up -d\ncurl -fsS http://127.0.0.1:8080/health\n', 'robots.txt': 'User-agent: *\nDisallow: /cart\n' };
  var SHOP = [D('assets', 1), D('config', 6), D('public', 1), D('src', 1), D('uploads', 0), F('CHANGELOG.md', 18734, 1), F('deploy.sh', TEXT['deploy.sh'].length, 6, '755'), F('docker-compose.yml', COMPOSE.length, 1), F('Dockerfile', 734, 9), F('index.html', 5316, 1), F('nginx.conf', 2148, 6), F('package.json', 1673, 1), F('README.md', TEXT['README.md'].length, 9), F('robots.txt', TEXT['robots.txt'].length, 40), F('server.js', 9427, 1)];
  var TREE = { '': [D('etc', 6, 'root'), D('home', 40, 'root'), D('var', 40, 'root')], 'var': [D('log', 0, 'root'), D('www', 9, 'root')], 'var/www': [D('shop', 1)], 'var/www/shop': SHOP, 'etc': [D('nginx', 6, 'root')], 'home': [D('alex', 3, 'root')] };
  var files = function (c, u) {
    var q = new URL(u, location.href).searchParams; var path = String(q.get('path') || '').replace(/^\/+|\/+$/g, '');
    if (/\/files\/content$/.test(c.path)) { var name = path.split('/').pop(); var text = TEXT[name] || ('# ' + name + '\n# Sample file of the UPC live demo.\n'); return json({ path: path, content: text, size: text.length, version: 'demo', binary: false }); }
    if (/\/files\/search$/.test(c.path)) return json({ results: [], truncated: false });
    var host = hostOf(c.path);
    return json({ app: { id: 'demo', name: host, hostname: host, server: true }, kind: 'lxc', windows: false, root: '/', path: path, entries: TREE[path] || [], truncated: false, cached: false,
      limits: { editBytes: 2097152, uploadBytes: 21474836480, downloadBytes: 21474836480, chunkBytes: 8388608 }, transport: 'tiks',
      capabilities: { batch: true, resumableUpload: true, streamDownload: true, archive: true, versions: true, tail: true, search: true, preview: true, archiveFormat: 'tar.gz', copy: true, restart: false } });
  };
  var consoleHost = 'web-01';
  var ESC = '\x1b['; var col = function (code, t) { return ESC + code + 'm' + t + ESC + '0m'; };
  var shellAnswer = function (cmd, st) {
    var a = cmd.trim().split(/\s+/); var ok = col('1;32', 'active (running)');
    switch (a[0]) {
      case '': return [];
      case 'help': return ['This is the console of the UPC live demo. No real server is behind it.', 'Try: hostname, uptime, df -h, ls, cat docker-compose.yml, docker ps, systemctl status nginx, clear'];
      case 'hostname': return [consoleHost];
      case 'whoami': return ['root'];
      case 'pwd': return [st.cwd === '~' ? '/root' : st.cwd];
      case 'uptime': return [' ' + new Date().toTimeString().slice(0, 8) + ' up 2 days, 17:10,  1 user,  load average: 0.08, 0.05, 0.01'];
      case 'df': return ['Filesystem                        Size  Used Avail Use% Mounted on', '/dev/rbd/ceph-vm/vm-101-disk-0     20G  6.2G   13G  33% /'];
      case 'free': return ['               total        used        free      shared  buff/cache   available', 'Mem:           2.0Gi       912Mi       420Mi        12Mi       716Mi       1.1Gi', 'Swap:          512Mi          0B       512Mi'];
      case 'cd': st.cwd = !a[1] || a[1] === '~' ? '~' : (a[1].charAt(0) === '/' ? a[1] : (st.cwd === '~' ? '/root' : st.cwd) + '/' + a[1]).replace(/\/+$/, ''); return [];
      case 'ls': case 'll': return [SHOP.map(function (e) { return e.type === 'dir' ? col('1;34', e.name) : e.name; }).join('  ')];
      case 'cat': return TEXT[(a[1] || '').split('/').pop()] ? TEXT[a[1].split('/').pop()].replace(/\n$/, '').split('\n') : ['cat: ' + (a[1] || '') + ': No such file or directory'];
      case 'docker': return ['NAME           IMAGE                             STATUS                   PORTS', 'shop-cache-1   redis:7-alpine                    ' + col('32', 'Up 2 days') + '                6379/tcp', 'shop-shop-1    registry.example.net/shop:2.4.0   ' + col('32', 'Up 2 days (healthy)') + '      0.0.0.0:8080->8080/tcp'];
      case 'systemctl': return [col('1;32', '●') + ' nginx.service - A high performance web server and a reverse proxy server', '     Loaded: loaded (/lib/systemd/system/nginx.service; enabled; preset: enabled)', '     Active: ' + ok + ' since 2 days ago', '   Main PID: 212 (nginx)'];
      case 'clear': return null;
      case 'exit': case 'logout': return ['Stay a little. This shell is only a demo, see "help".'];
      case 'reboot': case 'shutdown': case 'poweroff': return ['Not in the demo. In UPC a restart is always your decision.'];
      default: return ['demo shell: ' + a[0] + ': only a few commands work here, see "help"'];
    }
  };
  var DemoSocket = function () {
    var s = this; s.readyState = 0; s.binaryType = 'blob'; var st = { cwd: '~', line: '', started: false };
    var out = function (t) { if (s.readyState === 1 && typeof s.onmessage === 'function') s.onmessage({ data: t }); };
    var prompt = function () { return col('1;32', 'root@' + consoleHost) + ':' + col('1;34', st.cwd) + '# '; };
    var run = function (cmd) { var r = shellAnswer(cmd, st); if (r === null) { out(ESC + '2J' + ESC + 'H' + prompt()); return; } out('\r\n' + r.map(function (l) { return l + '\r\n'; }).join('') + prompt()); };
    s.send = function (m) {
      if (!st.started) { st.started = true; setTimeout(function () { out('Linux ' + consoleHost + ' 6.8.12-4-pve x86_64\r\n\r\n' + col('36', 'UPC live demo.') + ' An invented server: type ' + col('1', 'help') + ' to see what works.\r\n\r\n' + prompt()); }, 350); return; }
      var x = /^0:\d+:([\s\S]*)$/.exec(String(m)); if (!x) return;
      x[1].split('').forEach(function (ch) {
        if (ch === '\r' || ch === '\n') { var cmd = st.line; st.line = ''; run(cmd); }
        else if (ch === '\x7f' || ch === '\b') { if (st.line) { st.line = st.line.slice(0, -1); out('\b \b'); } }
        else if (ch === '\x03') { st.line = ''; out('^C\r\n' + prompt()); }
        else if (ch >= ' ' && st.line.length < 200) { st.line += ch; out(ch); }
      });
    };
    s.close = function () { if (s.readyState === 3) return; s.readyState = 3; if (typeof s.onclose === 'function') s.onclose({ code: 1000 }); };
    s.addEventListener = function (t, f) { s['on' + t] = f; }; s.removeEventListener = function () {};
    setTimeout(function () { s.readyState = 1; if (typeof s.onopen === 'function') s.onopen({}); }, 120);
  };
  var isApi = function (u) { try { var x = new URL(String(u), location.href); return x.host === location.host && /(^|\/)api\//.test(x.pathname); } catch (e) { return false; } };

  var realFetch = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = function (input, init) {
    var u = typeof input === 'string' ? input : (input && input.url) || '';
    var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    if (isApi(u)) {
      var r = lookup(method, u, init && typeof init.body === 'string' ? init.body : '');
      return new Promise(function (res) { setTimeout(function () { res(new Response(r.b, { status: r.s, headers: { 'content-type': 'application/json' } })); }, 40); });
    }
    return realFetch ? realFetch(input, init) : Promise.reject(new Error('offline'));
  };
  // XMLHttpRequest (axios)
  var X = window.XMLHttpRequest;
  var open = X.prototype.open, send = X.prototype.send, setHeader = X.prototype.setRequestHeader;
  X.prototype.open = function (method, url) {
    this.__demo = isApi(url) ? { method: String(method || 'GET').toUpperCase(), url: url } : null;
    if (!this.__demo) return open.apply(this, arguments);
  };
  X.prototype.setRequestHeader = function () { if (!this.__demo) return setHeader.apply(this, arguments); };
  X.prototype.send = function (body) {
    var x = this; if (!x.__demo) return send.apply(this, arguments);
    var r = lookup(x.__demo.method, x.__demo.url, typeof body === 'string' ? body : '');
    var def = function (k, v) { Object.defineProperty(x, k, { configurable: true, get: function () { return v; } }); };
    setTimeout(function () {
      var parsed = r.b; if (x.responseType === 'json') { try { parsed = JSON.parse(r.b); } catch (e) { parsed = null; } }
      def('readyState', 4); def('status', r.s); def('statusText', r.s === 200 ? 'OK' : 'Error');
      if (!x.responseType || x.responseType === 'text') def('responseText', r.b);
      def('response', parsed); def('responseURL', x.__demo.url);
      x.getAllResponseHeaders = function () { return 'content-type: application/json\r\n'; };
      x.getResponseHeader = function (h) { return /content-type/i.test(h) ? 'application/json' : null; };
      ['onreadystatechange', 'onload', 'onloadend'].forEach(function (k) { if (typeof x[k] === 'function') try { x[k]({ type: k.slice(2) }); } catch (e) { console.error(e); } });
      ['readystatechange', 'load', 'loadend'].forEach(function (t) { try { x.dispatchEvent(new Event(t)); } catch (e) { /* older browsers */ } });
    }, 40);
  };
  X.prototype.abort = function () {};
  // the only live connection of the demo is the invented shell; everything else (VNC, RDP, live logs) stays closed
  var Dead = function () { var s = this; s.readyState = 3; s.send = function () {}; s.close = function () {}; s.addEventListener = function () {}; s.removeEventListener = function () {}; setTimeout(function () { if (s.onerror) s.onerror(new Event('error')); if (s.onclose) s.onclose({ code: 1006 }); }, 50); };
  window.WebSocket = function (url) { return /\/api\/console\/ws/.test(String(url)) ? new DemoSocket() : new Dead(); };
  window.WebSocket.CONNECTING = 0; window.WebSocket.OPEN = 1; window.WebSocket.CLOSING = 2; window.WebSocket.CLOSED = 3;
  window.EventSource = function () { return { close: function () {}, addEventListener: function () {}, removeEventListener: function () {} }; };

  // the signed-in sample administrator
  try { var me = JSON.parse(API['/api/auth/verify'].b).user; if (me && me.email) localStorage.setItem('user', JSON.stringify(me)); } catch (e) { /* the app then shows the sign-in page */ }

  /* ---------- the small demo bar ---------- */
  var bar, noteTimer;
  function note(text) {
    if (!bar) return;
    var t = bar.querySelector('[data-t]'); t.textContent = text; bar.setAttribute('data-flash', '1');
    clearTimeout(noteTimer); noteTimer = setTimeout(function () { t.textContent = 'Live demo with sample data'; bar.removeAttribute('data-flash'); }, 3200);
  }
  function mount() {
    var css = document.createElement('style');
    css.textContent = '.upc-demo-bar{position:fixed;left:50%;bottom:calc(12px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);z-index:2147483000;display:flex;align-items:center;gap:14px;max-width:calc(100vw - 24px);box-sizing:border-box;padding:8px 8px 8px 14px;background:var(--surface,#0c0f0f);border:1px solid var(--accent,var(--neon,#c5ff3a));border-radius:var(--radius,0);color:var(--text,#d7ddd9);font:500 13px/1.3 var(--font-sans,"IBM Plex Sans",system-ui,sans-serif)}'
      + '.upc-demo-bar[data-flash] [data-t]{color:var(--accent,var(--neon,#c5ff3a))}.upc-demo-bar [data-t]{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
      + '.upc-demo-bar a{flex:none;padding:6px 12px;background:var(--accent,var(--neon,#c5ff3a));color:var(--accent-ink,var(--bg,#070909));font-weight:600;text-decoration:none;border-radius:var(--radius,0);white-space:nowrap}'
      + '.upc-demo-bar button{flex:none;all:unset;cursor:pointer;width:28px;height:28px;display:grid;place-items:center;color:var(--muted,var(--soft,#8a938e));font-size:18px;line-height:1}.upc-demo-bar button:hover{color:var(--text,#fff)}'
      + '@media (max-width:520px){.upc-demo-bar{gap:8px;font-size:12px}}';
    document.head.appendChild(css);
    bar = document.createElement('div'); bar.className = 'upc-demo-bar'; bar.setAttribute('role', 'status');
    var t = document.createElement('span'); t.setAttribute('data-t', ''); t.textContent = 'Live demo with sample data';
    var a = document.createElement('a'); a.href = dir + '../#install'; a.textContent = 'Install UPC'; a.target = embedded ? '_top' : '_self';
    var x = document.createElement('button'); x.type = 'button'; x.setAttribute('aria-label', 'Hide this note'); x.textContent = '×';
    x.addEventListener('click', function () { bar.remove(); bar = null; });
    bar.append(t, a, x); document.body.appendChild(bar);
  }
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
})();
