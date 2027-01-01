'use strict';

/* 1.5.149: shared pieces for commands in VMs and containers.

   fixUtf8: Proxmox hands the output of the QEMU guest agent over byte by byte as Latin-1, so UTF-8
   from the guest arrived as "mÃ¼ssen" and "gelesenâ¦" (German apt, PowerShell). Turn such text back
   into UTF-8; text that is not of this kind (or would not decode cleanly) stays as it is, so correct
   text (Tik output, SSH) is never changed. Moved here from patchService (1.5.122, Windows only).

   APT_REPAIR: shell functions for apt. pm_broken is true when an earlier dpkg run was interrupted
   ("dpkg was interrupted, you must manually run 'dpkg --configure -a'") or dependencies are broken.
   1.5.163: apt shows that message when /var/lib/dpkg/updates holds a journal file (a name of digits).
   dpkg --audit stays empty then, and apt-get check on Debian 13 (apt 3) found nothing either while
   apt-get update already stopped, so the repair never ran. pm_broken now looks at that folder first.
   pm_repair finishes the interrupted run (dpkg --configure -a, keeping the existing config files)
   and then fixes dependencies without removing any package (apt-get -f install --no-remove). If
   another apt or dpkg run holds the lock, it waits up to ten minutes. Same text as in the Tik
   helper (tiks-pct-exec.py, LXC_APT_REPAIR). PATCH_APT_REPAIR=0 leaves it out. */

function fixUtf8(text) {
  const value = String(text || '');
  if (!/[\u00c2-\u00f4][\u0080-\u00bf]/.test(value) || /[^\u0000-\u00ff]/.test(value)) return value;
  const decoded = Buffer.from(value, 'latin1').toString('utf8');
  return decoded.includes('\ufffd') ? value : decoded;
}

const APT_OPTS = '-o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold';

const APT_REPAIR_LINES = [
  `  pm_opts="${APT_OPTS}"`,
  '  pm_broken() { ls /var/lib/dpkg/updates 2>/dev/null | grep -q "^[0-9]" || [ -n "$(dpkg --audit 2>/dev/null)" ] || ! apt-get check >/dev/null 2>&1; }',
  '  pm_repair() {',
  '    echo "PM_REPAIR an earlier package installation was interrupted or left broken packages, repairing (dpkg --configure -a)"',
  '    pm_try=0',
  '    while :; do',
  '      pm_out=$(LC_ALL=C dpkg --force-confdef --force-confold --configure -a 2>&1); pm_rc=$?',
  '      [ -n "$pm_out" ] && printf "%s\\n" "$pm_out"',
  '      case "$pm_out" in *lock*) if [ $pm_try -lt 60 ]; then pm_try=$((pm_try+1)); sleep 10; continue; fi ;; esac',
  '      break',
  '    done',
  '    apt-get -y -q $pm_opts --no-remove -f install || pm_rc=1',
  '    return $pm_rc',
  '  }'
];

const aptRepairEnabled = () => process.env.PATCH_APT_REPAIR !== '0';
const aptRepair = () => (aptRepairEnabled() ? APT_REPAIR_LINES : ['  pm_opts="-o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold"', '  pm_broken() { false; }', '  pm_repair() { true; }']);

// dpkg/apt asks for "dpkg --configure -a" (the command is the same in every language)
const needsDpkgRepair = (text) => /dpkg --configure -a/.test(String(text || ''));

module.exports = { fixUtf8, aptRepair, aptRepairEnabled, needsDpkgRepair, APT_OPTS };
