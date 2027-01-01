const crypto = require('crypto');
const { trimTrailingSlashes } = require('../utils/safeText');
const axios = require('axios');
const { get, run } = require('../config/database');
const { encrypt, decrypt } = require('./cryptoService');

const SETTING_KEY = 'hermes_agent_config_v1';

/* 1.5.54: the agent is called Orion. Orion is reached in one of three ways:
 * - hermes:   a Orion (runs API with approvals, chat completions as fallback)
 * - openclaw: an OpenClaw gateway (OpenAI compatible /v1/chat/completions, enable
 *             gateway.http.endpoints.chatCompletions.enabled in OpenClaw)
 * - api:      a model API directly (OpenAI compatible: OpenAI, OpenRouter, Ollama, LM Studio ...).
 *             The portal itself runs the agent loop and gives the model one tool, portal_api,
 *             that calls the Agent API with the portal token. The token never goes to the model.
 * Hermes and OpenClaw get the portal token through the connection command, as before. */
const PROVIDERS = {
  hermes: { apiUrl: 'http://127.0.0.1:8642/v1', model: 'hermes-agent' },
  openclaw: { apiUrl: 'http://127.0.0.1:18789/v1', model: 'openclaw/default' },
  api: { apiUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' }
};
const DEFAULT_NAME = 'Orion';
const normalizeProvider = (value) => (Object.prototype.hasOwnProperty.call(PROVIDERS, value) ? value : 'hermes');
// Permissions that only concern other users; "Only for me" has no other users.
const USER_PERMISSIONS = ['sharingRead', 'sharingManage', 'ownershipTransfer', 'appsRepairProduction', 'activityRead']; // 1.5.158: activityRead

const DEFAULT_PERMISSIONS = {
  // Core read access keeps the historic defaults. Every new capability is
  // opt-in so an existing Hermes connection never gains broader access after
  // an update without an administrator enabling it explicitly.
  overviewRead: true,
  servicesRead: true,
  clustersRead: true,

  // Service operations
  serviceLogsRead: false,
  servicePower: false,
  serviceResize: false,
  serviceAutostart: false,

  // Self-service collaboration
  sharingRead: false,
  sharingManage: false,
  ownershipTransfer: false,

  // Backup / restore
  backupsRead: false,
  backupsManage: false,
  backupsRestore: false,

  // Public Access
  publicAccessRead: false,
  publicAccessManage: false,

  // Security / diagnostics
  logsRead: false,
  // 1.5.158: who is using the portal right now (names, page, last action). Off by default.
  activityRead: false,
  credentialsMetadataRead: false,
  credentialsRead: false,
  sshAccess: false,

  // Platform updates

  // App Store catalog
  appsRead: false,
  appsManage: false,
  appsFileManager: false,
  appsVerify: false,
  // 1.5.15: test installations, installation logs and repair commands
  appsTest: false,
  appsLogsRead: false,
  appsRepair: false,
  // 1.5.30: repair installations of users (relink, settings, commands). Off by default.
  appsRepairProduction: false
};

const DEFAULT_COMMAND = `You are the administrative assistant for this UPC.

Use UPC connection whenever the administrator asks about portal services, clusters, backups, Public Access, sharing, App Store applications, audit information, credentials, service access, or platform updates. Start with read-only inspection and only use capabilities that the portal explicitly grants to you. Never bypass a disabled permission. Treat ownership transfers, restores, secret access, service mutations, and system updates as consequential actions and use them only when the administrator explicitly requested that exact change. Never reveal bearer tokens, API keys, passwords, or other secrets in normal chat output unless the administrator explicitly asks for that exact secret. When you run an SSH command, explain what you are going to do and return the relevant result without unnecessary raw output. Keep answers concise and focused on this portal.`;

function normalizeApiUrl(value) {
  const raw = trimTrailingSlashes(String(value || '').trim());
  if (!raw) return '';
  let parsed;
  try {
    parsed = new URL(raw);
  } catch (_) {
    throw new Error('Orion API URL is invalid');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Orion API URL must start with http:// or https://');
  return raw.endsWith('/v1') ? raw : `${raw}/v1`;
}

function normalizePermissions(value = {}) {
  return Object.fromEntries(Object.keys(DEFAULT_PERMISSIONS).map((key) => [key, value[key] === undefined ? DEFAULT_PERMISSIONS[key] : !!value[key]]));
}

function defaultConfig() {
  return {
    enabled: false,
    provider: 'hermes',
    name: DEFAULT_NAME,
    apiUrl: 'http://127.0.0.1:8642/v1',
    apiKeyEncrypted: '',
    model: 'hermes-agent',
    command: DEFAULT_COMMAND,
    portalTokenEncrypted: encrypt(crypto.randomBytes(32).toString('hex')),
    permissions: { ...DEFAULT_PERMISSIONS },
    appTestUserId: null
  };
}

async function loadRawConfig() {
  const row = await get('SELECT value FROM settings WHERE key = ?', [SETTING_KEY]);
  if (!row?.value) {
    const initial = defaultConfig();
    await run(
      `INSERT INTO settings (key, value, created_at, updated_at)
       VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
      [SETTING_KEY, JSON.stringify(initial)]
    );
    return initial;
  }
  try {
    const parsed = JSON.parse(row.value);
    const config = {
      ...defaultConfig(),
      ...parsed,
      permissions: normalizePermissions(parsed.permissions || {})
    };
    // 1.3.69: the user agent was removed; drop its stored settings.
    for (const key of Object.keys(config)) if (key.startsWith('userAgent')) delete config[key];
    return config;
  } catch (_) {
    return defaultConfig();
  }
}

async function personalMode() {
  try { return (await require('./portalModeService').getPortalMode()) === 'personal'; } catch (_) { return false; }
}

async function getHermesConfig() {
  const raw = await loadRawConfig();
  const personal = await personalMode();
  const permissions = normalizePermissions(raw.permissions || {});
  if (personal) USER_PERMISSIONS.forEach((key) => { permissions[key] = false; });
  const storedName = String(raw.name || '').trim();
  return {
    enabled: !!raw.enabled,
    provider: normalizeProvider(raw.provider),
    personal,
    // the old default name becomes Orion; an own name stays
    name: (!storedName || ['Orion', 'Hermes Agent', 'Hermes', 'Hermes agent'].includes(storedName) ? DEFAULT_NAME : storedName).slice(0, 80),
    apiUrl: String(raw.apiUrl || ''),
    apiKey: decrypt(raw.apiKeyEncrypted || ''),
    apiKeyConfigured: !!decrypt(raw.apiKeyEncrypted || ''),
    model: String(raw.model || 'hermes-agent').slice(0, 120),
    command: String(raw.command || DEFAULT_COMMAND),
    portalToken: decrypt(raw.portalTokenEncrypted || ''),
    permissions,
    appTestUserId: !personal && Number(raw.appTestUserId) > 0 ? Number(raw.appTestUserId) : null
  };
}

// 1.5.15: the regular user that owns Hermes test installations.
async function normalizeTestUserId(value, current) {
  if (value === undefined) return Number(current) > 0 ? Number(current) : null;
  if (value === null || value === '' || Number(value) === 0) return null;
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Test user is invalid');
  const user = await get('SELECT id, role FROM users WHERE id = ?', [id]);
  if (!user || user.role !== 'user') throw new Error('Test user must be a regular user (not an administrator)');
  return id;
}

async function saveHermesConfig(input = {}) {
  const current = await loadRawConfig();
  const apiUrl = normalizeApiUrl(input.apiUrl ?? current.apiUrl ?? '');
  const name = String(input.name ?? current.name ?? DEFAULT_NAME).trim().slice(0, 80) || DEFAULT_NAME;
  const provider = normalizeProvider(input.provider ?? current.provider);
  const model = String(input.model ?? current.model ?? 'hermes-agent').trim().slice(0, 120) || 'hermes-agent';
  const command = String(input.command ?? current.command ?? DEFAULT_COMMAND).trim().slice(0, 12000) || DEFAULT_COMMAND;
  const incomingKey = String(input.apiKey || '').trim();
  const apiKeyEncrypted = incomingKey && incomingKey !== '***hidden***' ? encrypt(incomingKey) : String(current.apiKeyEncrypted || '');
  let portalTokenEncrypted = String(current.portalTokenEncrypted || '');
  if (!decrypt(portalTokenEncrypted)) portalTokenEncrypted = encrypt(crypto.randomBytes(32).toString('hex'));

  const stored = {
    enabled: input.enabled === undefined ? !!current.enabled : !!input.enabled,
    provider,
    name,
    apiUrl,
    apiKeyEncrypted,
    model,
    command,
    portalTokenEncrypted,
    permissions: normalizePermissions(input.permissions || current.permissions || {}),
    appTestUserId: await normalizeTestUserId(input.appTestUserId, current.appTestUserId)
  };

  await run(
    `INSERT INTO settings (key, value, created_at, updated_at)
     VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
    [SETTING_KEY, JSON.stringify(stored)]
  );
  return getHermesConfig();
}

async function regeneratePortalToken() {
  const current = await loadRawConfig();
  current.portalTokenEncrypted = encrypt(crypto.randomBytes(32).toString('hex'));
  await run(
    `INSERT INTO settings (key, value, created_at, updated_at)
     VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
    [SETTING_KEY, JSON.stringify(current)]
  );
  return decrypt(current.portalTokenEncrypted);
}

// 1.5.157: the command no longer contains the Portal token. The token stands in its own box
// below the command and is stored in the agent; the command tells the agent to look for a
// stored token first. The product name follows the edition.
function connectionProductName() {
  try { return require('../editions').publicEdition().name || 'UPC'; } catch (_) { return 'UPC'; }
}

function buildConnectionCommand(config, portalOrigin) {
  const origin = String(portalOrigin || '').replace(/\/+$/, '');
  const apiBase = `${origin}/api/hermes`;
  const product = connectionProductName();
  const skill = product.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'upc';
  return [
    `Connect this agent to my ${product} as "${config.name || DEFAULT_NAME}" and save this connection permanently for future sessions.`,
    '',
    `Connection name: ${product}`,
    `Portal URL: ${origin}`,
    `Portal Agent API: ${apiBase}`,
    'Authentication header: Authorization: Bearer followed by the Portal token',
    '',
    `The Portal token is not part of this message. First check whether you already have a Portal token stored for this portal URL, for example in your persistent memory, in a skill named "${skill}" or from an earlier setup, in a secret or in an environment variable. If you have one, use it. If not, ask me for the Portal token; I copy it separately from the portal and you store it as a secret. Keep the token private and never print it in normal chat responses.`,
    '',
    `Save these connection details in your persistent memory or as a reusable skill named "${skill}". At the beginning of a portal task, request GET ${apiBase}/capabilities and follow only the permissions and endpoints returned there. Do not try to bypass disabled capabilities. Reuse this saved connection in future sessions until I explicitly ask you to remove or replace it.`,
    '',
    `After saving it, test the connection with GET ${apiBase}/capabilities. If the portal answers 401, the stored token is no longer valid: ask me for the current Portal token and replace the stored one. Then confirm that the ${product} connection is ready.`
  ].join('\n');
}

// 1.3.146: chat started by a regular portal user (enabled by an administrator).
function userChatRules(user) {
  if (user.appsManage) {
    return [
      'IMPORTANT – this chat is NOT with an administrator, but the administrator allowed this user to maintain the App Store.',
      `You are talking to UPC user "${String(user.name || '').slice(0, 80)}" <${String(user.email || '').slice(0, 120)}> (user id ${Number(user.id)}).`,
      `For services, backups, Public Access entries and logs act only on behalf of this user: only look at or change those that belong to user id ${Number(user.id)}.`,
      'App Store: this user MAY ask you to read, create and edit App Store recipes (GET/POST/PUT /apps, /apps/:id), enable or disable apps (PUT /apps/:id/enabled) and mark apps as tested & approved (PUT /apps/:id/verified). Deleting apps is NOT allowed. You cannot do test installations; after saving a recipe the user wants to use, set verified=true and enabled=true unless the user says otherwise.',
      `Custom apps: you MAY create and edit custom apps (the user's own Docker Compose files) for this user via POST /custom-apps with userId=${Number(user.id)} and PUT /custom-apps/:id – only custom apps whose userId is ${Number(user.id)}.`,
      'Never show or change data of other users, clusters, nodes, portal settings, credentials of others, audit logs or system updates, and never run SSH or shell commands for this user.',
      'If the user asks for anything else outside their own services and the App Store, politely refuse and suggest contacting an administrator.'
    ].join('\n');
  }
  return [
    'IMPORTANT – this chat is NOT with an administrator.',
    `You are talking to the regular UPC user "${String(user.name || '').slice(0, 80)}" <${String(user.email || '').slice(0, 120)}> (user id ${Number(user.id)}).`,
    `Act only on behalf of this user: only look at or change services, apps, backups, Public Access entries and logs that belong to user id ${Number(user.id)}.`,
    `Custom apps: you MAY create and edit custom apps (the user's own Docker Compose files) for this user via POST /custom-apps with userId=${Number(user.id)} and PUT /custom-apps/:id – only custom apps whose userId is ${Number(user.id)}. Check GET /custom-apps/:id first.`,
    'Never show or change data of other users, clusters, nodes, portal settings, App Store recipes, credentials of others, audit logs or system updates, and never run SSH or shell commands for this user.',
    'If the user asks for anything outside their own services and apps, politely refuse and suggest contacting an administrator.'
  ].join('\n');
}

function buildChatSystemPrompt(config, portalOrigin, userContext = null) {
  const apiBase = `${String(portalOrigin || '').replace(/\/+$/, '')}/api/hermes`;
  const base = `${config.command}\n\nUPC connection for this session:\n- Portal API: ${apiBase}\n- Authentication: Authorization: Bearer ${config.portalToken}\n- Start by calling GET ${apiBase}/capabilities when portal data or an action is needed.\n- Respect the returned capability allowlist.\n- Keep the bearer token secret.`;
  return userContext ? `${base}\n\n${userChatRules(userContext)}` : base;
}

function hermesHeaders(config) {
  return {
    Authorization: `Bearer ${config.apiKey}`,
    'Content-Type': 'application/json'
  };
}

async function testHermesConnection(input = null) {
  const config = input ? { ...(await getHermesConfig()), ...input } : await getHermesConfig();
  const apiUrl = normalizeApiUrl(config.apiUrl);
  const apiKey = String(config.apiKey || '').trim();
  if (!apiUrl) throw new Error('Hermes API URL is required');
  if (!apiKey) throw new Error('Hermes API key is required');
  let response;
  try {
    response = await axios.get(`${apiUrl}/models`, {
      headers: hermesHeaders({ apiKey }),
      timeout: 10000,
      maxRedirects: 2,
      ...(input?.direct ? { proxy: false } : {})
    });
  } catch (error) {
    const status = error.response?.status;
    if (status === 401 || status === 403) throw new Error('Hermes API rejected this API key');
    if (status === 404) throw new Error('Hermes API model endpoint was not found at this URL; check the profile path');
    if (status === 502 || status === 503) throw new Error(`Hermes API returned HTTP ${status}; check that its API server has started`);
    if (status) throw new Error(`Hermes API returned HTTP ${status} when checking models`);
    if (error.code === 'ECONNREFUSED') throw new Error('Hermes API refused the connection; check that its gateway is listening on the configured port');
    if (error.code === 'ETIMEDOUT' || error.code === 'ECONNABORTED') throw new Error('Hermes API did not respond within 10 seconds');
    throw new Error('Hermes API is not reachable from the Portal backend; check its URL, port and network connection');
  }
  return { ok: true, models: Array.isArray(response.data?.data) ? response.data.data.map((item) => item?.id).filter(Boolean) : [] };
}

const PORTAL_TOOL = {
  type: 'function',
  function: {
    name: 'portal_api',
    description: 'Call the UPC Agent API. path is relative to the Agent API, for example /capabilities or /services. Start with GET /capabilities.',
    parameters: {
      type: 'object',
      properties: {
        method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
        path: { type: 'string', description: 'Path below the Agent API, starting with /' },
        body: { type: 'object', description: 'JSON body for POST, PUT and PATCH' }
      },
      required: ['method', 'path']
    }
  }
};

async function callPortalTool(config, args) {
  const method = String(args?.method || 'GET').toUpperCase();
  const path = String(args?.path || '');
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return { error: 'Method not allowed' };
  if (!/^\/[A-Za-z0-9/_\-.?=&%:,]*$/.test(path) || path.includes('..') || path.startsWith('//')) return { error: 'Invalid path' };
  const port = process.env.BACKEND_PORT || 3001;
  try {
    const response = await axios({
      method,
      url: `http://127.0.0.1:${port}/api/hermes${path}`,
      data: ['POST', 'PUT', 'PATCH'].includes(method) ? (args?.body || {}) : undefined,
      headers: { Authorization: `Bearer ${config.portalToken}`, 'Content-Type': 'application/json', 'X-Portal-Request': '1' },
      timeout: 300000,
      maxContentLength: 2 * 1024 * 1024,
      validateStatus: () => true,
      proxy: false
    });
    return { status: response.status, data: response.data };
  } catch (error) {
    return { error: String(error.message || error).slice(0, 300) };
  }
}

function directSystemPrompt(config, userContext) {
  const base = `${config.command}\n\nYour name is ${config.name || DEFAULT_NAME}. You reach UPC only through the tool portal_api. Call portal_api with GET /capabilities first when portal data or an action is needed, and use only the endpoints and permissions returned there.`;
  return userContext ? `${base}\n\n${userChatRules(userContext)}` : base;
}

// 1.5.54: provider "api": the portal runs the agent loop with the model API.
async function sendDirectChat(config, safeMessages, userContext) {
  const conversation = [{ role: 'system', content: directSystemPrompt(config, userContext) }, ...safeMessages];
  const maxSteps = Math.min(Math.max(Number(process.env.ORION_MAX_STEPS || 12), 1), 40);
  for (let step = 0; step < maxSteps; step += 1) {
    const response = await axios.post(`${normalizeApiUrl(config.apiUrl)}/chat/completions`, {
      model: config.model,
      stream: false,
      messages: conversation,
      tools: [PORTAL_TOOL],
      tool_choice: 'auto'
    }, { headers: hermesHeaders(config), timeout: 300000, maxRedirects: 2, maxContentLength: 4 * 1024 * 1024 });
    const message = response.data?.choices?.[0]?.message || {};
    const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    if (!calls.length) {
      if (!message.content) throw new Error('The model returned no message');
      return { message: String(message.content), model: response.data?.model || config.model };
    }
    conversation.push({ role: 'assistant', content: message.content || '', tool_calls: calls });
    for (const call of calls.slice(0, 8)) {
      let args = {};
      try { args = JSON.parse(call.function?.arguments || '{}'); } catch (_) { args = {}; }
      const result = call.function?.name === 'portal_api' ? await callPortalTool(config, args) : { error: 'Unknown tool' };
      conversation.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result).slice(0, 24000) });
    }
  }
  return { message: 'Stopped after too many steps. Please ask more specifically.', model: config.model };
}

