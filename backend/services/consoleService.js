const crypto = require('crypto');
const WebSocket = require('ws');
const { Client: SshClient } = require('ssh2');

/**
 * Console flow:
 * 1. Client POSTs /api/user/resources/:id/console (JWT-protected).
 *    The backend verifies access and creates either a Proxmox termproxy
 *    session or an SSH session for a manually configured guest IP.
 * 2. Client opens ws(s)://<portal>/api/console/ws?token=<sessionToken>.
 *    The one-time token keeps Proxmox and SSH credentials server-side.
 */

const SESSION_TTL_MS = 30 * 1000;
const sessions = new Map();

function createConsoleSession(data) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { ...data, createdAt: Date.now() });
  setTimeout(() => sessions.delete(token), SESSION_TTL_MS + 1000).unref?.();
  return token;
}

function consumeConsoleSession(token) {
  const session = sessions.get(token);
  if (!session) return null;
  sessions.delete(token);
  if (Date.now() - session.createdAt > SESSION_TTL_MS) return null;
  return session;
}

/* ------------------------------------------------------------------------
 * 1.4.197: who may use a one-time console token.
 *
 * The token is created by an authenticated request (`sessionOwner(req)` is
 * stored with it). When the WebSocket is opened the portal checks
 *  - the Origin header: a browser page of another site cannot open the socket
 *    (WS_ORIGIN_CHECK=off turns this off, e.g. behind a proxy that rewrites the
 *    host name and no FRONTEND_ORIGIN is set),
 *  - the session cookie: it must belong to the same sign-in that requested the
 *    token and still be valid, so a leaked token alone (proxy log, browser
 *    history) is useless. Tokens requested with a Bearer token (API clients
 *    without cookies) are bound to the one-time token only, as before.
 */
const ORIGIN_CHECK = !['0', 'off', 'false', 'no'].includes(String(process.env.WS_ORIGIN_CHECK || '').trim().toLowerCase());
// Console input is small; RDP sends clipboard/file data in chunks. 16 MB is far above both.
const MAX_WS_PAYLOAD = 16 * 1024 * 1024;
// Data the browser sends before the upstream connection is ready.
const MAX_PENDING_MESSAGES = 2000;
const MAX_PENDING_BYTES = 4 * 1024 * 1024;

function sessionOwner(req) {
  const auth = require('../middleware/auth');
  return {
    userId: Number(req.user?.id) || null,
    email: String(req.user?.email || ''),
    sidHash: req.user?.sid ? auth.hashSid(req.user.sid) : '',
    via: req.authVia || 'cookie'
  };
}

function originAllowed(request) {
  if (!ORIGIN_CHECK) return true;
  const origin = String(request.headers.origin || '').trim();
  // No Origin header: not a browser page (browsers always send it for WebSockets).
  if (!origin) return true;
  return require('../utils/publicUrl').isOwnOrigin(origin, request);
}

async function ownerMatches(request, owner) {
  if (!owner || owner.via !== 'cookie' || !owner.sidHash) return true;
  const auth = require('../middleware/auth');
  // 1.5.17: the console may be opened from the admin mode tab (own cookie).
  for (const name of [auth.SESSION_COOKIE, auth.ADMIN_COOKIE]) {
    const live = await auth.verifySessionToken(auth.readCookie(request, name));
    if (live && live.sidHash === owner.sidHash && live.userId === owner.userId) return true;
  }
  return false;
}

