// 1.5.100: vulnerability check for pending updates.
// The pending packages of a node or VM (name, installed version, new version) are compared online with
// OSV (https://osv.dev, operated by Google; Debian and Ubuntu security data). A vulnerability counts
// when the installed version is affected and the new version is not, so it is fixed by the pending
// update. The CVSS base score comes from the CVE record in OSV (CVSS 3.x; CVSS 4.0 only is estimated).
// Only package names and versions leave the portal. VULN_CHECK=0 switches the online check off.
const axios = require('axios');
const { run, get } = require('../config/database');

const OSV = String(process.env.OSV_API_URL || 'https://api.osv.dev').replace(/\/+$/, '');
const TIMEOUT_MS = 20000;
const CVE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const QUERY_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_CVE_FETCH = 400; // per run
const queryCache = new Map(); // `${eco}|${name}|${version}` -> { at, ids }

let schemaReady = null;
function ensureSchema() {
  if (!schemaReady) {
    schemaReady = run(`CREATE TABLE IF NOT EXISTS vuln_cache (
      id TEXT PRIMARY KEY,
      cve TEXT,
      score REAL,
      estimated INTEGER NOT NULL DEFAULT 0,
      vector TEXT,
      summary TEXT,
      fetched_at DATETIME
    )`).catch((error) => { schemaReady = null; throw error; });
  }
  return schemaReady;
}

const enabled = () => process.env.VULN_CHECK !== '0';

/* ------------------------------------------------------------ ecosystem */

// Proxmox VE major release -> Debian release
const PVE_DEBIAN = { 6: '10', 7: '11', 8: '12', 9: '13', 10: '14' };

function ecosystem(os) {
  const id = String(os?.id || '').toLowerCase();
  const version = String(os?.version || '').trim();
  if (id === 'debian' && /^\d+/.test(version)) return `Debian:${version.match(/^\d+/)[0]}`;
  if (id === 'ubuntu' && /^\d+\.\d+$/.test(version)) {
    const [year, month] = version.split('.').map(Number);
    return `Ubuntu:${version}${year % 2 === 0 && month === 4 ? ':LTS' : ''}`;
  }
  return null;
}

function pveOs(pveVersion) {
  const major = Number(String(pveVersion || '').split('.')[0]);
  return PVE_DEBIAN[major] ? { id: 'debian', version: PVE_DEBIAN[major], label: `Debian ${PVE_DEBIAN[major]}` } : null;
}