async function sendHermesChat({ messages, portalOrigin, userContext = null }) {
  const config = await getHermesConfig();
  if (!config.enabled) throw new Error('Orion is disabled');
  if (!config.apiUrl || !config.apiKey) throw new Error('Orion is not configured');
  const safeMessages = (Array.isArray(messages) ? messages : [])
    .filter((item) => item && ['user', 'assistant'].includes(item.role))
    .slice(-20)
    .map((item) => ({ role: item.role, content: String(item.content || '').slice(0, 12000) }));
  if (!safeMessages.some((item) => item.role === 'user' && item.content.trim())) throw new Error('Message is required');
  if (config.provider === 'api') return sendDirectChat(config, safeMessages, userContext);

  const response = await axios.post(`${normalizeApiUrl(config.apiUrl)}/chat/completions`, {
    model: config.model || 'hermes-agent',
    stream: false,
    messages: [
      { role: 'system', content: buildChatSystemPrompt(config, portalOrigin, userContext) },
      ...safeMessages
    ]
  }, {
    headers: hermesHeaders(config),
    // Agents that call portal tools can take several minutes.
    timeout: 600000,
    maxRedirects: 2,
    maxContentLength: 2 * 1024 * 1024
  });

  const message = response.data?.choices?.[0]?.message?.content;
  if (!message) throw new Error('Orion returned no message');
  return { message: String(message), model: response.data?.model || config.model || 'hermes-agent' };
}

