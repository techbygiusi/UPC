import React from 'react';
import { AppIcon } from './AppStoreShared';
import { ServerIcon, MonitorIcon } from './Icons';
import { CustomResourceIcon } from './ResourceIcons';

/**
 * Service icon: App Store services show their app logo, machines from a
 * template the logo the admin uploaded for it (1.4.12), Windows VMs a neutral
 * desktop symbol and everything else the generic server icon.
 */
export function serviceOsFamily(resource) {
  const hint = [resource?.operatingSystemCode, resource?.operatingSystem, resource?.sourceTemplateName, resource?.sourceTemplate]
    .map((value) => String(value || '').toLowerCase())
    .join(' ');
  if (hint.includes('ubuntu')) return 'ubuntu';
  if (hint.includes('debian')) return 'debian';
  // 1.4.11: Windows VMs (ISO name, template or reported OS) – neutral icon.
  if (/windows|(^|[^a-z])win ?(7|8|10|11|20\d\d)(?![0-9])/.test(hint)) return 'windows';
  return '';
}

// 1.5.90: app services show their monogram; `showLogo` (app details) shows the real logo unchanged.
export default function ServiceLogo({ resource, size = 20, box = 38, className = '', showLogo = false }) {
  const extra = className ? ` ${className}` : '';
  const logo = String(resource?.appStoreLogoUrl || '').trim();
  const templateLogo = String(resource?.templateLogoUrl || '').trim();
  const os = serviceOsFamily(resource);
  // 1.5.120: an icon chosen for the server wins over every automatic logo
  if (resource?.customIcon) return <div className={`service-tile-icon service-logo-custom${extra}`}><CustomResourceIcon value={resource.customIcon} size={size} /></div>;
  if (logo) return <div className={`service-tile-icon service-logo service-logo-app${extra}`}><AppIcon src={logo} name={resource?.appStoreApp || resource?.name} size={box} logo={showLogo} /></div>;
  if (templateLogo) return <div className={`service-tile-icon service-logo service-logo-app${extra}`}><AppIcon src={templateLogo} name={resource?.operatingSystem || resource?.name} size={box} logo /></div>;
  if (os === 'windows') return <div className={`service-tile-icon service-logo service-logo-windows${extra}`} title="Windows"><MonitorIcon size={size} /></div>;
  return <div className={`service-tile-icon${extra}`}><ServerIcon size={size} /></div>;
}
