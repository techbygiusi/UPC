/**
 * 1.4.34: Remote desktop (RDP) in the browser through Apache Guacamole's guacd.
 *
 * RDP is much smoother than VNC for Windows (efficient codecs, cursor drawn
 * locally). The browser runs guacamole-common-js and talks Guacamole protocol
 * over a WebSocket to the portal; the portal performs the guacd handshake with
 * the connection parameters (kept server-side, one-time token) and relays the
 * instructions. guacd runs as its own container ("guacd" in docker-compose)
 * and connects to the VM's portal IP on port 3389.
 */
const net = require('net');
const tls = require('tls');
const crypto = require('crypto');
const { StringDecoder } = require('string_decoder');

const GUACD_HOST = process.env.GUACD_HOST || 'guacd';
const GUACD_PORT = Number(process.env.GUACD_PORT || 4822);
const SESSION_TTL_MS = 60 * 1000;
const sessions = new Map();

function createRdpSession(data) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { ...data, createdAt: Date.now() });
  setTimeout(() => sessions.delete(token), SESSION_TTL_MS + 1000).unref?.();
  return token;
}

function consumeRdpSession(token) {
  const session = sessions.get(String(token || ''));
  if (!session) return null;
  sessions.delete(token);
  if (Date.now() - session.createdAt > SESSION_TTL_MS) return null;
  return session;
}

/* ------------------------------------------------- reconnect without the password */

/**
 * 1.4.198: after a short network drop the browser reconnects on its own. The
 * login the user typed must not be kept in the browser for that, so the portal
 * keeps it in memory for a few minutes under a random id that only works for
 * the same sign-in and the same machine. Nothing is written to disk.
 */
const RESUME_TTL_MS = 15 * 60 * 1000;
const RESUME_MAX = 500;
const resumes = new Map();

function sweepResumes() {
  const now = Date.now();
  for (const [id, entry] of resumes) if (now - entry.usedAt > RESUME_TTL_MS) resumes.delete(id);
  while (resumes.size > RESUME_MAX) resumes.delete(resumes.keys().next().value);
}

function rememberResume({ owner, resourceId, username, password, domain }) {
  sweepResumes();
  const id = crypto.randomBytes(24).toString('hex');
  resumes.set(id, { owner, resourceId: String(resourceId), username, password, domain, usedAt: Date.now() });
  return id;
}

function takeResume(id, owner, resourceId) {
  sweepResumes();
  const entry = resumes.get(String(id || ''));
  if (!entry) return null;
  const sameOwner = entry.owner?.userId === owner?.userId && entry.owner?.sidHash === owner?.sidHash;
  if (!sameOwner || entry.resourceId !== String(resourceId)) return null;
  entry.usedAt = Date.now();
  return entry;
}

function forgetResume(id) { resumes.delete(String(id || '')); }

/* ------------------------------------------------- picture quality */

/**
 * 1.4.198: three profiles. The browser picks one from the measured connection
 * ("auto") or the user chooses it; a change takes effect with the next connect.
 */
const QUALITY_PROFILES = {
  high: {
    'color-depth': '32', 'enable-wallpaper': 'true', 'enable-theming': 'true', 'enable-font-smoothing': 'true',
    'enable-desktop-composition': 'true', 'enable-full-window-drag': 'true', 'enable-menu-animations': 'true'
  },
  balanced: {
    'color-depth': '24', 'enable-wallpaper': 'true', 'enable-theming': 'true', 'enable-font-smoothing': 'true',
    'enable-desktop-composition': 'false', 'enable-full-window-drag': 'false', 'enable-menu-animations': 'false'
  },
  low: {
    'color-depth': '16', 'enable-wallpaper': 'false', 'enable-theming': 'false', 'enable-font-smoothing': 'false',
    'enable-desktop-composition': 'false', 'enable-full-window-drag': 'false', 'enable-menu-animations': 'false'
  }
};

/* ------------------------------------------------- guacd gateway */

/**
 * 1.4.38: guacd can run next to the cluster (other site) when the portal host
 * cannot reach the VM network. Clusters without a gateway use the local guacd
 * container from docker-compose.
 */
const normalizeFingerprint = (value) => String(value || '').replace(/[^a-fA-F0-9]/g, '').toUpperCase();

function gatewayFromCluster(cluster) {
  const host = String(cluster?.rdp_gateway_host || '').trim();
  if (!host) return { host: GUACD_HOST, port: GUACD_PORT, tls: false, fingerprint: '', remote: false };
  return {
    host,
    port: Number(cluster.rdp_gateway_port) || 4822,
    tls: Number(cluster.rdp_gateway_tls ?? 1) === 1,
    fingerprint: normalizeFingerprint(cluster.rdp_gateway_fingerprint),
    remote: true
  };
}