/* 1.3.144: Hermes runs API with approvals.
 * /v1/chat/completions cannot answer approval prompts (dangerous commands,
 * MCP consent) – Hermes denies them in API sessions. The runs API parks the
 * run in "waiting for approval" and lists the open prompt in pending_controls,
 * so the Portal chat can show Allow / Deny buttons. Older Hermes versions
 * without /v1/runs keep using chat completions. */
function chatHistory(messages) {
  return (Array.isArray(messages) ? messages : [])
    .filter((item) => item && ['user', 'assistant'].includes(item.role))
    .slice(-20)
    .map((item) => ({ role: item.role, content: String(item.content || '').slice(0, 12000) }));
}

async function startHermesRun({ messages, portalOrigin, sessionId, userContext = null }) {
  const config = await getHermesConfig();
  // Only Hermes has the runs API; OpenClaw and the direct API use chat completions.
  if (config.provider !== 'hermes') return null;
  if (!config.enabled) throw new Error('Orion is disabled');
  if (!config.apiUrl || !config.apiKey) throw new Error('Orion is not configured');
  const history = chatHistory(messages);
  const lastUser = [...history].reverse().find((item) => item.role === 'user' && item.content.trim());
  if (!lastUser) throw new Error('Message is required');
  const previous = history.slice(0, history.lastIndexOf(lastUser));
  try {
    const response = await axios.post(`${normalizeApiUrl(config.apiUrl)}/runs`, {
      model: config.model || 'hermes-agent',
      input: lastUser.content,
      instructions: buildChatSystemPrompt(config, portalOrigin, userContext),
      ...(previous.length ? { conversation_history: previous } : {}),
      ...(sessionId ? { session_id: sessionId } : {})
    }, { headers: hermesHeaders(config), timeout: 30000, maxRedirects: 2 });
    const runId = response.data?.run_id || response.data?.id;
    if (!runId) return null;
    // Listen to the run's events right away: Hermes only asks for approval
    // (instead of refusing) when a listener can answer the card.
    watchHermesRun(String(runId));
    return { runId: String(runId) };
  } catch (error) {
    // No runs API on this Hermes version: fall back to chat completions.
    if ([404, 405, 501].includes(error.response?.status)) return null;
    throw error;
  }
}

