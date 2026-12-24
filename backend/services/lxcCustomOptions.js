// 1.5.146: network and container options chosen while creating a container.
// Only in UPC (core edition) and only in "Only for me": there the owner creates
// containers in their own network and may pick VLAN, IP, gateway, DNS and features.
// "Share with friends" and other editions keep the portal pool (IP range, cluster
// gateway, public DNS). LXC_CUSTOM_NETWORK=0 switches the choice off.
const { getPortalMode } = require('./portalModeService');

function customLxcSwitchedOn() {
  return String(process.env.LXC_CUSTOM_NETWORK ?? '1').trim() !== '0';
}

// 1.5.147: UPC (core edition) in "Only for me": VMID range and IP pool of a cluster are optional
async function personalUpc() {
  if (require('../editions').editionId() !== 'upc') return false;
  return (await getPortalMode()) === 'personal';
}

async function customLxcAllowed() {
  if (!customLxcSwitchedOn()) return false;
  if (require('../editions').editionId() !== 'upc') return false;
  return (await getPortalMode()) === 'personal';
}

function badRequest(message) {
  const error = new Error(message);
  error.statusCode = 400;
  error.status = 400;
  return error;
}

function ipToLong(value) {
  const parts = String(value || '').trim().split('.');
  if (parts.length !== 4) return null;
  let out = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    out = out * 256 + n;
  }
  return out;
}

