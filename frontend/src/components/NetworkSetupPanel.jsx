import React, { useEffect, useState } from 'react';
import { userApi } from '../services/api';
import { copyTextToClipboard } from '../utils/clipboard';
import { readStoredLanguage } from './LanguageSwitch';
import { CopyIcon, CheckIcon } from './Icons';
import { VNC_LAYOUTS, readVncLayout, storeVncLayout } from '../services/vncKeymaps';

// 1.4.6: the static network values a self-service VM has to use, each ready
// to copy – and in the console also to type straight into the VM.
const zl = (de, en) => (readStoredLanguage() === 'de' ? de : en);

function ValueRow({ label, value, onType, copiedKey, setCopiedKey, id, mono = true, wide = false }) {
  if (!value) return null;
  const copy = async () => {
    if (await copyTextToClipboard(value)) {
      setCopiedKey(id);
      setTimeout(() => setCopiedKey((current) => (current === id ? '' : current)), 1600);
    }
  };
  const copied = copiedKey === id;
  return (
    <div className={`netsetup-row ${wide ? 'is-wide' : ''}`}>
      <span className="netsetup-label">{label}</span>
      <code className={`netsetup-value ${mono ? 'mono' : ''}`}>{value}</code>
      <span className="netsetup-actions">
        {onType ? (
          <button type="button" className="btn-secondary btn-small" onClick={() => onType(value)} title={zl('In die VM tippen', 'Type into the VM')}>
            {zl('Tippen', 'Type')}
          </button>
        ) : null}
        <button type="button" className={`btn-secondary btn-small netsetup-copy ${copied ? 'is-copied' : ''}`} onClick={copy} aria-label={`${label} ${zl('kopieren', 'copy')}`} title={zl('Kopieren', 'Copy')}>
          {copied ? <CheckIcon size={15} /> : <CopyIcon size={15} />}
        </button>
      </span>
    </div>
  );
}

// 1.4.18: OS-specific steps, detected from the template / ISO name.
const AFTER_INSTALL = () => zl('Hat die VM nach der Installation und dem ersten Neustart kein Netz, die Werte dort noch einmal genauso eintragen (die Einstellung des Live-Systems wird nicht immer übernommen).',
  'If the VM has no network after installation and the first reboot, enter the values there again the same way (live-system settings are not always carried over).');
