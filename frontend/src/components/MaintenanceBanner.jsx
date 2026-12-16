import React, { useEffect, useMemo, useState } from 'react';
import { publicApi } from '../services/api';

const COPY = {
  en: {
    active: 'Maintenance in progress',
    upcoming: 'Scheduled maintenance',
    starts: 'Starts',
    ends: 'Ends'
  },
  de: {
    active: 'Wartung läuft',
    upcoming: 'Geplante Wartung',
    starts: 'Beginn',
    ends: 'Ende'
  }
};

function dateValue(value) {
  const stamp = new Date(value).getTime();
  return Number.isFinite(stamp) ? stamp : 0;
}

// 1.4.125: shared by the banner (classic view) and the desktop widget.
export function useMaintenanceAnnouncement() {
  const [announcements, setAnnouncements] = useState([]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const response = await publicApi.getAnnouncements();
        if (active) setAnnouncements(response.data?.announcements || []);
      } catch (_) {
        if (active) setAnnouncements([]);
      }
    };
    load();
    const timer = window.setInterval(load, 60000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const announcement = useMemo(() => {
    const now = Date.now();
    const maxStart = now + 7 * 24 * 60 * 60 * 1000;
    return announcements
      .filter((item) => {
        const starts = dateValue(item.startsAt);
        const ends = dateValue(item.endsAt);
        return ends > now && (item.active || (starts >= now && starts <= maxStart));
      })
      .sort((a, b) => {
        if (!!a.active !== !!b.active) return a.active ? -1 : 1;
        return dateValue(a.startsAt) - dateValue(b.startsAt);
      })[0] || null;
  }, [announcements]);
  return announcement;
}

function formatter(language) {
  const locale = language === 'de' ? 'de-DE' : 'en-GB';
  return (value, options = { dateStyle: 'medium', timeStyle: 'short' }) => {
    try { return new Intl.DateTimeFormat(locale, options).format(new Date(value)); } catch (_) { return value; }
  };
}

/** 1.4.125: temporary desktop widget (shown below the clock widget while a maintenance is due). */
export function MaintenanceWidget({ announcement, language = 'en' }) {
  if (!announcement) return null;
  const de = language === 'de';
  const text = COPY[de ? 'de' : 'en'];
  const format = formatter(language);
  const sameDay = new Date(announcement.startsAt).toDateString() === new Date(announcement.endsAt).toDateString();
  const time = { hour: '2-digit', minute: '2-digit' };
  const when = sameDay
    ? `${format(announcement.startsAt, { weekday: 'short', day: '2-digit', month: 'short' })}, ${format(announcement.startsAt, time)} ${de ? 'bis' : 'to'} ${format(announcement.endsAt, time)}`
    : `${format(announcement.startsAt)} ${de ? 'bis' : 'to'} ${format(announcement.endsAt)}`;
  return (
    <div className={`dt-widget dt-widget-maint maint-${announcement.severity || 'info'} ${announcement.active ? 'is-active' : ''}`} role="status" aria-live="polite">
      <div className="dt-widget-maint-head">
        <span className="dt-widget-maint-icon" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 9v4" /><path d="M12 17h.01" /><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /></svg>
        </span>
        <span className="dt-widget-maint-kicker">{announcement.active ? text.active : text.upcoming}</span>
        {announcement.active ? <i className="dt-widget-maint-pulse" aria-hidden="true" /> : null}
      </div>
      <strong className="dt-widget-maint-title">{announcement.title}</strong>
      {announcement.message ? <span className="dt-widget-maint-text">{announcement.message}</span> : null}
      <span className="dt-widget-maint-when">{when}</span>
    </div>
  );
}

export default function MaintenanceBanner({ language = 'en' }) {
  const announcement = useMaintenanceAnnouncement();
  const text = COPY[language === 'de' ? 'de' : 'en'];
  if (!announcement) return null;

  const locale = language === 'de' ? 'de-DE' : 'en-GB';
  const format = (value) => {
    try {
      return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
    } catch (_) {
      return value;
    }
  };

  return (
    <div className={`maintenance-banner maintenance-${announcement.severity || 'info'}`} role="status" aria-live="polite">
      <div className="maintenance-banner-main">
        <strong>{announcement.active ? text.active : text.upcoming}: {announcement.title}</strong>
        {announcement.message ? <span>{announcement.message}</span> : null}
      </div>
      <div className="maintenance-banner-time">
        <span>{text.starts}: {format(announcement.startsAt)}</span>
        <span>{text.ends}: {format(announcement.endsAt)}</span>
      </div>
    </div>
  );
}