// Debian and Ubuntu track vulnerabilities per source package. VMs report the source name (dpkg);
// for nodes the source is guessed from the binary name.
const SOURCE_MAP = [
  [/^(openssl|libssl\d.*)$/, 'openssl'],
  [/^(libc6.*|libc-bin|libc-l10n|locales|libc-dev-bin)$/, 'glibc'],
  [/^(systemd.*|libsystemd\d.*|libudev\d.*|udev|libpam-systemd|libnss-systemd)$/, 'systemd'],
  [/^openssh-.*$/, 'openssh'],
  [/^(curl|libcurl\d.*)$/, 'curl'],
  [/^(libxml2.*)$/, 'libxml2'],
  [/^(libexpat1.*)$/, 'expat'],
  [/^(libgnutls\d+.*)$/, 'gnutls28'],
  [/^(libsqlite3-0)$/, 'sqlite3'],
  [/^(libpython3\.\d+.*|python3\.\d+.*)$/, (name) => `python${name.match(/3\.\d+/)[0]}`],
  [/^(linux-image-.*|linux-headers-.*)$/, 'linux'],
  [/^(libpam-.*|libpam0g)$/, 'pam'],
  [/^(libgcrypt20)$/, 'libgcrypt20'],
  [/^(libtiff\d+)$/, 'tiff'],
  [/^(libxslt1.*)$/, 'libxslt'],
  [/^(libkrb5.*|libgssapi-krb5-\d|krb5-.*)$/, 'krb5'],
  [/^(libldap.*)$/, 'openldap'],
  [/^(libnghttp2-\d+)$/, 'nghttp2'],
  [/^(libssh-\d+.*)$/, 'libssh'],
  [/^(libssh2-\d+)$/, 'libssh2'],
  [/^(libzstd\d+)$/, 'libzstd'],
  [/^(liblzma\d+|xz-utils)$/, 'xz-utils'],
  [/^(zlib1g.*)$/, 'zlib'],
  [/^(libgnutls30.*)$/, 'gnutls28'],
  [/^(libtasn1-\d+)$/, 'libtasn1-6'],
  [/^(libsasl2-.*)$/, 'cyrus-sasl2'],
  [/^(bind9-.*|libbind.*)$/, 'bind9'],
  [/^(libgdk-pixbuf.*)$/, 'gdk-pixbuf'],
  [/^(libglib2\.0.*)$/, 'glib2.0'],
  [/^(libpng16-\d+)$/, 'libpng1.6'],
  [/^(libjpeg62-turbo.*)$/, 'libjpeg-turbo'],
  [/^(libfreetype\d+)$/, 'freetype'],
  [/^(libcap2.*)$/, 'libcap2'],
  [/^(libuuid1|libblkid1|libmount1|libsmartcols1|libfdisk1|util-linux.*|mount|fdisk|bsdutils|bsdextrautils)$/, 'util-linux'],
  [/^(libgnutls-dane0)$/, 'gnutls28'],
  [/^(libnss3)$/, 'nss'],
  [/^(libpcre2-.*)$/, 'pcre2'],
  [/^(libtirpc.*)$/, 'libtirpc'],
  [/^(libunbound\d+|unbound.*)$/, 'unbound'],
  [/^(libapr1.*)$/, 'apr'],
  [/^(apache2.*)$/, 'apache2'],
  [/^(nginx.*|libnginx-mod-.*)$/, 'nginx'],
  [/^(libnode\d+|nodejs)$/, 'nodejs'],
  [/^(libqemu.*|qemu-.*)$/, 'qemu'],
  [/^(libvirt.*)$/, 'libvirt'],
  [/^(libsnmp.*|snmp.*)$/, 'net-snmp'],
  [/^(libperl5.*|perl-base|perl-modules-.*)$/, 'perl'],
  [/^(git-man)$/, 'git'],
  [/^(vim-.*|xxd)$/, 'vim'],
  [/^(libtiff6)$/, 'tiff'],
  [/^(tzdata.*)$/, 'tzdata']
];

function sourceFor(pkg) {
  if (pkg.src) return String(pkg.src).replace(/\s*\(.*\)$/, '').replace(/^linux-signed(-[a-z0-9]+)?$/, 'linux');
  const name = String(pkg.name || '');
  for (const [pattern, source] of SOURCE_MAP) if (pattern.test(name)) return typeof source === 'function' ? source(name) : source;
  return name;
}

/* ------------------------------------------------------------ CVSS */

const ROUND_UP = (value) => { const int = Math.round(value * 100000); return int % 10000 === 0 ? int / 100000 : (Math.floor(int / 10000) + 1) / 10; };

function cvss3(vector) {
  const metrics = Object.fromEntries(String(vector).split('/').slice(1).map((part) => part.split(':')));
  const AV = { N: 0.85, A: 0.62, L: 0.55, P: 0.2 }[metrics.AV];
  const AC = { L: 0.77, H: 0.44 }[metrics.AC];
  const UI = { N: 0.85, R: 0.62 }[metrics.UI];
  const changed = metrics.S === 'C';
  const PR = changed ? { N: 0.85, L: 0.68, H: 0.5 }[metrics.PR] : { N: 0.85, L: 0.62, H: 0.27 }[metrics.PR];
  const CIA = { H: 0.56, L: 0.22, N: 0 };
  const [C, I, A] = [CIA[metrics.C], CIA[metrics.I], CIA[metrics.A]];
  if ([AV, AC, UI, PR, C, I, A].some((value) => value === undefined)) return null;
  const iss = 1 - (1 - C) * (1 - I) * (1 - A);
  const impact = changed ? 7.52 * (iss - 0.029) - 3.25 * (iss - 0.02) ** 15 : 6.42 * iss;
  const exploitability = 8.22 * AV * AC * PR * UI;
  if (impact <= 0) return 0;
  return changed ? ROUND_UP(Math.min(1.08 * (impact + exploitability), 10)) : ROUND_UP(Math.min(impact + exploitability, 10));
}

