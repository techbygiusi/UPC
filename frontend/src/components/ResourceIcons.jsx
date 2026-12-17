import React from 'react';
import {
  ServerIcon, GlobeIcon, MailIcon, FolderIcon, FilmIcon, GamepadIcon, MonitorIcon, TerminalIcon, NetworkIcon,
  LockIcon, KeyIcon, BotIcon, ChatIcon, BookIcon, CameraIcon, HomeIcon, BackupIcon, RocketIcon, StoreIcon,
  BellIcon, ClockIcon, ImageIcon, SharedIcon, RackIcon
} from './Icons';

/**
 * 1.5.120: icons a server can get instead of its default logo, and the rendering of an uploaded SVG.
 * All icons are line icons in currentColor, so they follow the theme like the rest of the portal.
 */
function Line({ size = 20, children }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}
const DatabaseIcon = (p) => <Line {...p}><ellipse cx="12" cy="5.5" rx="7" ry="2.5" /><path d="M5 5.5v13c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-13" /><path d="M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5" /></Line>;
const CloudIcon = (p) => <Line {...p}><path d="M7 18.5h10.5a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.6 9.1 4.75 4.75 0 0 0 7 18.5z" /></Line>;
const ShieldIcon = (p) => <Line {...p}><path d="M12 3l7 3v5.5c0 4.4-3 8.2-7 9.5-4-1.3-7-5.1-7-9.5V6z" /><path d="M9 12l2 2 4-4" /></Line>;
const CodeIcon = (p) => <Line {...p}><path d="M8.5 8L4.5 12l4 4" /><path d="M15.5 8l4 4-4 4" /><path d="M13.5 5.5l-3 13" /></Line>;
const MusicIcon = (p) => <Line {...p}><path d="M9 18V6l11-2v12" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="17.5" cy="16" r="2.5" /></Line>;
const BoxIcon = (p) => <Line {...p}><path d="M3.5 7.5L12 3l8.5 4.5v9L12 21l-8.5-4.5z" /><path d="M3.5 7.5L12 12l8.5-4.5" /><path d="M12 12v9" /></Line>;
const ChartIcon = (p) => <Line {...p}><path d="M4 20V4" /><path d="M4 20h16" /><path d="M8 16v-4" /><path d="M12 16V8" /><path d="M16 16v-6" /></Line>;
const CpuIcon = (p) => <Line {...p}><rect x="6" y="6" width="12" height="12" rx="1.5" /><rect x="9.5" y="9.5" width="5" height="5" /><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" /></Line>;
const DockerIcon = (p) => <Line {...p}><path d="M3 12.5h16.5c.5 3.5-2.5 7-8 7-4.6 0-7.6-2.5-8.5-7z" /><path d="M6 12.5v-3h3v3M9 12.5v-3h3v3M12 12.5v-3h3v3M9 9.5v-3h3v3" /></Line>;
const PhoneIcon = (p) => <Line {...p}><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M11 18h2" /></Line>;
const PrinterIcon = (p) => <Line {...p}><path d="M7 9V3.5h10V9" /><rect x="4" y="9" width="16" height="7" rx="1.5" /><path d="M7 14h10v6.5H7z" /></Line>;
const WifiIcon = (p) => <Line {...p}><path d="M3 9a13 13 0 0 1 18 0" /><path d="M6 12.5a8.5 8.5 0 0 1 12 0" /><path d="M9 16a4 4 0 0 1 6 0" /><path d="M12 19.5h.01" /></Line>;

export const RESOURCE_ICONS = [
  { key: 'server', label: 'Server', Icon: ServerIcon },
  { key: 'database', label: 'Database', Icon: DatabaseIcon },
  { key: 'cloud', label: 'Cloud', Icon: CloudIcon },
  { key: 'globe', label: 'Web', Icon: GlobeIcon },
  { key: 'network', label: 'Network', Icon: NetworkIcon },
  { key: 'wifi', label: 'Wi-Fi', Icon: WifiIcon },
  { key: 'shield', label: 'Security', Icon: ShieldIcon },
  { key: 'lock', label: 'Lock', Icon: LockIcon },
  { key: 'key', label: 'Key', Icon: KeyIcon },
  { key: 'mail', label: 'Mail', Icon: MailIcon },
  { key: 'chat', label: 'Chat', Icon: ChatIcon },
  { key: 'folder', label: 'Files', Icon: FolderIcon },
  { key: 'backup', label: 'Backup', Icon: BackupIcon },
  { key: 'box', label: 'Package', Icon: BoxIcon },
  { key: 'docker', label: 'Containers', Icon: DockerIcon },
  { key: 'code', label: 'Code', Icon: CodeIcon },
  { key: 'terminal', label: 'Terminal', Icon: TerminalIcon },
  { key: 'cpu', label: 'Compute', Icon: CpuIcon },
  { key: 'chart', label: 'Monitoring', Icon: ChartIcon },
  { key: 'bell', label: 'Alerts', Icon: BellIcon },
  { key: 'clock', label: 'Time', Icon: ClockIcon },
  { key: 'film', label: 'Media', Icon: FilmIcon },
  { key: 'music', label: 'Music', Icon: MusicIcon },
  { key: 'image', label: 'Photos', Icon: ImageIcon },
  { key: 'camera', label: 'Camera', Icon: CameraIcon },
  { key: 'gamepad', label: 'Games', Icon: GamepadIcon },
  { key: 'monitor', label: 'Desktop', Icon: MonitorIcon },
  { key: 'phone', label: 'Phone', Icon: PhoneIcon },
  { key: 'printer', label: 'Printer', Icon: PrinterIcon },
  { key: 'home', label: 'Home', Icon: HomeIcon },
  { key: 'bot', label: 'Bot', Icon: BotIcon },
  { key: 'book', label: 'Docs', Icon: BookIcon },
  { key: 'store', label: 'Shop', Icon: StoreIcon },
  { key: 'shared', label: 'Shared', Icon: SharedIcon },
  { key: 'rack', label: 'Rack', Icon: RackIcon },
  { key: 'rocket', label: 'Rocket', Icon: RocketIcon }
];

export function builtinIcon(value) {
  const text = String(value || '');
  if (!text.startsWith('builtin:')) return null;
  return RESOURCE_ICONS.find((item) => item.key === text.slice(8)) || null;
}

// An uploaded SVG is drawn as a mask in currentColor: it takes the colour of the theme and is never inserted as markup.
export function svgMaskUrl(svg) {
  let text = String(svg || '').trim();
  if (text && !/xmlns=/.test(text.slice(0, 400))) text = text.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  return `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}")`;
}

export function CustomResourceIcon({ value, size = 20 }) {
  const builtin = builtinIcon(value);
  if (builtin) return <builtin.Icon size={size} />;
  if (!value) return null;
  const mask = svgMaskUrl(value);
  return (
    <span
      className="resource-custom-svg"
      aria-hidden="true"
      style={{ width: size, height: size, WebkitMaskImage: mask, maskImage: mask }}
    />
  );
}