function controlText(item) {
  const skip = new Set(['prompt_id', 'execution_generation', 'id', 'request_id', 'approval_request_id', 'created_at', 'expires_at', 'run_id', 'session_id', 'message_id']);
  for (const key of ['description', 'title', 'message', 'question', 'prompt', 'summary', 'reason', 'command', 'preview', 'tool']) {
    if (item && typeof item[key] === 'string' && item[key].trim()) {
      const extra = ['command', 'preview'].find((other) => other !== key && typeof item[other] === 'string' && item[other].trim());
      return extra ? `${item[key].trim()}\n${item[extra].trim()}` : item[key].trim();
    }
  }
  const nested = item && typeof item.payload === 'object' ? item.payload : (item && typeof item.request === 'object' ? item.request : null);
  if (nested) return controlText(nested);
  const rest = Object.fromEntries(Object.entries(item || {}).filter(([key]) => !skip.has(key)));
  return Object.keys(rest).length ? JSON.stringify(rest).slice(0, 600) : '';
}

function normalizeControl(item, fallbackGeneration) {
  if (!item || typeof item !== 'object') return null;
  const kindText = String(item.kind || item.type || item.control || '').toLowerCase();
  const choices = Array.isArray(item.choices) ? item.choices.map((choice) => String(choice?.value ?? choice)).filter(Boolean).slice(0, 6) : [];
  const requestId = item.prompt_id ?? item.approval_request_id ?? item.request_id ?? item.id;
  if (requestId === undefined || requestId === null || requestId === '') return null;
  const generation = item.execution_generation ?? item.generation ?? fallbackGeneration;
  return {
    requestId: String(requestId),
    generation: generation === undefined || generation === null ? null : Number(generation),
    kind: /clarif|question|input/.test(kindText) ? 'clarify' : 'approval',
    choices,
    text: controlText(item).slice(0, 1200)
  };
}

