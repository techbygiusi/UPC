import React, { useEffect, useState } from 'react';
import { readStoredLanguage } from './LanguageSwitch';

// 1.4.199: a quiet hint while the portal cannot be reached (network gone, portal restarting
// during an update). It appears after two failed requests and disappears with the next answer,
// so pages no longer just stop updating without a word. Short hint: no close button.
export default function ConnectionBanner() {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const onChange = (event) => setOffline(event.detail?.online === false);
    const onBrowserOffline = () => setOffline(true);
    window.addEventListener('portal-connection', onChange);
    const onBrowserOnline = () => setOffline(false);
    window.addEventListener('offline', onBrowserOffline);
    window.addEventListener('online', onBrowserOnline);
    return () => {
      window.removeEventListener('online', onBrowserOnline);
      window.removeEventListener('portal-connection', onChange);
      window.removeEventListener('offline', onBrowserOffline);
    };
  }, []);
  if (!offline) return null;
  const de = readStoredLanguage() === 'de';
  return (
    <div className="connection-banner" role="status" aria-live="polite">
      <span className="connection-banner-dot" aria-hidden="true" />
      {de ? 'Keine Verbindung zum Portal. Es wird automatisch weiter versucht.' : 'No connection to the portal. Retrying automatically.'}
    </div>
  );
}