/**
 * Open a connection to guacd (plain TCP or TLS). With a pinned SHA-256
 * fingerprint a self-signed certificate is accepted only when it matches;
 * without one the certificate must be valid for the host name.
 * Calls onReady(socket) once usable, onError(error) otherwise.
 */
function openGuacd(gateway, onReady, onError) {
  let done = false;
  const fail = (error) => { if (!done) { done = true; onError(error); } };
  if (!gateway.tls) {
    const socket = net.connect({ host: gateway.host, port: gateway.port });
    socket.once('connect', () => { if (!done) { done = true; onReady(socket); } });
    socket.once('error', fail);
    return socket;
  }
  const socket = tls.connect({
    host: gateway.host,
    port: gateway.port,
    servername: net.isIP(gateway.host) ? undefined : gateway.host,
    rejectUnauthorized: !gateway.fingerprint
  });
  socket.once('secureConnect', () => {
    if (gateway.fingerprint) {
      const presented = normalizeFingerprint(socket.getPeerCertificate()?.fingerprint256);
      if (presented !== gateway.fingerprint) {
        const error = Object.assign(new Error('The guacd certificate does not match the stored fingerprint'), { code: 'GATEWAY_CERT' });
        socket.destroy();
        fail(error);
        return;
      }
    }
    if (!done) { done = true; onReady(socket); }
  });
  socket.once('error', (error) => fail(/certificate|self.signed|CERT|unable to verify/i.test(`${error.code} ${error.message}`) ? Object.assign(error, { code: 'GATEWAY_CERT' }) : error));
  return socket;
}

/** Resolves 'ok' | 'cert' | 'down' within timeoutMs. */
function probeGateway(gateway, timeoutMs = 2500) {
  return new Promise((resolve) => {
    let settled = false;
    let socket = null;
    const finish = (result) => { if (!settled) { settled = true; clearTimeout(timer); try { socket?.destroy(); } catch (_) { /* noop */ } resolve(result); } };
    const timer = setTimeout(() => finish('down'), timeoutMs);
    socket = openGuacd(gateway, () => finish('ok'), (error) => finish(error.code === 'GATEWAY_CERT' ? 'cert' : 'down'));
  });
}

/** True when a TCP connection to host:port succeeds within timeoutMs. */
function probeTcp(host, port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok) => { if (!settled) { settled = true; try { socket.destroy(); } catch (_) { /* noop */ } resolve(ok); } };
    const socket = net.connect({ host, port });
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/**
 * 1.4.40: ask guacd itself whether the VM speaks RDP. guacd connects to
 * ip:3389 without credentials: a credential request ("required"), drawing
 * instructions or an auth error mean RDP answers; an upstream error or no
 * answer means it does not. Works for remote gateways without the guest agent.
 * Resolves true / false / null (gateway problem).
 */
const UPSTREAM_DOWN = new Set(['512', '514', '515', '519', '521']);
function probeRdpViaGuacd(gateway, host, timeoutMs = 9000) {
  return new Promise((resolve) => {
    let settled = false;
    let socket = null;
    let connected = false;
    const parser = new GuacParser();
    const decoder = new StringDecoder('utf8');
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket?.write(encodeInstruction('disconnect')); } catch (_) { /* noop */ }
      try { socket?.destroy(); } catch (_) { /* noop */ }
      resolve(value);
    };
    const timer = setTimeout(() => finish(connected ? false : null), timeoutMs);
    socket = openGuacd(gateway, (sock) => {
      sock.on('data', (chunk) => {
        let list;
        try { list = parser.push(decoder.write(chunk)); } catch (_) { finish(null); return; }
        for (const instruction of list) {
          if (instruction.opcode === 'args') {
            const params = { hostname: host, port: '3389', security: 'any', 'ignore-cert': 'true', 'disable-audio': 'true', 'client-name': 'UPC check' };
            const values = instruction.args.map((name) => (/^VERSION_/.test(name) ? name : (params[name] ?? '')));
            sock.write(encodeInstruction('size', '1024', '768', '96'));
            sock.write(encodeInstruction('audio'));
            sock.write(encodeInstruction('video'));
            sock.write(encodeInstruction('image', 'image/png'));
            sock.write(encodeInstruction('connect', ...values));
            connected = true;
          } else if (instruction.opcode === 'required' || instruction.opcode === 'img' || instruction.opcode === 'png' || instruction.opcode === 'cursor') {
            finish(true);
            return;
          } else if (instruction.opcode === 'sync') {
            sock.write(encodeInstruction('sync', instruction.args[0] || '0'));
          } else if (instruction.opcode === 'error') {
            const status = String(instruction.args[1] || '');
            // 769/771/768: authentication problems, i.e. the RDP server answered.
            finish(UPSTREAM_DOWN.has(status) ? false : /^76\d|^77\d/.test(status) ? true : false);
            return;
          }
        }
      });
      sock.on('error', () => finish(connected ? false : null));
      sock.on('close', () => finish(connected ? false : null));
      sock.write(encodeInstruction('select', 'rdp'));
    }, () => finish(null));
  });
}