function normalizeControls(list, fallbackGeneration) {
  const seen = new Set();
  return (Array.isArray(list) ? list : [list]).map((item) => normalizeControl(item, fallbackGeneration))
    .filter((item) => item && !seen.has(item.requestId) && seen.add(item.requestId));
}

const TERMINAL_RUN_STATES = ['completed', 'failed', 'cancelled', 'interrupted'];

/* Approval requests also arrive as "approval.request" events on the run's
 * event stream. The Portal keeps one stream open per run, so it always has
 * the full request (and Hermes sees a listener that can answer the card). */
const runStreams = new Map();

async function watchHermesRun(runId) {
  if (runStreams.has(runId)) return;
  const entry = { controls: [], closed: false, abort: new AbortController() };
  runStreams.set(runId, entry);
  const cleanup = setTimeout(() => { entry.abort.abort(); runStreams.delete(runId); }, 45 * 60 * 1000);
  cleanup.unref?.();
  try {
    const config = await getHermesConfig();
    const response = await axios.get(`${normalizeApiUrl(config.apiUrl)}/runs/${encodeURIComponent(runId)}/events`, {
      headers: { ...hermesHeaders(config), Accept: 'text/event-stream' },
      responseType: 'stream', timeout: 0, signal: entry.abort.signal
    });
    let buffer = '';
    let eventName = '';
    let dataLines = [];
    const dispatch = () => {
      if (!dataLines.length) { eventName = ''; return; }
      let payload = null;
      try { payload = JSON.parse(dataLines.join('\n')); } catch (_) { payload = null; }
      const name = eventName || payload?.event || payload?.type || '';
      if (/approval\.request|clarify\.request|approval_request/.test(name) && payload) {
        const control = normalizeControl(payload.approval || payload.request || payload.data || payload);
        if (control) entry.controls = [...entry.controls.filter((item) => item.requestId !== control.requestId), control];
      } else if (/approval\.(resolved|response|granted|denied)|tool\.started|tool\.completed|run\.(completed|failed|cancelled|interrupted)/.test(name)) {
        entry.controls = [];
      }
      eventName = '';
      dataLines = [];
    };
    response.data.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let index;
      while ((index = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, index).replace(/\r$/, '');
        buffer = buffer.slice(index + 1);
        if (!line) dispatch();
        else if (line.startsWith(':')) continue;
        else if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
      }
    });
    response.data.on('end', () => { entry.closed = true; });
    response.data.on('error', () => { entry.closed = true; });
  } catch (_) {
    entry.closed = true; // No event stream: status polling still works.
  }
}

