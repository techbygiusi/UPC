const fs = require('fs');
const crypto = require('crypto');
const { Client } = require('ssh2');

// Independent of the Proxmox API token and the browser's LXC termproxy session.
// The remote key is restricted to scripts/tiks-pct-exec.py on each PVE node.
function nodeAccess(clusterId, node) {
  // 1.5.106: TIKS_NODE_ACCESS_CONFIG and data/tiks-node-access.json; the buddy names still work
  const path = process.env.TIKS_NODE_ACCESS_CONFIG || process.env.BUDDY_NODE_ACCESS_CONFIG
    || (fs.existsSync('./data/tiks-node-access.json') ? './data/tiks-node-access.json' : './data/buddy-node-access.json');
  if (!fs.existsSync(path)) return null;
  const stat = fs.statSync(path);
  if ((stat.mode & 0o077) !== 0) throw new Error('Tik node-access configuration must have mode 0600');
  const config = JSON.parse(fs.readFileSync(path, 'utf8'));
  const entry = config[String(clusterId)]?.[String(node)];
  if (!entry) return null;
  if (!entry.host || !entry.privateKeyPath || !/^[0-9a-f]{64}$/i.test(entry.hostKeySha256 || '')) {
    throw new Error('Tik node access requires host, privateKeyPath and a pinned SHA-256 SSH host key');
  }
  if (!Number.isInteger(Number(entry.port || 22)) || Number(entry.port || 22) < 1 || Number(entry.port || 22) > 65535) throw new Error('Invalid Tik node SSH port');
  const keyStat = fs.statSync(entry.privateKeyPath);
  if ((keyStat.mode & 0o077) !== 0) throw new Error('Tik private key must have mode 0600');
  return { ...entry, port: Number(entry.port || 22), privateKey: fs.readFileSync(entry.privateKeyPath) };
}

function executeViaNode({ clusterId, node, vmid, command, timeout = 30000, action = null }) {
  const access = nodeAccess(clusterId, node);
  if (!access) return null;
  const id = Number(vmid);
  if (action !== null && action !== 'lxc_docker_features') throw new Error('Unknown Tik node action');
  if (!Number.isSafeInteger(id) || id <= 0 || (!action && (typeof command !== 'string' || !command.trim() || command.length > 2000))) {
    throw new Error('Invalid container command');
  }
  return new Promise((resolve, reject) => {
    const ssh = new Client();
    let finished = false;
    let timer;
    const finish = (error, result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      ssh.end();
      if (error) reject(error);
      else resolve(result);
    };
    timer = setTimeout(() => finish(new Error('Tik node command timed out')), Math.min(Math.max(Number(timeout) || 30000, 2000), 900000));
    timer.unref?.();
    ssh.once('error', error => finish(new Error(`Tik node connection failed: ${error.code || error.message}`)));
    ssh.once('ready', () => {
      const request = action ? `features ${id}` : `run ${id} ${Buffer.from(command, 'utf8').toString('base64')}`;
      ssh.exec(request, (error, stream) => {
        if (error) return finish(new Error(`Tik node command unavailable: ${error.message}`));
        const chunks = [];
        let total = 0;
        stream.on('data', data => {
          total += data.length;
          if (total > 200000) return finish(new Error('Tik node output exceeded its size limit'));
          chunks.push(data);
        });
        stream.on('close', () => {
          try {
            const response = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            if (typeof response.exitCode !== 'number' || typeof response.stdout !== 'string' || typeof response.stderr !== 'string') {
              throw new Error('Invalid result');
            }
            finish(null, { exitCode: response.exitCode, stdout: response.stdout, stderr: response.stderr });
          } catch (_) { finish(new Error('Tik node helper did not return a valid result; check its installation on the selected Proxmox node')); }
        });
        stream.once('error', error => finish(new Error(`Tik node execution failed: ${error.message}`)));
      });
    });
    try {
      ssh.connect({ host: access.host, port: access.port, username: 'root',
        privateKey: access.privateKey, hostHash: 'sha256',
        hostVerifier: hash => {
          const observed = Buffer.from(hash, 'hex');
          const expected = Buffer.from(access.hostKeySha256, 'hex');
          return observed.length === expected.length && crypto.timingSafeEqual(observed, expected);
        },
        algorithms: { serverHostKey: ['ssh-ed25519'] },
        readyTimeout: 12000, keepaliveInterval: 10000, keepaliveCountMax: 2 });
    } catch (error) { finish(error); }
  });
}

module.exports = { executeViaNode, nodeAccess };
