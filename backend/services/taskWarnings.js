'use strict';

/*
 * 1.5.156: Proxmox tasks that finished with warnings.
 * A vzdump run that saved every guest but logged warnings ends with the exit status "WARNINGS: 3"
 * (for example the EFI disk notice about the Microsoft UEFI 2023 certificate). The backups exist,
 * so such a run is no failure: the portal shows it as a warning and names the reason from the log.
 */

// "WARNINGS: 3" (also "WARNINGS" without a count)
function warningCount(status) {
  const match = String(status || '').trim().match(/^WARNINGS?(?::\s*(\d+))?$/i);
  if (!match) return 0;
  return Math.max(1, Number(match[1] || 1));
}

function isWarningStatus(status) {
  return warningCount(status) > 0;
}

// 'ok' | 'warning' | 'running' | 'failed' for the status text of a task
function taskOutcome(status, ended = true) {
  const text = String(status || '').trim();
  if (!ended || text.toLowerCase() === 'running') return 'running';
  if (text === 'OK') return 'ok';
  if (isWarningStatus(text)) return 'warning';
  return 'failed';
}

/**
 * Reasons from the task log: one entry per distinct text, with the guests it came up for.
 * vzdump writes "INFO: Starting Backup of VM 200 (qemu)" before the lines of a guest and
 * "WARN: <text>" (or "200: … WARN: <text>" in job logs) for every warning.
 */
function parseWarnings(lines, max = 6) {
  const out = [];
  const byText = new Map();
  let vmid = null;
  (lines || []).forEach((entry) => {
    const line = String(typeof entry === 'string' ? entry : entry?.t || '');
    const start = line.match(/Starting Backup of VM (\d+)/i);
    if (start) { vmid = Number(start[1]); return; }
    if (/Finished Backup of VM \d+/i.test(line)) { vmid = null; return; }
    if (/TASK WARNINGS/i.test(line)) return;
    const warn = line.match(/(?:^|\s)WARN(?:ING)?:\s*(.+)$/);
    if (!warn) return;
    const prefix = line.match(/^(\d+):\s/);
    const guest = prefix ? Number(prefix[1]) : vmid;
    const text = warn[1].trim().replace(/\s+/g, ' ').slice(0, 300);
    if (!text) return;
    let item = byText.get(text);
    if (!item) {
      if (out.length >= max) return;
      item = { text, vmids: [] };
      byText.set(text, item);
      out.push(item);
    }
    if (guest && !item.vmids.includes(guest)) item.vmids.push(guest);
  });
  return out;
}

module.exports = { warningCount, isWarningStatus, taskOutcome, parseWarnings };