const rdpProbeCache = new Map();
async function cachedRdpProbe(gateway, host) {
  const key = `${gateway.host}:${gateway.port}|${host}`;
  const hit = rdpProbeCache.get(key);
  if (hit && Date.now() - hit.at < (hit.value ? 60000 : 15000)) return hit.value;
  if (hit?.pending) return hit.pending;
  const pending = probeRdpViaGuacd(gateway, host).then((value) => {
    rdpProbeCache.set(key, { at: Date.now(), value });
    return value;
  });
  rdpProbeCache.set(key, { ...(hit || {}), at: hit?.at || 0, pending });
  return pending;
}

/**
 * Availability check. With a local guacd the portal probes port 3389 itself.
 * With a remote gateway the VM network is not reachable from here, so the VM
 * is asked through the QEMU Guest Agent whether something listens on 3389
 * (`agentCheck` resolves true / false / null when the agent is missing).
 */
async function rdpAvailability(ip, { gateway = gatewayFromCluster(null), agentCheck = null } = {}) {
  if (!ip) return { available: false, reason: 'no-ip' };
  if (!gateway.remote) {
    const [guacd, rdp] = await Promise.all([probeGateway(gateway, 1200), probeTcp(ip, 3389, 1500)]);
    if (guacd !== 'ok') return { available: false, reason: 'no-guacd' };
    if (!rdp) return { available: false, reason: 'no-rdp' };
    return { available: true };
  }
  const guacd = await probeGateway(gateway);
  if (guacd === 'cert') return { available: false, reason: 'gateway-cert', gateway: true };
  if (guacd !== 'ok') return { available: false, reason: 'no-guacd', gateway: true };
  // 1.4.40: guacd tries the VM itself; the guest agent is only a fallback.
  const viaGuacd = await cachedRdpProbe(gateway, ip);
  if (viaGuacd === true) return { available: true, gateway: true };
  if (viaGuacd === false) return { available: false, reason: 'no-rdp', gateway: true };
  const listening = agentCheck ? await agentCheck().catch(() => null) : null;
  if (listening === true) return { available: true, gateway: true };
  if (listening === false) return { available: false, reason: 'no-rdp', gateway: true };
  return { available: false, reason: 'unknown', gateway: true };
}

/* ------------------------------------------------- Guacamole protocol */

// Lengths count Unicode code points, not bytes or UTF-16 units.
const cpLength = (value) => Array.from(String(value)).length;
function encodeInstruction(opcode, ...args) {
  return [opcode, ...args].map((part) => `${cpLength(part)}.${part}`).join(',') + ';';
}

/**
 * Incremental parser: feed text, get complete instructions back as
 * { opcode, args, raw } – the browser client needs whole instructions per
 * WebSocket message.
 */
class GuacParser {
  constructor() { this.buffer = ''; }

  push(text) {
    this.buffer += text;
    // 1.4.197: an instruction that never ends must not grow without limit
    if (this.buffer.length > 32 * 1024 * 1024) { this.buffer = ''; throw new Error('Guacamole instruction too large'); }
    const out = [];
    const str = this.buffer;
    let pos = 0; // start of the current (unfinished) instruction
    let index = 0;
    let elements = [];
    for (;;) {
      // read "<length>."
      let dot = index;
      while (dot < str.length) {
        const code = str.charCodeAt(dot);
        if (code === 46) break; // '.'
        if (code < 48 || code > 57) throw new Error('Invalid Guacamole instruction');
        dot += 1;
      }
      if (dot >= str.length) break;
      const length = Number(str.slice(index, dot));
      // advance `length` code points (surrogate pairs count once)
      let end = dot + 1;
      for (let n = 0; n < length; n += 1) {
        if (end >= str.length) { end = -1; break; }
        const code = str.charCodeAt(end);
        end += (code >= 0xd800 && code <= 0xdbff) ? 2 : 1;
      }
      if (end < 0 || end >= str.length) break; // need the terminator as well
      elements.push(str.slice(dot + 1, end));
      const terminator = str.charCodeAt(end);
      index = end + 1;
      if (terminator === 59) { // ';'
        out.push({ opcode: elements[0], args: elements.slice(1), raw: str.slice(pos, index) });
        pos = index;
        elements = [];
      } else if (terminator !== 44) { // ','
        throw new Error('Invalid Guacamole instruction');
      }
    }
    this.buffer = str.slice(pos);
    return out;
  }
}

function clampInt(value, min, max, fallback) {
  const number = Math.round(Number(value));
  return Number.isFinite(number) ? Math.min(Math.max(number, min), max) : fallback;
}