// CVSS 4.0 has a lookup-table score; as an estimate the comparable base metrics go through the 3.1 formula.
function cvss4Estimate(vector) {
  const metrics = Object.fromEntries(String(vector).split('/').slice(1).map((part) => part.split(':')));
  if (!metrics.AV) return null;
  const ui = metrics.UI === 'N' ? 'N' : 'R';
  const scope = ['SC', 'SI', 'SA'].some((key) => metrics[key] === 'H') ? 'C' : 'U';
  return cvss3(`CVSS:3.1/AV:${metrics.AV}/AC:${metrics.AC === 'H' || metrics.AT === 'P' ? 'H' : 'L'}/PR:${metrics.PR}/UI:${ui}/S:${scope}/C:${metrics.VC}/I:${metrics.VI}/A:${metrics.VA}`);
}

function scoreFrom(severity) {
  const list = Array.isArray(severity) ? severity : [];
  const v3 = list.find((item) => /^CVSS_V3/.test(item.type) && /^CVSS:3/.test(item.score));
  if (v3) return { score: cvss3(v3.score), vector: v3.score, estimated: false };
  const v4 = list.find((item) => item.type === 'CVSS_V4' && /^CVSS:4/.test(item.score));
  if (v4) return { score: cvss4Estimate(v4.score), vector: v4.score, estimated: true };
  return { score: null, vector: null, estimated: false };
}

const severityOf = (score) => (score === null || score === undefined ? 'unknown' : score >= 9 ? 'critical' : score >= 7 ? 'high' : score >= 4 ? 'medium' : score > 0 ? 'low' : 'none');

/* ------------------------------------------------------------ OSV */

async function queryBatch(queries) {
  const results = new Array(queries.length).fill(null);
  const missing = [];
  queries.forEach((query, index) => {
    const cached = queryCache.get(`${query.package.ecosystem}|${query.package.name}|${query.version}`);
    if (cached && Date.now() - cached.at < QUERY_TTL_MS) results[index] = cached.ids;
    else missing.push(index);
  });
  for (let start = 0; start < missing.length; start += 500) {
    const part = missing.slice(start, start + 500);
    // eslint-disable-next-line no-await-in-loop
    const response = await axios.post(`${OSV}/v1/querybatch`, { queries: part.map((index) => queries[index]) }, { timeout: TIMEOUT_MS });
    (response.data?.results || []).forEach((item, offset) => {
      const index = part[offset];
      const ids = (item?.vulns || []).map((vuln) => vuln.id);
      results[index] = ids;
      const query = queries[index];
      queryCache.set(`${query.package.ecosystem}|${query.package.name}|${query.version}`, { at: Date.now(), ids });
    });
  }
  return results.map((item) => item || []);
}

const cveOf = (id) => (String(id).match(/CVE-\d{4}-\d+/) || [])[0] || null;