function stopWatchingRun(runId) {
  const entry = runStreams.get(runId);
  if (entry) { entry.abort.abort(); runStreams.delete(runId); }
}

const loggedWaiting = new Set();

async function getHermesRun(runId) {
  const config = await getHermesConfig();
  const response = await axios.get(`${normalizeApiUrl(config.apiUrl)}/runs/${encodeURIComponent(runId)}`, { headers: hermesHeaders(config), timeout: 20000, maxRedirects: 2 });
  const data = response.data || {};
  const status = String(data.status || 'unknown');
  if (TERMINAL_RUN_STATES.includes(status)) {
    stopWatchingRun(runId);
    loggedWaiting.delete(runId);
    const output = typeof data.output === 'string' ? data.output : (data.output?.text || data.output?.content || '');
    if (status === 'completed') return { status: 'done', message: String(output || '') || 'Orion returned no message' };
    return { status: 'failed', error: status === 'failed' ? (data.error?.message || data.error || 'Orion run failed') : `Orion run ${status}` };
  }
  const fallbackGeneration = data.execution_generation ?? data.generation;
  let controls = normalizeControls(data.pending_controls, fallbackGeneration);
  if (!controls.length && data.approval) controls = normalizeControls(data.approval, fallbackGeneration);
  if (!controls.length && Array.isArray(data.approvals)) controls = normalizeControls(data.approvals, fallbackGeneration);
  if (!controls.length) controls = runStreams.get(runId)?.controls || [];
  const waiting = /waiting_for_approval|waiting|approval/.test(status);
  if (waiting && !controls.length && !loggedWaiting.has(runId)) {
    loggedWaiting.add(runId);
    console.warn(`[hermes-run] ${runId} waits for approval but no request id was found: ${JSON.stringify(data).slice(0, 1500)}`);
  }
  if (controls.length) return { status: 'approval', controls };
  if (waiting) return { status: 'approval', controls: [], waiting: true };
  return { status: 'running' };
}

