import React from 'react';


function Icon({ children, size = 20, className = '', strokeWidth = 1.6, viewBox = '0 0 24 24', ...rest }) {
  return (
    <svg
      className={`icon ${className}`.trim()}
      width={size}
      height={size}
      viewBox={viewBox}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

export const MenuIcon = (props) => (
  <Icon {...props}><path d="M4 7h16" /><path d="M4 12h16" /><path d="M4 17h16" /></Icon>
);

export const CloseIcon = (props) => (
  <Icon {...props}><path d="M6 6l12 12" /><path d="M18 6L6 18" /></Icon>
);

export const LogoutIcon = (props) => (
  <Icon {...props}><path d="M10 6H5v12h5" /><path d="M14 8l4 4-4 4" /><path d="M8 12h10" /></Icon>
);

export const ChevronDownIcon = (props) => (
  <Icon {...props}><path d="M6 9.5l6 6 6-6" /></Icon>
);

export const ChevronRightIcon = (props) => (
  <Icon {...props}><path d="M9.5 6l6 6-6 6" /></Icon>
);

export const ArrowLeftIcon = (props) => (
  <Icon {...props}><path d="M19 12H5" /><path d="M11 6l-6 6 6 6" /></Icon>
);

export const SunIcon = (props) => (
  <Icon {...props}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2" /><path d="M12 20v2" />
    <path d="M4.93 4.93l1.41 1.41" /><path d="M17.66 17.66l1.41 1.41" />
    <path d="M2 12h2" /><path d="M20 12h2" />
    <path d="M4.93 19.07l1.41-1.41" /><path d="M17.66 6.34l1.41-1.41" />
  </Icon>
);

export const MoonIcon = (props) => (
  <Icon {...props}><path d="M20 14.4A7.6 7.6 0 0 1 9.6 4a8.5 8.5 0 1 0 10.4 10.4z" /></Icon>
);

export const UserIcon = (props) => (
  <Icon {...props}><circle cx="12" cy="8.5" r="3.5" /><path d="M4.5 20a7.5 7.5 0 0 1 15 0" /></Icon>
);


export const HomeIcon = (props) => (
  <Icon {...props}>
    <path d="M3.5 10.8 12 3.8l8.5 7" />
    <path d="M5.5 9.5V20h13V9.5" />
    <path d="M9.5 20v-6h5v6" />
  </Icon>
);

export const SettingsIcon = (props) => (
  <Icon {...props}>
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.38a2 2 0 0 0-.73-2.73l-.15-.09a2 2 0 0 1-1-1.74v-.51a2 2 0 0 1 1-1.72l.15-.1a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </Icon>
);

// 1.5.140: own account settings (person with a small gear), so it differs from the portal settings
// gear in the collapsed sidebar. Shape after Lucide "user-cog" (ISC).
export const UserSettingsIcon = (props) => (
  <Icon {...props}>
    <path d="M2 21a8 8 0 0 1 10.434-7.62" />
    <circle cx="10" cy="8" r="5" />
    <circle cx="18" cy="18" r="3" />
    <path d="m19.5 14.3-.4.9" /><path d="m16.9 20.8-.4.9" /><path d="m21.7 19.5-.9-.4" /><path d="m15.2 16.9-.9-.4" />
    <path d="m21.7 16.5-.9.4" /><path d="m15.2 19.1-.9.4" /><path d="m16.5 14.3.4.9" /><path d="m19.1 20.8.4.9" />
  </Icon>
);

export const DashboardIcon = (props) => (
  <Icon {...props}>
    <rect x="3.5" y="3.5" width="7" height="7" rx="1.6" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="1.6" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="1.6" />
    <rect x="13.5" y="13.5" width="7" height="7" rx="1.6" />
  </Icon>
);

// 1.5.158: start page (Dashboard)
export const StartPageIcon = (props) => (
  <Icon {...props}>
    <rect x="3.5" y="4" width="17" height="16" rx="1.6" />
    <path d="M7 8h6" />
    <rect x="7" y="11.5" width="4" height="5" rx=".8" />
    <rect x="13.5" y="11.5" width="4" height="5" rx=".8" />
  </Icon>
);

export const BookIcon = (props) => (
  <Icon {...props}>
    <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H10a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4z" />
    <path d="M20 5.5A1.5 1.5 0 0 0 18.5 4H14a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6z" />
  </Icon>
);

export const BellIcon = (props) => (
  <Icon {...props}>
    <path d="M18 15.5V10a6 6 0 1 0-12 0v5.5L4.5 18h15z" />
    <path d="M10 21h4" />
  </Icon>
);

export const LockIcon = (props) => (
  <Icon {...props}>
    <rect x="4.5" y="10" width="15" height="10.5" rx="2.2" />
    <path d="M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10" />
  </Icon>
);

// 1.5.157: keyboard (User settings › Keyboard shortcuts)
export const KeyboardIcon = (props) => (
  <Icon {...props}>
    <rect x="3" y="6.5" width="18" height="11" rx="2" />
    <path d="M7 10h.01M10.3 10h.01M13.7 10h.01M17 10h.01M7 13.5h.01M17 13.5h.01M9.5 13.5h5" />
  </Icon>
);

export const GlobeIcon = (props) => (
  <Icon {...props}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M3.5 12h17" />
    <path d="M12 3.5c2.4 2.6 3.6 5.5 3.6 8.5s-1.2 5.9-3.6 8.5c-2.4-2.6-3.6-5.5-3.6-8.5S9.6 6.1 12 3.5z" />
  </Icon>
);

export const ImageIcon = (props) => (
  <Icon {...props}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2.4" />
    <circle cx="9" cy="10" r="1.6" />
    <path d="M4.5 17l4.6-4.4a1.8 1.8 0 0 1 2.5 0l3.4 3.3a1.8 1.8 0 0 0 2.5 0l2.5-2.3" />
  </Icon>
);

export const UploadIcon = (props) => (
  <Icon {...props}>
    <path d="M12 16V4.5" /><path d="M7.5 9L12 4.5 16.5 9" />
    <path d="M4.5 15.5v2.6A2.4 2.4 0 0 0 6.9 20.5h10.2a2.4 2.4 0 0 0 2.4-2.4v-2.6" />
  </Icon>
);

export const DownloadIcon = (props) => (
  <Icon {...props}>
    <path d="M12 4v11" /><path d="m7.5 11 4.5 4.5 4.5-4.5" />
    <path d="M4.5 17.5v1A2.5 2.5 0 0 0 7 21h10a2.5 2.5 0 0 0 2.5-2.5v-1" />
  </Icon>
);

export const EditIcon = (props) => (
  <Icon {...props}>
    <path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3Z" />
    <path d="m14 8 3 3" />
  </Icon>
);

export const TrashIcon = (props) => (
  <Icon {...props}>
    <path d="M4.5 7h15" />
    <path d="M9.5 7V5.4A1.4 1.4 0 0 1 10.9 4h2.2a1.4 1.4 0 0 1 1.4 1.4V7" />
    <path d="M6.5 7l.8 12.1A1.9 1.9 0 0 0 9.2 21h5.6a1.9 1.9 0 0 0 1.9-1.9L17.5 7" />
    <path d="M10.5 11v6M13.5 11v6" />
  </Icon>
);

export const CheckIcon = (props) => (
  <Icon {...props}><path d="M5 12.5l4.5 4.5L19 7.5" /></Icon>
);

export const CopyIcon = (props) => (
  <Icon {...props}>
    <rect x="9" y="9" width="11" height="11" rx="2.2" />
    <path d="M15 6.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h.5" />
  </Icon>
);

export const VerifiedIcon = (props) => (
  <Icon {...props}>
    <path d="M12.00 2.70 L13.99 4.56 L16.65 3.95 L17.44 6.56 L20.05 7.35 L19.44 10.01 L21.30 12.00 L19.44 13.99 L20.05 16.65 L17.44 17.44 L16.65 20.05 L13.99 19.44 L12.00 21.30 L10.01 19.44 L7.35 20.05 L6.56 17.44 L3.95 16.65 L4.56 13.99 L2.70 12.00 L4.56 10.01 L3.95 7.35 L6.56 6.56 L7.35 3.95 L10.01 4.56Z" strokeLinejoin="round" />
    <path d="M8.4 12.1l2.6 2.6 4.6-4.9" strokeLinecap="round" strokeLinejoin="round" />
  </Icon>
);

export const EyeIcon = (props) => (
  <Icon {...props}>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
    <circle cx="12" cy="12" r="2.8" />
  </Icon>
);

export const EyeOffIcon = (props) => (
  <Icon {...props}>
    <path d="M9.9 5.8A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16.4 16.4 0 0 1-2.6 3.4" />
    <path d="M6.3 7.6C3.9 9.3 2.5 12 2.5 12S6 18.5 12 18.5c1.7 0 3.2-.5 4.5-1.2" />
    <path d="M10 10a2.8 2.8 0 0 0 4 4" /><path d="M4 4l16 16" />
  </Icon>
);

export const WandIcon = (props) => (
  <Icon {...props}>
    <path d="M4.5 19.5 15 9" /><path d="m13.5 7.5 3 3" />
    <path d="M18 3.5v3M16.5 5h3M20 11v2M19 12h2M9 3.5v2M8 4.5h2" />
  </Icon>
);

// 1.5.36: opens a page in a new tab (arrow out of a box).
export const OpenExternalIcon = (props) => (
  <Icon {...props}><path d="M14 4.75h5.25V10M19.25 4.75 11 13M18 14v3.75a1.5 1.5 0 0 1-1.5 1.5H6.25a1.5 1.5 0 0 1-1.5-1.5V7.5A1.5 1.5 0 0 1 6.25 6H10" /></Icon>
);

export const LinkIcon = (props) => (
  <Icon {...props}>
    <path d="M10.5 13.5a3.6 3.6 0 0 0 5.3.4l2.6-2.6a3.6 3.6 0 0 0-5.1-5.1l-1.5 1.5" />
    <path d="M13.5 10.5a3.6 3.6 0 0 0-5.3-.4l-2.6 2.6a3.6 3.6 0 0 0 5.1 5.1l1.5-1.5" />
  </Icon>
);

export const QuoteIcon = (props) => (
  <Icon {...props}>
    <path d="M9.5 6.5C7 7.6 5.5 9.8 5.5 12.6V17h5v-4.6H7.9c0-1.7.8-3 2.4-3.9z" />
    <path d="M18 6.5c-2.5 1.1-4 3.3-4 6.1V17h5v-4.6h-2.6c0-1.7.8-3 2.4-3.9z" />
  </Icon>
);

export const AlignLeftIcon = (props) => (
  <Icon {...props}><path d="M4 6h16" /><path d="M4 12h10" /><path d="M4 18h13" /></Icon>
);

export const AlignCenterIcon = (props) => (
  <Icon {...props}><path d="M4 6h16" /><path d="M7 12h10" /><path d="M5.5 18h13" /></Icon>
);

export const AlignRightIcon = (props) => (
  <Icon {...props}><path d="M4 6h16" /><path d="M10 12h10" /><path d="M7 18h13" /></Icon>
);


export const SearchIcon = (props) => (
  <Icon {...props}><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></Icon>
);

export const TerminalIcon = (props) => (
  <Icon {...props}><path d="m5 7 4 4-4 4" /><path d="M11 16h8" /></Icon>
);

export const ClockIcon = (props) => (
  <Icon {...props}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </Icon>
);

// 1.5.9: bug report ("Fehler melden")
export const BugIcon = (props) => (
  <Icon {...props}>
    <path d="M9 7.5a3 3 0 0 1 6 0" />
    <rect x="7" y="8" width="10" height="11" rx="5" />
    <path d="M12 11v8M7 12H4M20 12h-3M7.5 16.5 5 18.5M16.5 16.5l2.5 2M7.5 9 5.5 7M16.5 9l2-2" />
  </Icon>
);

export const BotIcon = (props) => (
  <Icon {...props}>
    <rect x="5" y="7" width="14" height="11" rx="3" />
    <path d="M12 7V4" /><circle cx="12" cy="3.5" r=".7" />
    <path d="M2.8 11.5H5M19 11.5h2.2" />
    <circle cx="9.5" cy="12" r=".8" /><circle cx="14.5" cy="12" r=".8" />
    <path d="M9 15h6" />
  </Icon>
);

export const ChatIcon = (props) => (
  <Icon {...props}><path d="M5 5.5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8l-4.5 3v-3H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z" /><path d="M8 10h8" /><path d="M8 13.5h5" /></Icon>
);

export const ConversationIcon = (props) => (
  <Icon strokeWidth={1.9} {...props}>
    <path d="M20 11.5a8 8 0 0 1-8 8c-1.3 0-2.6-.3-3.7-.8L4 20l1.3-4.2A7.2 7.2 0 0 1 4 11.5a8 8 0 0 1 16 0z" />
  </Icon>
);

export const SendIcon = (props) => (
  <Icon {...props}><path d="M4 4l17 8-17 8 3-8-3-8z" /><path d="M7 12h14" /></Icon>
);

export const LogsIcon = (props) => (
  <Icon {...props}>
    <path d="M8 3.5h6.8l3.7 3.7V18a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5.5a2 2 0 0 1 2-2z" />
    <path d="M14.8 3.5V7.2h3.7" />
    <path d="M9.5 10.5h5.5" />
    <path d="M9.5 13.5h5.5" />
    <path d="M9.5 16.5H13" />
  </Icon>
);

export const BillingIcon = (props) => (
  <Icon {...props}>
    <path d="M6 3.5h12v17l-3-1.8-3 1.8-3-1.8-3 1.8z" />
    <path d="M9 8h6" /><path d="M9 12h6" /><path d="M9 16h3.5" />
  </Icon>
);


export const BackupIcon = (props) => (
  <Icon {...props}>
    <circle cx="12" cy="12" r="8.5" />
    <circle cx="12" cy="12" r="2.15" />
    <path d="M7.1 7.8a6.7 6.7 0 0 1 3.2-2" />
    <path d="M16.9 16.2a6.7 6.7 0 0 1-3.2 2" />
  </Icon>
);

// 1.5.158: each of the three backup menu items has its own sign (disc: backups of VMs and containers,
// drive: backups of the nodes themselves, cylinder: the Backup Server)
export const NodeBackupIcon = (props) => (
  <Icon {...props}>
    <path d="M5.2 5h13.6l2.7 8v5a1 1 0 0 1-1 1h-17a1 1 0 0 1-1-1v-5z" />
    <path d="M2.5 13h19" />
    <path d="M6.5 16.1h.01" />
    <path d="M10 16.1h.01" />
  </Icon>
);

export const BackupServerIcon = (props) => (
  <Icon {...props}>
    <ellipse cx="12" cy="6" rx="7.5" ry="3" />
    <path d="M4.5 6v12c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3V6" />
    <path d="M4.5 12c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3" />
  </Icon>
);

export const ServerIcon = (props) => (
  <Icon {...props}>
    <rect x="3.5" y="4.5" width="17" height="6" rx="1.8" />
    <rect x="3.5" y="13.5" width="17" height="6" rx="1.8" />
    <path d="M7 7.5h.01M7 16.5h.01" />
  </Icon>
);

export default Icon;

// Templates (LXC templates, ISO images): stacked layers, so it differs from the server icon
export const TemplateIcon = (props) => (
  <Icon {...props}>
    <path d="M12 3.5l8.5 4.25L12 12 3.5 7.75z" />
    <path d="M3.5 12L12 16.25 20.5 12" />
    <path d="M3.5 16.25L12 20.5l8.5-4.25" />
  </Icon>
);

export const MailIcon = (props) => (
  <Icon {...props}><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="M4 7l8 6 8-6" /></Icon>
);

export const AppStoreIcon = (props) => (
  <Icon {...props}>
    <rect x="4" y="4" width="6.5" height="6.5" rx="1.8" />
    <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8" />
    <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8" />
    <path d="M16.75 13.5v6.5" />
    <path d="M13.5 16.75H20" />
  </Icon>
);

export const MoreIcon = (props) => (
  <Icon {...props}><circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none" /></Icon>
);

export const RefreshIcon = (props) => (
  <Icon {...props}><path d="M20 11a8 8 0 0 0-14.6-4.5L4 8" /><path d="M4 4v4h4" /><path d="M4 13a8 8 0 0 0 14.6 4.5L20 16" /><path d="M20 20v-4h-4" /></Icon>
);

export const FolderIcon = (props) => (
  <Icon {...props}>
    <path d="M3.5 7.5A2 2 0 0 1 5.5 5.5h3.6l2 2.2h7.4a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
  </Icon>
);

export const FileIcon = (props) => (
  <Icon {...props}>
    <path d="M7 3.5h6.5L18.5 8.5v10.5a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5z" />
    <path d="M13.5 3.5v5h5" />
  </Icon>
);

// 1.3.111: power actions for apps.
export const PlayIcon = (props) => (
  <Icon {...props}><path d="M8 5.5v13l10.5-6.5z" /></Icon>
);

// 1.4.138: game controller (App Store category "Games").
export const GamepadIcon = (props) => (
  <Icon {...props}><path d="M7.5 7h9a4.5 4.5 0 0 1 4.4 3.6l.9 4.6a2.6 2.6 0 0 1-4.6 2.1L15.6 15H8.4l-1.6 2.3a2.6 2.6 0 0 1-4.6-2.1l.9-4.6A4.5 4.5 0 0 1 7.5 7z" /><path d="M8 9.8v3.4M6.3 11.5h3.4" /><path d="M15.6 10.6h.01M17.6 12.4h.01" /></Icon>
);

export const StopIcon = (props) => (
  <Icon {...props}><rect x="6.5" y="6.5" width="11" height="11" rx="2" /></Icon>
);

// 1.3.128: App Store (catalog) in the user navigation.
// 1.5.40: App Store as a storefront (awning, shop, door) instead of the shopping bag.
export const StoreIcon = (props) => (
  <Icon {...props}><path d="M4.5 9.5 5.6 5.2A1.5 1.5 0 0 1 7.05 4h9.9a1.5 1.5 0 0 1 1.45 1.2L19.5 9.5" /><path d="M4.5 9.5a2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0" /><path d="M5.75 11.75V19a1 1 0 0 0 1 1h10.5a1 1 0 0 0 1-1v-7.25" /><path d="M10 20v-4a2 2 0 0 1 4 0v4" /></Icon>
);

// 1.5.40: collapse / expand the sidebar
export const SidebarIcon = (props) => (
  <Icon {...props}><rect x="3.75" y="4.75" width="16.5" height="14.5" rx="2.5" /><path d="M9.25 4.75v14.5" /></Icon>
);

// 1.4.2: console screenshot / recording
export const CameraIcon = (props) => (
  <Icon {...props}><path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.6l1.4-2h5l1.4 2h1.6A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z" /><circle cx="12" cy="12.5" r="3.4" /></Icon>
);

export const RecordIcon = (props) => (
  <Icon {...props}><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3.6" fill="currentColor" stroke="none" /></Icon>
);

export const FilmIcon = (props) => (
  <Icon {...props}><rect x="3.5" y="5" width="17" height="14" rx="2.5" /><path d="M8 5v14M16 5v14M3.5 9.5H8M3.5 14.5H8M16 9.5h4.5M16 14.5h4.5" /></Icon>
);

// 1.4.3: graphical console (VMs) and admin Self-service menu
export const MonitorIcon = (props) => (
  <Icon {...props}><rect x="3.5" y="4.5" width="17" height="11.5" rx="2" /><path d="M9 20h6M12 16v4" /></Icon>
);

export const RocketIcon = (props) => (
  <Icon {...props}>
    <path d="M12.5 15.5 8.5 11.5c1.6-4.4 4.8-7.2 10-7.9.3 0 .5.2.5.5-.7 5.2-3.5 8.4-7.9 10z" />
    <path d="M8.5 11.5H5.2l2.4-3.1c.4-.5 1-.8 1.6-.8h2.2" /><path d="M12.5 15.5v3.3l3.1-2.4c.5-.4.8-1 .8-1.6v-2.2" />
    <circle cx="15" cy="9" r="1.3" /><path d="M6.5 15.5c-1.3.4-2 1.7-2 3.9 2.2 0 3.5-.7 3.9-2" />
  </Icon>
);

/** Console icon matching the console type: screen for VMs, prompt otherwise. */
export const ConsoleTypeIcon = ({ resource, ...props }) => (
  String(resource?.type || '').toLowerCase() === 'qemu' && resource?.consoleMode !== 'ssh'
    ? <MonitorIcon {...props} />
    : <TerminalIcon {...props} />
);

// 1.4.169: marker for resources shared between users
export const SharedIcon = (props) => (
  <Icon {...props}><circle cx="9" cy="8.5" r="3" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0" /><circle cx="16.5" cy="9.5" r="2.4" /><path d="M15.5 14.2a4.6 4.6 0 0 1 5 4.8" /></Icon>
);

// 1.4.171: SSH keys
export const KeyIcon = (props) => (
  <Icon {...props}><path d="M2.75 21.25v-3.1l7.2-7.2a5.75 5.75 0 1 1 3.1 3.1L11.5 15.6V17.5H9.6v1.9H7.7v1.85Z" /><circle cx="16.25" cy="7.75" r="1.25" fill="currentColor" stroke="none" /></Icon>
);

// 1.5.67: IP addresses (IPAM)
export const NetworkIcon = (props) => (
  <Icon {...props}>
    <rect x="9.25" y="3.75" width="5.5" height="4.5" rx="1" />
    <rect x="3.75" y="15.75" width="5.5" height="4.5" rx="1" />
    <rect x="14.75" y="15.75" width="5.5" height="4.5" rx="1" />
    <path d="M12 8.25V12M6.5 15.75V12h11v3.75" />
  </Icon>
);

// 1.5.69: Racks
export const RackIcon = (props) => (
  <Icon {...props}>
    <rect x="5.25" y="3.75" width="13.5" height="16.5" rx="1" />
    <path d="M5.25 8.25h13.5M5.25 12.75h13.5M5.25 16.5h13.5" />
    <path d="M8 6h.01M8 10.5h.01M8 14.75h.01" />
  </Icon>
);

// 1.5.96: patch management; 1.5.100: plain shield without the arrow
export const PatchIcon = (props) => (
  <Icon {...props}>
    <path d="M12 3.25 5 6v5.5c0 4.2 2.9 7.7 7 9.25 4.1-1.55 7-5.05 7-9.25V6l-7-2.75Z" />
  </Icon>
);

// 1.5.102: backup center (new item, restore from a backup, protected backup)
export const PlusIcon = (props) => (
  <Icon {...props}><path d="M12 5v14M5 12h14" /></Icon>
);
export const RestoreIcon = (props) => (
  <Icon {...props}><path d="M4 12a8 8 0 1 0 2.4-5.7" /><path d="M4 4v4.5h4.5" /><path d="M12 8v4l2.8 1.8" /></Icon>
);

// 1.5.149: portal search (favourites, actions, missing setup, single settings)
export const StarIcon = ({ filled = false, ...props }) => (
  <Icon {...props}><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8-4.3-4.1 5.9-.8Z" fill={filled ? 'currentColor' : 'none'} /></Icon>
);
export const BoltIcon = (props) => (
  <Icon {...props}><path d="M13 3 5 14h6l-1 7 8-11h-6l1-7Z" /></Icon>
);
export const AlertIcon = (props) => (
  <Icon {...props}><path d="M12 4 21 20H3L12 4Z" /><path d="M12 10v4" /><path d="M12 17h.01" /></Icon>
);
export const SlidersIcon = (props) => (
  <Icon {...props}><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></Icon>
);