function networkGuide(data, windows) {
  const hint = `${data.osName || ''} ${data.templateVolid || ''}`.toLowerCase();
  if (windows) {
    return { name: 'Windows', steps: [
      zl('Windows normal installieren. Fragt die Einrichtung nach Internet, mit „Ich habe kein Internet“ bzw. einem lokalen Konto fortfahren oder vorher per Eingabeaufforderung (unten) die IP setzen.', 'Install Windows normally. If setup asks for internet, continue with “I don’t have internet” / a local account, or set the IP first via the command prompt (below).'),
      zl('Danach: Einstellungen → Netzwerk und Internet → Ethernet → IP-Zuweisung „Bearbeiten“ → „Manuell“ → IPv4 einschalten.', 'Then: Settings → Network & internet → Ethernet → IP assignment “Edit” → “Manual” → turn on IPv4.'),
      zl('IP-Adresse, Subnetzmaske, Gateway sowie DNS 1 und 2 eintragen und speichern.', 'Enter IP address, subnet mask, gateway and DNS 1 and 2, then save.')
    ] };
  }
  if (/mint/.test(hint)) {
    return { name: 'Linux Mint', steps: [
      zl('Im Live-Desktop: Netzwerk-Symbol unten rechts → Netzwerkeinstellungen → Kabelgebunden → Zahnrad.', 'In the live desktop: network icon bottom right → Network settings → Wired → gear icon.'),
      zl('Reiter IPv4 → Methode „Manuell“ → Adresse (IP), Netzmaske, Gateway und DNS (beide, durch Komma getrennt) eintragen → Anwenden.', 'IPv4 tab → method “Manual” → enter address (IP), netmask, gateway and DNS (both, comma-separated) → Apply.'),
      zl('Danach „Linux Mint installieren“ auf dem Desktop starten.', 'Then start “Install Linux Mint” on the desktop.'),
      AFTER_INSTALL()
    ] };
  }
  if (/cachy|manjaro|endeavour|kde|plasma|kubuntu/.test(hint) && !/fedora/.test(hint)) {
    return { name: /cachy/.test(hint) ? 'CachyOS' : 'KDE Plasma', steps: [
      zl('Im Live-Desktop: Systemeinstellungen → WLAN & Netzwerk (bzw. Verbindungen) → Kabelgebundene Verbindung.', 'In the live desktop: System Settings → Wi-Fi & Networking (or Connections) → Wired connection.'),
      zl('Reiter IPv4 → Methode „Manuell“ → Adresse (IP), Netzmaske, Gateway und DNS-Server eintragen → Anwenden.', 'IPv4 tab → method “Manual” → enter address (IP), netmask, gateway and DNS servers → Apply.'),
      zl('Danach den Installer auf dem Desktop starten.', 'Then start the installer on the desktop.'),
      AFTER_INSTALL()
    ] };
  }
  if (/fedora/.test(hint) && /kde|plasma/.test(hint)) {
    return { name: 'Fedora KDE', steps: [
      zl('Im Live-Desktop: Systemeinstellungen → WLAN & Netzwerk → Kabelgebundene Verbindung.', 'In the live desktop: System Settings → Wi-Fi & Networking → Wired connection.'),
      zl('Reiter IPv4 → Methode „Manuell“ → Adresse (IP), Netzmaske, Gateway und DNS-Server eintragen → Anwenden.', 'IPv4 tab → method “Manual” → enter address (IP), netmask, gateway and DNS servers → Apply.'),
      zl('Danach „Install to Hard Drive“ starten.', 'Then start “Install to Hard Drive”.'),
      AFTER_INSTALL()
    ] };
  }
  if (/fedora|rocky|alma|centos|red ?hat|rhel/.test(hint)) {
    return { name: /fedora/.test(hint) ? 'Fedora' : 'Linux (Anaconda)', steps: [
      zl('Live-Desktop (z. B. Fedora Workstation): Einstellungen → Netzwerk → Kabelgebunden → Zahnrad → IPv4 → „Manuell“ → Adresse, Netzmaske, Gateway und DNS eintragen → Anwenden. Danach „Install to Hard Drive“ starten.', 'Live desktop (e.g. Fedora Workstation): Settings → Network → Wired → gear → IPv4 → “Manual” → enter address, netmask, gateway and DNS → Apply. Then start “Install to Hard Drive”.'),
      zl('Klassischer Installer (Anaconda, z. B. Server-ISO): „Netzwerk & Hostname“ → Konfigurieren → IPv4 → Methode „Manuell“.', 'Classic installer (Anaconda, e.g. server ISO): “Network & Host Name” → Configure → IPv4 → method “Manual”.'),
      AFTER_INSTALL()
    ] };
  }
  if (/ubuntu/.test(hint)) {
    return { name: 'Ubuntu', steps: [
      zl('Im Live-Desktop: Einstellungen → Netzwerk → Kabelgebunden → Zahnrad → IPv4 → „Manuell“ → Adresse, Netzmaske, Gateway und DNS eintragen → Anwenden.', 'In the live desktop: Settings → Network → Wired → gear → IPv4 → “Manual” → enter address, netmask, gateway and DNS → Apply.'),
      zl('Ubuntu Server: im Netzwerk-Schritt des Installers die Schnittstelle wählen → „Edit IPv4“ → „Manual“ und die Werte eintragen (Subnetz z. B. 10.10.30.0/24).', 'Ubuntu Server: in the installer’s network step choose the interface → “Edit IPv4” → “Manual” and enter the values (subnet e.g. 10.10.30.0/24).'),
      AFTER_INSTALL()
    ] };
  }
  if (/debian/.test(hint)) {
    return { name: 'Debian', steps: [
      zl('Grafischer Installer: Die automatische Konfiguration schlägt fehl (kein DHCP) → „Weiter“ → „Netzwerk manuell einrichten“.', 'Graphical installer: automatic configuration fails (no DHCP) → “Continue” → “Configure network manually”.'),
      zl('Nacheinander eintragen: IP mit Präfix, Gateway, DNS (beide, mit Leerzeichen) und Hostname.', 'Enter one after another: IP with prefix, gateway, DNS (both, separated by a space) and hostname.'),
      zl('Debian übernimmt die Werte ins installierte System.', 'Debian keeps the values in the installed system.')
    ] };
  }
  return { name: 'Linux', steps: [
    zl('Installer mit Netzwerk-Schritt (z. B. Debian): „Netzwerk manuell einrichten“ wählen und IP mit Präfix, Gateway und DNS eintragen.', 'Installer with a network step (e.g. Debian): choose “Configure network manually” and enter IP with prefix, gateway and DNS.'),
    zl('Live-Desktop: in den Netzwerkeinstellungen die kabelgebundene Verbindung öffnen → IPv4 → „Manuell“ → Adresse, Netzmaske, Gateway und DNS eintragen.', 'Live desktop: open the wired connection in the network settings → IPv4 → “Manual” → enter address, netmask, gateway and DNS.'),
    AFTER_INSTALL()
  ] };
}

