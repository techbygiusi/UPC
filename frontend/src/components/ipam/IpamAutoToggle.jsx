import React from 'react';
import { useAuth } from '../../context/AuthContext';

/**
 * 1.5.67: switch "Add the IP to IP addresses" shown when a container, VM, app or an
 * existing server is added. The last choice is remembered in the browser.
 */
const KEY = 'upc-ipam-auto';

export function readIpamAuto() {
  try { return window.localStorage.getItem(KEY) !== '0'; } catch (_) { return true; }
}

export function storeIpamAuto(value) {
  try { window.localStorage.setItem(KEY, value ? '1' : '0'); } catch (_) { /* storage unavailable */ }
}

export default function IpamAutoToggle({ value, onChange, language = 'en' }) {
  const de = language === 'de';
  const title = de ? 'In IP-Adressen eintragen' : 'Add to IP addresses';
  const text = de
    ? 'Trägt die IP der Maschine automatisch in deine Liste der IP-Adressen ein und verknüpft sie.'
    : 'Adds the IP of the machine to your list of IP addresses and links it.';
  const { user } = useAuth();
  // 1.5.69: only when the account turned IP addresses on in its settings (and IPAM is not 0)
  if (!user?.features?.ipam || user?.portalMode !== 'personal') return null; // 1.5.86: not in "Share with friends"
  const toggle = () => { storeIpamAuto(!value); onChange(!value); };
  return (
    <div className="task-option ipam-auto-toggle">
      <div><strong>{title}</strong><span>{text}</span></div>
      <button type="button" className={`toggle-clean ${value ? 'active' : ''}`} onClick={toggle} aria-pressed={value} aria-label={title}><span /></button>
    </div>
  );
}