function reject(socket, status, text) {
  try { socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\n\r\n`); } catch (_) { /* noop */ }
  socket.destroy();
}

/** Bounded queue for data that arrives before the upstream side is connected. */
function pendingQueue(onOverflow) {
  const items = [];
  let bytes = 0;
  return {
    push(item, size) {
      bytes += Number(size) || 0;
      if (items.length >= MAX_PENDING_MESSAGES || bytes > MAX_PENDING_BYTES) { onOverflow(); return false; }
      items.push(item);
      return true;
    },
    shift() { return items.shift(); },
    get length() { return items.length; }
  };
}

/** 1.4.197: audit entry when a console session ends (the start is logged when the token is issued). */
function auditSessionEnd(session, kind) {
  const owner = session.owner;
  if (!owner?.userId || !session.auditTarget || session.endLogged) return;
  session.endLogged = true;
  const seconds = Math.max(0, Math.round((Date.now() - (session.connectedAt || Date.now())) / 1000));
  require('../config/database').run(
    'INSERT INTO audit_log (user_id, user_email, action, target, details, ip) VALUES (?, ?, ?, ?, ?, ?)',
    [owner.userId, owner.email, 'console.close', session.auditTarget, `${session.auditLabel || ''} · ${kind} · ${seconds} s`.replace(/^ · /, ''), session.clientAddress || '']
  ).catch(() => {});
}

function attachConsoleProxy(server) {
  const wss = new WebSocket.Server({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: MAX_WS_PAYLOAD,
    // 1.4.34: the Guacamole client asks for the "guacamole" sub-protocol.
    handleProtocols: (protocols) => (protocols.has('guacamole') ? 'guacamole' : (protocols.values().next().value || false))
  });

  server.on('upgrade', (request, socket, head) => {
    let pathname = '';
    let token = '';
    let query = new URLSearchParams();
    try {
      const url = new URL(request.url, 'http://localhost');
      pathname = url.pathname;
      query = url.searchParams;
      token = url.searchParams.get('token') || '';
    } catch (_) {
      socket.destroy();
      return;
    }

    const isRdp = pathname === '/api/rdp/ws';
    if (!isRdp && pathname !== '/api/console/ws') {
      socket.destroy();
      return;
    }

    if (!originAllowed(request)) {
      console.warn(`[console] WebSocket refused: origin ${String(request.headers.origin).slice(0, 120)} is not this portal (host ${String(request.headers.host || '').slice(0, 120)}). Set FRONTEND_ORIGIN to the portal address, or WS_ORIGIN_CHECK=off.`);
      reject(socket, 403, 'Forbidden');
      return;
    }

    // 1.4.34: remote desktop (RDP via guacd) shares the upgrade handler.
    const session = isRdp ? require('./rdpService').consumeRdpSession(token) : consumeConsoleSession(token);
    if (!session) {
      reject(socket, 401, 'Unauthorized');
      return;
    }

    socket.on('error', () => { /* handled by the close below */ });
    ownerMatches(request, session.owner).then((allowed) => {
      if (socket.destroyed) return;
      if (!allowed) {
        console.warn('[console] WebSocket refused: the console token was not opened by the session that requested it.');
        reject(socket, 401, 'Unauthorized');
        return;
      }
      session.connectedAt = Date.now();
      session.clientAddress = require('../utils/clientIp').clientIp({ headers: request.headers, socket: request.socket, ip: String(request.headers['x-real-ip'] || '') || undefined });
      wss.handleUpgrade(request, socket, head, (clientWs) => {
        const kind = isRdp ? 'RDP' : (session.mode === 'ssh' ? 'SSH' : (session.raw ? 'VNC' : 'Terminal'));
        clientWs.on('close', () => auditSessionEnd(session, kind));
        if (isRdp) require('./rdpService').bridgeRdp(clientWs, session, query);
        else if (session.mode === 'ssh') bridgeToSsh(clientWs, session);
        else bridgeToProxmox(clientWs, session);
      });
    }).catch(() => reject(socket, 500, 'Internal Server Error'));
  });

  console.log('✓ Console WebSocket proxy attached at /api/console/ws');
}

function bridgeToProxmox(clientWs, session) {
  const { clusterUrl, apiToken, node, type, vmid, port, ticket } = session;
  const kind = type === 'lxc' ? 'lxc' : 'qemu';
  const base = clusterUrl.replace(/^http/i, 'ws');
  const endpoint = `/api2/json/nodes/${node}/${kind}/${vmid}/vncwebsocket`;
  const target = `${base}${endpoint}?port=${encodeURIComponent(port)}&vncticket=${encodeURIComponent(ticket)}`;

  // 1.4.1: no per-message compression – deflating every small VNC/mouse frame
  // adds latency (RFB is already compressed by the VNC encodings).
  const upstream = new WebSocket(target, ['binary'], {
    perMessageDeflate: false,
    rejectUnauthorized: require('./proxmoxService').PROXMOX_TLS_VERIFY === true,
    maxPayload: 64 * 1024 * 1024,
    headers: { Authorization: `PVEAPIToken=${apiToken}` }
  });

  const closeBoth = () => {
    try { clientWs.close(); } catch (_) { /* noop */ }
    try { upstream.close(); } catch (_) { /* noop */ }
  };

  const pendingClientMessages = pendingQueue(closeBoth);
  const sendClientControl = (name) => {
    if (clientWs.readyState === WebSocket.OPEN) clientWs.send(`\x1ePORTAL:${name}`);
  };
  const frameConsoleInput = (value) => {
    const payload = String(value || '');
    return `0:${Buffer.byteLength(payload, 'utf8')}:${payload}`;
  };

  clientWs.on('message', (data) => {
    // 1.3.166: VNC (binary RFB) is passed through untouched.
    if (session.raw) {
      if (upstream.readyState === WebSocket.OPEN) upstream.send(data);
      else pendingClientMessages.push({ data, acknowledgePasswordPaste: false }, data?.length);
      return;
    }
    const text = Buffer.isBuffer(data) ? data.toString('utf8') : String(data || '');

    // Paste a stored LXC/root password server-side. The browser sends only the
    // control command; the plaintext password stays inside the one-time console
    // session and is framed like regular Proxmox terminal input.
    if (text === '3:paste-user-password') {
      const password = String(session.pastePassword || '');
      if (!password) return;
      const framed = frameConsoleInput(`${password}\r`);
      if (upstream.readyState === WebSocket.OPEN) {
        upstream.send(framed, () => sendClientControl('password-pasted'));
      } else {
        pendingClientMessages.push({ data: framed, acknowledgePasswordPaste: true }, framed.length);
      }
      return;
    }

    // 1.5.153: Game Console – type the command of the app recipe once, right after the
    // login. The browser only sends the control frame, never the command itself.
    if (text === '3:game-console') {
      const command = String(session.gameConsoleCommand || '');
      if (!command || session.gameConsoleSent) return;
      session.gameConsoleSent = true;
      const framed = frameConsoleInput(`${command}\r`);
      if (upstream.readyState === WebSocket.OPEN) upstream.send(framed);
      else pendingClientMessages.push({ data: framed, acknowledgePasswordPaste: false }, framed.length);
      return;
    }

    if (upstream.readyState === WebSocket.OPEN) {
      upstream.send(data);
      return;
    }
    pendingClientMessages.push({ data, acknowledgePasswordPaste: false }, data?.length);
  });

  upstream.on('open', () => {
    while (pendingClientMessages.length > 0 && upstream.readyState === WebSocket.OPEN) {
      const pending = pendingClientMessages.shift();
      const payload = pending && Object.prototype.hasOwnProperty.call(pending, 'data') ? pending.data : pending;
      upstream.send(payload, () => {
        if (pending?.acknowledgePasswordPaste) sendClientControl('password-pasted');
      });
    }
  });

  // 1.5.156: the tail of the terminal output, to see when the shell prompt is back
  let outputTail = '';
  upstream.on('message', (data) => {
    if (session.gameConsoleSent && !session.raw) {
      const chunk = Buffer.isBuffer(data) ? data.toString('utf8') : String(data || '');
      outputTail = (outputTail + chunk).slice(-400);
    }
    if (clientWs.readyState === WebSocket.OPEN) clientWs.send(data);
  });

  // 1.5.156: the LXC console keeps running after the browser closes it. When a Game Console
  // ends, leave the game program and clear the screen, so the next (normal) console opens at a
  // clean shell prompt instead of inside the game console.
  //  0. already at the shell prompt: nothing to leave
  //  1. Ctrl+P Ctrl+Q: Docker's detach keys (docker compose attach, docker exec)
  //  2. no prompt yet: Ctrl+C (rcon-cli and similar tools end with it). Never for "attach",
  //     there Ctrl+C would stop the game server.
  //  3. prompt back: clear the input line and run "clear"
  const promptBack = () => /[#$]\s*$/.test(outputTail.replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-?]*[ -\/]*[@-~]/g, '').replace(/\r/g, ''));
  const waitForPrompt = (ms) => new Promise((resolve) => {
    const started = Date.now();
    const check = () => {
      if (promptBack()) return resolve(true);
      if (Date.now() - started >= ms || upstream.readyState !== WebSocket.OPEN) return resolve(false);
      setTimeout(check, 100);
    };
    setTimeout(check, 150);
  });
  const typeKeys = (keys) => { if (upstream.readyState === WebSocket.OPEN) upstream.send(frameConsoleInput(keys)); };
  let leaving = false;
  const leaveGameConsole = async () => {
    if (leaving) return;
    leaving = true;
    try {
      // already back at the shell (the game console was left by hand): only clear
      let atPrompt = promptBack();
      if (!atPrompt) {
        outputTail = '';
        typeKeys('\x10\x11');
        atPrompt = await waitForPrompt(1500);
      }
      if (!atPrompt && !/\battach\b/.test(String(session.gameConsoleCommand || ''))) {
        outputTail = '';
        typeKeys('\x03');
        atPrompt = await waitForPrompt(2000);
      }
      if (atPrompt) {
        typeKeys('\x15clear\r');
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    } catch (_) { /* best effort */ }
    try { upstream.close(); } catch (_) { /* noop */ }
  };
  const onClientGone = () => {
    if (session.gameConsoleSent && !session.raw && upstream.readyState === WebSocket.OPEN) {
      leaveGameConsole();
      return;
    }
    closeBoth();
  };

  upstream.on('close', closeBoth);
  upstream.on('error', () => {
    if (clientWs.readyState === WebSocket.OPEN && !session.raw) {
      clientWs.send(localized(session, '\r\n[Portal] Verbindung zu Proxmox fehlgeschlagen.\r\n', '\r\n[Portal] Connection to Proxmox failed.\r\n'));
    }
    closeBoth();
  });

  clientWs.on('close', onClientGone);
  clientWs.on('error', onClientGone);
}

function bridgeToSsh(clientWs, session) {
  const ssh = new SshClient();
  let stream = null;
  let closed = false;
  let closeAll = () => {};
  const pendingInput = pendingQueue(() => closeAll());
  let pendingWindow = { cols: 120, rows: 34 };

  const sendClient = (data) => {
    if (clientWs.readyState === WebSocket.OPEN) clientWs.send(data);
  };
  const sendControl = (name) => sendClient(`\x1ePORTAL:${name}`);

  closeAll = () => {
    if (closed) return;
    closed = true;
    try { stream?.end(); } catch (_) { /* noop */ }
    try { ssh.end(); } catch (_) { /* noop */ }
    try { clientWs.close(); } catch (_) { /* noop */ }
  };
  const closeSoon = () => setTimeout(closeAll, 120);

  const handleClientFrame = (frame) => {
    const text = Buffer.isBuffer(frame) ? frame.toString('utf8') : String(frame || '');
    if (text === '2') return;

    const resize = text.match(/^1:(\d+):(\d+):$/);
    if (resize) {
      pendingWindow = { cols: Math.min(Math.max(Number(resize[1]) || 120, 2), 1000), rows: Math.min(Math.max(Number(resize[2]) || 34, 2), 500) };
      try { stream?.setWindow(pendingWindow.rows, pendingWindow.cols, 0, 0); } catch (_) { /* noop */ }
      return;
    }

    // Paste the stored SSH password entirely server-side. The browser only sends
    // this control frame and never receives the plaintext credential itself.
    if (text === '3:paste-user-password') {
      const password = String(session.password || '');
      if (!password) return;
      if (stream) {
        stream.write(`${password}\r`, 'utf8', () => sendControl('password-pasted'));
      } else {
        pendingInput.push({ payload: `${password}\r`, acknowledgePasswordPaste: true }, password.length);
      }
      return;
    }

    if (text.startsWith('0:')) {
      const payloadStart = text.indexOf(':', 2);
      if (payloadStart === -1) return;
      const payload = text.slice(payloadStart + 1);
      if (stream) stream.write(payload);
      else pendingInput.push({ payload, acknowledgePasswordPaste: false }, payload.length);
    }
  };

  clientWs.on('message', handleClientFrame);
  clientWs.on('close', closeAll);
  clientWs.on('error', closeAll);

  ssh.on('ready', () => {
    ssh.shell({
      term: 'xterm-256color',
      cols: pendingWindow.cols,
      rows: pendingWindow.rows
    }, (err, shell) => {
      if (err) {
        sendClient(localized(session, '\r\n[Portal] SSH-Shell konnte nicht geöffnet werden.\r\n', '\r\n[Portal] The SSH shell could not be opened.\r\n'));
        closeSoon();
        return;
      }

      stream = shell;
      sendControl('ssh-ready');
      while (pendingInput.length > 0) {
        const pending = pendingInput.shift();
        const payload = typeof pending === 'string' ? pending : pending.payload;
        stream.write(payload, 'utf8', () => {
          if (pending?.acknowledgePasswordPaste) sendControl('password-pasted');
        });
      }
      stream.on('data', sendClient);
      stream.stderr?.on('data', sendClient);
      stream.on('close', closeSoon);
      stream.on('error', (streamError) => {
        sendClient(`\r\n[Portal] ${streamError.message || 'SSH stream error'}\r\n`);
        closeSoon();
      });
    });
  });

  ssh.on('error', (err) => {
    const prefix = localized(session, '[Portal] SSH-Verbindung fehlgeschlagen', '[Portal] SSH connection failed');
    sendClient(`\r\n${prefix}: ${err.message || 'unknown error'}\r\n`);
    closeSoon();
  });

  ssh.on('close', closeSoon);
  ssh.connect({
    host: session.host,
    port: Number(session.sshPort || 22),
    username: session.username,
    password: session.password,
    readyTimeout: 15000,
    keepaliveInterval: 15000,
    keepaliveCountMax: 3
  });
}


function testSshConnection({ host, port = 22, username, password, timeout = 6000 }) {
  return new Promise((resolve) => {
    const ssh = new SshClient();
    let settled = false;

    const finish = (ready, reason = '') => {
      if (settled) return;
      settled = true;
      try { ssh.end(); } catch (_) { /* noop */ }
      resolve({ ready, reason });
    };

    ssh.once('ready', () => finish(true, 'ready'));
    ssh.once('error', (err) => finish(false, String(err?.level || err?.code || 'ssh-unavailable')));
    ssh.once('close', () => finish(false, 'closed'));

    try {
      ssh.connect({
        host,
        port: Number(port || 22),
        username,
        password,
        readyTimeout: Math.max(1500, Number(timeout) || 6000),
        keepaliveInterval: 0
      });
    } catch (err) {
      finish(false, String(err?.code || 'ssh-unavailable'));
    }
  });
}


function executeSshCommand({ host, port = 22, username, password, command, timeout = 30000 }) {
  return new Promise((resolve, reject) => {
    const ssh = new SshClient();
    let settled = false;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      try { ssh.end(); } catch (_) { /* noop */ }
      if (err) reject(err);
      else resolve(value);
    };
    const timer = setTimeout(() => finish(new Error('SSH command timed out')), Math.max(2000, Number(timeout) || 30000));
    timer.unref?.();

    ssh.once('ready', () => {
      ssh.exec(String(command || ''), (err, stream) => {
        if (err) {
          clearTimeout(timer);
          finish(err);
          return;
        }
        const stdout = [];
        const stderr = [];
        let total = 0;
        const append = (target, chunk) => {
          if (total >= 262144) return;
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
          const slice = buffer.subarray(0, Math.max(0, 262144 - total));
          target.push(slice);
          total += slice.length;
        };
        stream.on('data', (chunk) => append(stdout, chunk));
        stream.stderr?.on('data', (chunk) => append(stderr, chunk));
        stream.on('close', (code, signal) => {
          clearTimeout(timer);
          finish(null, {
            exitCode: Number.isInteger(code) ? code : null,
            signal: signal || null,
            stdout: Buffer.concat(stdout).toString('utf8'),
            stderr: Buffer.concat(stderr).toString('utf8'),
            truncated: total >= 262144
          });
        });
        stream.on('error', (streamError) => {
          clearTimeout(timer);
          finish(streamError);
        });
      });
    });
    ssh.once('error', (err) => {
      clearTimeout(timer);
      finish(err);
    });
    try {
      ssh.connect({
        host,
        port: Number(port || 22),
        username,
        password,
        readyTimeout: Math.min(Math.max(2000, Number(timeout) || 30000), 15000),
        keepaliveInterval: 10000,
        keepaliveCountMax: 2
      });
    } catch (err) {
      clearTimeout(timer);
      finish(err);
    }
  });
}

function localized(session, de, en) {
  return String(session?.language || '').toLowerCase() === 'de' ? de : en;
}

module.exports = { createConsoleSession, attachConsoleProxy, testSshConnection, executeSshCommand, sessionOwner, pendingQueue };