/**
 * Bridge a browser WebSocket to guacd for one RDP session.
 * `query` carries the browser's screen size (width, height, dpi).
 */
function bridgeRdp(clientWs, session, query) {
  const width = clampInt(query.get('width'), 640, 7680, 1280);
  const height = clampInt(query.get('height'), 480, 4320, 720);
  const dpi = clampInt(query.get('dpi'), 72, 300, 96);
  const params = {
    hostname: session.host,
    port: '3389',
    username: session.username || '',
    password: session.password || '',
    domain: session.domain || '',
    security: 'any',
    'ignore-cert': 'true',
    'server-layout': session.layout === 'de' ? 'de-de-qwertz' : 'en-us-qwerty',
    'resize-method': 'display-update',
    ...(QUALITY_PROFILES[session.quality] || QUALITY_PROFILES.balanced),
    // caches keep repeated screen parts (icons, text) off the line
    'disable-bitmap-caching': 'false',
    'disable-offscreen-caching': 'false',
    'disable-glyph-caching': 'false',
    'disable-audio': 'true',
    timezone: session.timezone || 'Europe/Berlin',
    'client-name': 'UPC'
  };

  const gateway = session.gateway || gatewayFromCluster(null);
  let guacd = null;
  const decoder = new StringDecoder('utf8');
  const parser = new GuacParser();
  const clientParser = new GuacParser();
  let ready = false;
  let closed = false;
  // 1.4.197: bounded, a client cannot fill the memory before guacd is ready
  const pendingFromClient = require('./consoleService').pendingQueue(() => close(1009, 'overflow'));

  const close = (code = 1000, reason = '') => {
    if (closed) return;
    closed = true;
    try { guacd?.destroy(); } catch (_) { /* noop */ }
    try { clientWs.close(code, reason); } catch (_) { /* noop */ }
  };
  const sendToClient = (text) => { if (clientWs.readyState === 1) clientWs.send(text); };
  const sendError = (message, status = '519') => { sendToClient(encodeInstruction('error', message, status)); close(1000, status); };

  const onGuacdData = (chunk) => {
    let instructions;
    try { instructions = parser.push(decoder.write(chunk)); } catch (_) { sendError('Invalid data from guacd'); return; }
    for (const instruction of instructions) {
      if (!ready) {
        if (instruction.opcode === 'args') {
          const values = instruction.args.map((name) => (/^VERSION_/.test(name) ? name : (params[name] ?? '')));
          guacd.write(encodeInstruction('size', String(width), String(height), String(dpi)));
          guacd.write(encodeInstruction('audio'));
          guacd.write(encodeInstruction('video'));
          guacd.write(encodeInstruction('image', 'image/png', 'image/jpeg', 'image/webp'));
          guacd.write(encodeInstruction('timezone', params.timezone));
          guacd.write(encodeInstruction('connect', ...values));
        } else if (instruction.opcode === 'ready') {
          ready = true;
          sendToClient(encodeInstruction('', crypto.randomUUID()));
          sendToClient(instruction.raw);
          while (pendingFromClient.length) guacd.write(pendingFromClient.shift());
        } else if (instruction.opcode === 'error') {
          sendToClient(instruction.raw);
          close(1000, instruction.args[1] || '519');
        }
        continue;
      }
      sendToClient(instruction.raw);
    }
  };

  guacd = openGuacd(gateway, (socket) => {
    if (closed) { socket.destroy(); return; }
    socket.setNoDelay(true);
    socket.on('data', onGuacdData);
    socket.on('error', () => close(1000));
    socket.on('close', () => close(1000));
    socket.write(encodeInstruction('select', 'rdp'));
  }, (error) => {
    sendError(error.code === 'GATEWAY_CERT'
      ? 'The certificate of the remote desktop gateway (guacd) does not match'
      : 'Remote desktop service (guacd) is not reachable', '512');
  });

  clientWs.on('message', (data) => {
    let instructions;
    try { instructions = clientParser.push(Buffer.isBuffer(data) ? data.toString('utf8') : String(data)); } catch (_) { return; }
    for (const instruction of instructions) {
      // Internal tunnel instructions (empty opcode): answer pings, never forward.
      if (instruction.opcode === '') {
        if (instruction.args[0] === 'ping') sendToClient(instruction.raw);
        continue;
      }
      if (ready) guacd.write(instruction.raw);
      else pendingFromClient.push(instruction.raw, instruction.raw.length);
    }
  });

  clientWs.on('close', () => close());
  clientWs.on('error', () => close());
}

module.exports = { rememberResume, takeResume, forgetResume, QUALITY_PROFILES, createRdpSession, consumeRdpSession, rdpAvailability, bridgeRdp, encodeInstruction, GuacParser, gatewayFromCluster, probeGateway, normalizeFingerprint, probeRdpViaGuacd, probeTcp };
