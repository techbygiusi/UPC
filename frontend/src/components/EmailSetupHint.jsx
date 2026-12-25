import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { adminApi } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { InlineNotice } from './UiBits';
import { goToSetting } from '../utils/settingsSearch';

/**
 * 1.5.149: e-mails cannot go out while no e-mail provider is set up. Administrators see why next to the
 * mail settings and get a link straight to Admin › Email. Nothing for other accounts or once it is set up.
 */
export default function EmailSetupHint({ language = 'en' }) {
  const de = language === 'de';
  const { user } = useAuth();
  const navigate = useNavigate();
  const [missing, setMissing] = useState(false);
  const admin = user?.role === 'admin';
  useEffect(() => {
    if (!admin) return undefined;
    let stopped = false;
    adminApi.getSettings().then((response) => {
      const settings = response.data?.settings || {};
      const ready = settings.email_provider === 'cloudflare'
        ? !!settings.cloudflare_email_token && !!settings.smtp_from_email
        : !!settings.smtp_host && !!settings.smtp_from_email;
      if (!stopped) setMissing(!ready);
    }).catch(() => {});
    return () => { stopped = true; };
  }, [admin]);
  if (!admin || !missing) return null;
  const open = (event) => { event.preventDefault(); goToSetting(navigate, { view: 'admin', page: 'email', label: ['Email provider', 'E-Mail-Anbieter'] }); };
  return (
    <InlineNotice tone="warning">
      {de ? 'E-Mails gehen noch nicht raus: Es ist kein E-Mail-Anbieter eingerichtet. ' : 'E-mails do not go out yet: no e-mail provider is set up. '}
      <a href="/admin?tab=email" onClick={open}>{de ? 'E-Mail einrichten' : 'Set up e-mail'}</a>
    </InlineNotice>
  );
}