export default function NetworkSetupPanel({ resourceId, onType = null, compact = false }) {
  const [data, setData] = useState(null);
  const [copiedKey, setCopiedKey] = useState('');
  const [failed, setFailed] = useState(false);
  const [layout, setLayout] = useState(readVncLayout);

  useEffect(() => {
    let active = true;
    setData(null);
    setFailed(false);
    userApi.getNetworkSetup(resourceId)
      .then((response) => { if (active) setData(response.data || { available: false }); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [resourceId]);

  if (failed) return <div className="netsetup-empty muted">{zl('Netzwerkwerte konnten nicht geladen werden.', 'Network values could not be loaded.')}</div>;
  if (!data) return <div className="netsetup-empty"><span className="spinner" /></div>;
  if (!data.available) return <div className="netsetup-empty muted">{zl('Für diese Maschine gibt das Portal keine festen Netzwerkwerte vor.', 'The portal assigns no fixed network values to this machine.')}</div>;

  const windows = /^win/.test(String(data.osKind || ''));
  const [dns1, dns2] = data.dns || [];
  const rowProps = { onType, copiedKey, setCopiedKey };
  const ifName = 'Ethernet';
  const netshAddress = `netsh interface ipv4 set address name="${ifName}" static ${data.ip} ${data.netmask} ${data.gateway}`;
  const netshDns = [
    `netsh interface ipv4 set dnsservers name="${ifName}" static ${dns1} primary`,
    dns2 ? `netsh interface ipv4 add dnsservers name="${ifName}" ${dns2} index=2` : ''
  ].filter(Boolean).join(' & ');
  const guide = networkGuide(data, windows);
  const nmConnection = '$(nmcli -g NAME,TYPE con show | grep ethernet | head -1 | cut -d: -f1)';
  const nmcli = `C="${nmConnection}"; sudo nmcli con mod "$C" ipv4.method manual ipv4.addresses ${data.ip}/${data.prefix} ipv4.gateway ${data.gateway} ipv4.dns "${(data.dns || []).join(' ')}" && sudo nmcli con up "$C"`;

  return (
    <div className={`netsetup ${compact ? 'is-compact' : ''}`}>
      <p className="netsetup-intro">
        {zl('Diese VM muss eine feste (statische) IP-Adresse verwenden. Automatische Vergabe (DHCP) ist abgeschaltet und andere Adressen blockiert die Firewall. Bis die Werte eingetragen sind, hat die VM kein Netz. Trage sie bei der Installation bzw. in den Netzwerkeinstellungen ein.',
          'This VM must use a fixed (static) IP address. Automatic assignment (DHCP) is switched off and the firewall blocks any other address. Until the values are entered the VM has no network. Enter them during installation or in the network settings.')}
      </p>
      {/* 1.4.18: the steps for this operating system are always visible; the
          copyable commands sit in a collapsible section below them. */}
      <div className="netsetup-help">
        <strong className="netsetup-help-title">{zl(`So geht es bei ${guide.name}`, `How to do it on ${guide.name}`)}</strong>
        <ol>{guide.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
        {/* 1.4.21: commands always visible, the value list (collapsible) below. */}
        <div className="netsetup-commands">
          <strong className="netsetup-commands-title">{windows ? zl('Per Eingabeaufforderung (zum Kopieren)', 'Via command prompt (to copy)') : zl('Per Terminal (zum Kopieren)', 'Via terminal (to copy)')}</strong>
          <p className="netsetup-commands-hint">{windows
            ? zl('Eingabeaufforderung als Administrator öffnen (während der Einrichtung: Shift+F10). Heißt der Adapter nicht „Ethernet“, den Namen aus „netsh interface show interface“ einsetzen.', 'Open a command prompt as administrator (during setup: Shift+F10). If the adapter is not called “Ethernet”, use the name from “netsh interface show interface”.')
            : zl('Im installierten System (oder Live-System) mit NetworkManager im Terminal ausführen:', 'Run in a terminal of the installed (or live) system with NetworkManager:')}</p>
          <div className="netsetup-rows">
            {windows ? (
              <>
                <ValueRow id="netsh1" label={zl('IP setzen', 'Set IP')} value={netshAddress} {...rowProps} wide />
                <ValueRow id="netsh2" label={zl('DNS setzen', 'Set DNS')} value={netshDns} {...rowProps} wide />
              </>
            ) : (
              <ValueRow id="nmcli" label="nmcli" value={nmcli} {...rowProps} wide />
            )}
          </div>
        </div>
        {/* 1.4.19: the values to copy/type are a collapsible list below the steps. */}
        <details className="netsetup-commands netsetup-values">
          <summary>{onType ? zl('Werte zum Kopieren und Tippen', 'Values to copy and type') : zl('Werte zum Kopieren', 'Values to copy')}</summary>
          <div className="netsetup-rows">
            <ValueRow id="ip" label={zl('IP-Adresse', 'IP address')} value={data.ip} {...rowProps} />
            <ValueRow id="mask" label={zl('Subnetzmaske', 'Subnet mask')} value={data.netmask} {...rowProps} />
            <ValueRow id="cidr" label={zl('IP mit Präfix', 'IP with prefix')} value={`${data.ip}/${data.prefix}`} {...rowProps} />
            <ValueRow id="gw" label="Gateway" value={data.gateway} {...rowProps} />
            <ValueRow id="dns1" label={zl('DNS-Server 1', 'DNS server 1')} value={dns1} {...rowProps} />
            <ValueRow id="dns2" label={zl('DNS-Server 2', 'DNS server 2')} value={dns2} {...rowProps} />
            {!windows ? <ValueRow id="dnsall" label={zl('DNS (beide)', 'DNS (both)')} value={(data.dns || []).join(' ')} {...rowProps} /> : null}
            <ValueRow id="host" label="Hostname" value={data.hostname} {...rowProps} />
          </div>

        </details>
      </div>
      {onType ? (
        <div className="netsetup-layout">
          <span>{zl('Tastaturlayout der VM für „Tippen“:', 'Keyboard layout of the VM for “Type”:')}</span>
          <div className="app-store-categories" role="radiogroup">
            {Object.entries(VNC_LAYOUTS).map(([key, item]) => (
              <button key={key} type="button" role="radio" aria-checked={layout === key} className={`app-store-chip ${layout === key ? 'active' : ''}`} onClick={() => { setLayout(key); storeVncLayout(key); }}>{item.label}</button>
            ))}
          </div>
          <small className="hint-text">{zl('„Tippen“ gibt den Wert direkt in das gerade aktive Eingabefeld der VM ein. Das Layout muss zu dem in der VM eingestellten passen.', '“Type” enters the value directly into the active input field of the VM. The layout must match the one set inside the VM.')}</small>
        </div>
      ) : null}
    </div>
  );
}