function prefixFrom(value) {
  const raw = String(value ?? '').trim().replace(/^\//, '');
  if (/^\d{1,2}$/.test(raw)) {
    const n = Number(raw);
    return n >= 1 && n <= 32 ? n : null;
  }
  const mask = ipToLong(raw);
  if (mask === null) return null;
  const bits = mask.toString(2).padStart(32, '0');
  if (!/^1+0*$/.test(bits)) return null;
  return bits.indexOf('0') === -1 ? 32 : bits.indexOf('0');
}

function maskFromPrefix(prefix) {
  const bits = '1'.repeat(prefix).padEnd(32, '0');
  return [0, 8, 16, 24].map(i => parseInt(bits.slice(i, i + 8), 2)).join('.');
}

function sameNetwork(a, b, prefix) {
  const size = 2 ** (32 - prefix);
  return Math.floor(ipToLong(a) / size) === Math.floor(ipToLong(b) / size);
}

const isPrivateIpv4 = (ip) => {
  const v = ipToLong(ip);
  if (v === null) return false;
  const inRange = (net, bits) => Math.floor(v / 2 ** (32 - bits)) === Math.floor(ipToLong(net) / 2 ** (32 - bits));
  return inRange('10.0.0.0', 8) || inRange('172.16.0.0', 12) || inRange('192.168.0.0', 16) || inRange('100.64.0.0', 10) || inRange('127.0.0.0', 8) || inRange('169.254.0.0', 16);
};

/**
 * Checks the values from the form. Returns null when the user kept the portal pool.
 * body.network = { mode: 'pool'|'static'|'dhcp', ip, subnet, gateway, bridge, vlan, dns, searchDomain, mtu }
 * body.features = { nesting, keyctl, fuse }, body.onboot, body.vmid, body.node
 */
function normalizeCustomLxc(body = {}) {
  const net = body.network && typeof body.network === 'object' ? body.network : {};
  const mode = ['static', 'dhcp'].includes(net.mode) ? net.mode : 'pool';
  const out = { mode };

  if (mode !== 'pool') {
    const bridge = String(net.bridge || 'vmbr0').trim();
    if (!/^[a-zA-Z][a-zA-Z0-9_.-]{0,14}$/.test(bridge)) throw badRequest('Bridge: letters, numbers, dot, dash or underscore, up to 15 characters.');
    out.bridge = bridge;
    const vlanRaw = String(net.vlan ?? '').trim();
    if (vlanRaw) {
      if (!/^\d{1,4}$/.test(vlanRaw) || Number(vlanRaw) < 1 || Number(vlanRaw) > 4094) throw badRequest('VLAN ID must be a number between 1 and 4094.');
      out.vlan = Number(vlanRaw);
    }
    const mtuRaw = String(net.mtu ?? '').trim();
    if (mtuRaw) {
      if (!/^\d{3,5}$/.test(mtuRaw) || Number(mtuRaw) < 576 || Number(mtuRaw) > 65520) throw badRequest('MTU must be a number between 576 and 65520.');
      out.mtu = Number(mtuRaw);
    }
    const dns = String(net.dns ?? '').split(/[\s,;]+/).map(item => item.trim()).filter(Boolean);
    if (dns.length > 3) throw badRequest('Enter up to 3 DNS servers.');
    if (dns.some(item => ipToLong(item) === null)) throw badRequest('DNS servers must be IPv4 addresses.');
    out.dns = Array.from(new Set(dns));
    const search = String(net.searchDomain ?? '').trim().toLowerCase();
    if (search && !/^[a-z0-9]([a-z0-9-]{0,62})(\.[a-z0-9]([a-z0-9-]{0,62}))*$/.test(search)) throw badRequest('Search domain is invalid.');
    out.searchDomain = search;
  }

  if (mode === 'static') {
    const ip = String(net.ip || '').trim().replace(/\/.*$/, '');
    if (ipToLong(ip) === null) throw badRequest('Please enter the IP address as IPv4, for example 192.168.20.50.');
    const fromIp = String(net.ip || '').includes('/') ? prefixFrom(String(net.ip).split('/')[1]) : null;
    const prefix = String(net.subnet ?? '').trim() ? prefixFrom(net.subnet) : fromIp;
    if (!prefix) throw badRequest('Please enter the subnet mask as 255.255.255.0 or /24.');
    const gateway = String(net.gateway || '').trim();
    if (gateway && ipToLong(gateway) === null) throw badRequest('Please enter the gateway as an IP address.');
    if (gateway && gateway === ip) throw badRequest('IP address and gateway must be different.');
    if (gateway && !sameNetwork(ip, gateway, prefix)) throw badRequest('The gateway is not in the same subnet as the IP address.');
    if (prefix < 31) {
      const size = 2 ** (32 - prefix);
      const offset = ipToLong(ip) % size;
      if (offset === 0 || offset === size - 1) throw badRequest('The IP address is the network or broadcast address of this subnet.');
    }
    Object.assign(out, { ip, prefix, gateway, mask: maskFromPrefix(prefix) });
  }

  // CT ID chosen by hand (empty = next free one); taken IDs are refused when the job is queued and again when it runs
  const vmidRaw = String(body.vmid ?? '').trim();
  if (vmidRaw) {
    if (!/^\d{3,9}$/.test(vmidRaw) || Number(vmidRaw) < 100 || Number(vmidRaw) > 999999999) throw badRequest('CT ID must be a number between 100 and 999999999.');
    out.vmid = Number(vmidRaw);
  }
  // node chosen by hand (empty = automatic placement)
  const node = String(body.node ?? '').trim();
  if (node) {
    if (!/^[a-zA-Z0-9]([a-zA-Z0-9.-]{0,62})$/.test(node)) throw badRequest('Node name is invalid.');
    out.node = node;
  }

  const features = body.features && typeof body.features === 'object' ? body.features : {};
  out.features = {
    nesting: features.nesting === undefined ? true : !!features.nesting,
    keyctl: !!features.keyctl,
    fuse: !!features.fuse
  };
  out.onboot = !!body.onboot;
  return out;
}

/** Proxmox net0 for a container. options: bridge, ip, ipPrefix, gateway, dhcp, vlan, mtu */
function buildLxcNet0(options) {
  const parts = ['name=eth0', `bridge=${options.bridge}`];
  if (options.dhcp) parts.push('ip=dhcp');
  else {
    parts.push(`ip=${options.ip}/${options.ipPrefix}`);
    if (options.gateway) parts.push(`gw=${options.gateway}`);
  }
  if (options.vlan) parts.push(`tag=${options.vlan}`);
  if (options.mtu) parts.push(`mtu=${options.mtu}`);
  parts.push('firewall=1');
  return parts.join(',');
}

/** Proxmox features string; null keeps the old rule (nesting, Docker: nesting + keyctl). */
function buildLxcFeatures(features) {
  if (!features) return null;
  const parts = [];
  if (features.nesting) parts.push('nesting=1');
  if (features.keyctl) parts.push('keyctl=1');
  if (features.fuse) parts.push('fuse=1');
  return parts.join(',');
}

module.exports = { personalUpc, customLxcAllowed, customLxcSwitchedOn, normalizeCustomLxc, buildLxcNet0, buildLxcFeatures, isPrivateIpv4, ipToLong, maskFromPrefix };