async function answerHermesRun(runId, { requestId, generation, choice, answer }) {
  const config = await getHermesConfig();
  const base = `${normalizeApiUrl(config.apiUrl)}/runs/${encodeURIComponent(runId)}`;
  const options = { headers: hermesHeaders(config), timeout: 20000, maxRedirects: 2 };
  if (answer !== undefined && answer !== null) {
    const body = { request_id: requestId, answer: String(answer).slice(0, 4000) };
    if (generation !== null && generation !== undefined && Number.isFinite(Number(generation))) body.execution_generation = Number(generation);
    await axios.post(`${base}/clarify`, body, options);
  } else {
    const body = { request_id: requestId, choice: String(choice || 'deny') };
    if (generation !== null && generation !== undefined && Number.isFinite(Number(generation))) body.execution_generation = Number(generation);
    await axios.post(`${base}/approval`, body, options);
  }
  return { ok: true };
}

async function stopHermesRun(runId) {
  stopWatchingRun(runId);
  const config = await getHermesConfig();
  await axios.post(`${normalizeApiUrl(config.apiUrl)}/runs/${encodeURIComponent(runId)}/stop`, {}, { headers: hermesHeaders(config), timeout: 15000 }).catch(() => {});
}

/* 1.5.156: the own name of the assistant for the pages (they show it wherever "Orion" stands).
   Reads only the stored setting (no secrets, nothing is created). ASSISTANT_NAME=0 keeps "Orion" everywhere. */
async function getAssistantName() {
  if (String(process.env.ASSISTANT_NAME ?? '1').trim() === '0') return DEFAULT_NAME;
  try {
    const row = await get('SELECT value FROM settings WHERE key = ?', [SETTING_KEY]);
    const stored = String((row?.value ? JSON.parse(row.value) : {}).name || '').replace(/\s+/g, ' ').trim();
    if (!stored || ['Orion', 'Hermes Agent', 'Hermes', 'Hermes agent'].includes(stored)) return DEFAULT_NAME;
    return stored.slice(0, 80);
  } catch (_) {
    return DEFAULT_NAME;
  }
}

module.exports = {
  getAssistantName,
  PROVIDERS,
  USER_PERMISSIONS,
  DEFAULT_COMMAND,
  DEFAULT_PERMISSIONS,
  normalizeApiUrl,
  normalizePermissions,
  getHermesConfig,
  saveHermesConfig,
  regeneratePortalToken,
  buildConnectionCommand,
  testHermesConnection,
  sendHermesChat,
  startHermesRun,
  getHermesRun,
  answerHermesRun,
  stopHermesRun
};