async function cveDetails(ids, budget) {
  await ensureSchema();
  const out = new Map();
  const todo = [];
  for (const id of ids) {
    // eslint-disable-next-line no-await-in-loop
    const row = await get('SELECT * FROM vuln_cache WHERE id = ?', [id]).catch(() => null);
    if (row && Date.now() - new Date(row.fetched_at).getTime() < CVE_TTL_MS) out.set(id, row);
    else todo.push(id);
  }
  const work = todo.slice(0, Math.max(0, budget.left));
  budget.left -= work.length;
  let cursor = 0;
  const worker = async () => {
    while (cursor < work.length) {
      const id = work[cursor++];
      try {
        let cve = cveOf(id);
        let summary = '';
        if (!cve) {
          // advisory (e.g. DSA, USN): take its first CVE
          // eslint-disable-next-line no-await-in-loop
          const advisory = (await axios.get(`${OSV}/v1/vulns/${encodeURIComponent(id)}`, { timeout: TIMEOUT_MS })).data || {};
          cve = [...(advisory.upstream || []), ...(advisory.aliases || []), ...(advisory.related || [])].map(cveOf).find(Boolean) || null;
          summary = String(advisory.summary || '').slice(0, 300);
        }
        let scored = { score: null, vector: null, estimated: false };
        if (cve) {
          // eslint-disable-next-line no-await-in-loop
          const record = (await axios.get(`${OSV}/v1/vulns/${encodeURIComponent(cve)}`, { timeout: TIMEOUT_MS }).catch(() => ({ data: {} }))).data || {};
          scored = scoreFrom(record.severity);
          summary = summary || String(record.summary || record.details || '').replace(/\s+/g, ' ').slice(0, 300);
        }
        const row = { id, cve: cve || id, score: scored.score, estimated: scored.estimated ? 1 : 0, vector: scored.vector, summary, fetched_at: new Date().toISOString() };
        // eslint-disable-next-line no-await-in-loop
        await run(`INSERT INTO vuln_cache (id, cve, score, estimated, vector, summary, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET cve = excluded.cve, score = excluded.score, estimated = excluded.estimated, vector = excluded.vector, summary = excluded.summary, fetched_at = excluded.fetched_at`,
        [row.id, row.cve, row.score, row.estimated, row.vector, row.summary, row.fetched_at]);
        out.set(id, row);
      } catch (error) {
        out.set(id, { id, cve: cveOf(id) || id, score: null, estimated: 0, vector: null, summary: '' });
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return out;
}

/* ------------------------------------------------------------ scan */

// updates: [{ name, from, to, src? }], os: { id, version }
// -> { supported, ecosystem, packages: [{ name, vulns: [{ id, cve, score, estimated, severity }] }], max, count }
async function scanUpdates(updates, os, budget = { left: MAX_CVE_FETCH }) {
  const eco = ecosystem(os);
  if (!eco) return { supported: false, ecosystem: null, packages: [], max: null, count: 0 };
  const list = (updates || []).filter((item) => item.name && item.from && item.to);
  const queries = [];
  list.forEach((item) => {
    const name = sourceFor(item);
    queries.push({ package: { name, ecosystem: eco }, version: item.from });
    queries.push({ package: { name, ecosystem: eco }, version: item.to });
  });
  const results = queries.length ? await queryBatch(queries) : [];
  const fixedPerPackage = list.map((item, index) => {
    const after = new Set(results[index * 2 + 1] || []);
    return { name: item.name, ids: (results[index * 2] || []).filter((id) => !after.has(id)) };
  });
  // one OSV entry per CVE is enough (Debian lists DEBIAN-CVE and DSA/DLA for the same issue)
  const allIds = [...new Set(fixedPerPackage.flatMap((item) => item.ids))];
  const details = await cveDetails(allIds, budget);
  let max = null;
  const cves = new Set();
  const packages = fixedPerPackage.map((item) => {
    const byCve = new Map();
    item.ids.forEach((id) => {
      const row = details.get(id) || { cve: cveOf(id) || id, score: null };
      const previous = byCve.get(row.cve);
      if (!previous || (row.score ?? -1) > (previous.score ?? -1)) {
        byCve.set(row.cve, { id, cve: row.cve, score: row.score ?? null, estimated: !!row.estimated, severity: severityOf(row.score), summary: row.summary || '' });
      }
    });
    const vulns = [...byCve.values()].sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    vulns.forEach((vuln) => { cves.add(vuln.cve); if (vuln.score !== null && (max === null || vuln.score > max)) max = vuln.score; });
    return { name: item.name, vulns };
  }).filter((item) => item.vulns.length);
  return { supported: true, ecosystem: eco, packages, max, count: cves.size };
}

module.exports = { enabled, ecosystem, pveOs, sourceFor, cvss3, cvss4Estimate, scoreFrom, severityOf, scanUpdates, MAX_CVE_FETCH };
