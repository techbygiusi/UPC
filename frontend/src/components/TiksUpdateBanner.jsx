import React, { useCallback, useEffect, useState } from 'react';
import { adminApi } from '../services/api';
import '../styles/tiksUpdateBanner.css';

/**
 * 1.5.151: banner on the administrator overview while connected Tiks run an older version.
 * The button opens the cluster with the Tik updates (Admin › Clusters › cluster › Tiks).
 */
export default function TiksUpdateBanner({ language = 'en', onOpen }) {
  const de = language === 'de';
  const [data, setData] = useState(null);

  const load = useCallback(async () => {
    try {
      const response = await adminApi.getTiksUpdates();
      setData(response.data || null);
    } catch (_) { /* the overview stays usable without the banner */ }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 60000);
    return () => clearInterval(timer);
  }, [load]);

  const total = Number(data?.total || 0);
  const clusters = Array.isArray(data?.clusters) ? data.clusters : [];
  if (!total || !clusters.length) return null;

  const names = clusters.map((cluster) => (clusters.length > 1 ? `${cluster.nodes.join(', ')} (${cluster.name})` : cluster.nodes.join(', '))).join(' · ');
  const title = de
    ? `${total === 1 ? 'Ein Tik-Update ist' : `${total} Tik-Updates sind`} verfügbar`
    : `${total === 1 ? 'A Tik update is' : `${total} Tik updates are`} available`;
  const text = de
    ? `${total === 1 ? 'Dieser Node läuft' : 'Diese Nodes laufen'} noch nicht mit Tik ${data.latest}: ${names}`
    : `${total === 1 ? 'This node does' : 'These nodes do'} not run Tik ${data.latest} yet: ${names}`;

  return (
    <div className="nx-card tiks-update-banner" role="status" aria-live="polite">
      <span className="tiks-update-banner-dot" aria-hidden="true" />
      <div className="tiks-update-banner-main">
        <strong>{title}</strong>
        <span>{text}</span>
      </div>
      <button type="button" className="btn-secondary" onClick={() => onOpen?.(clusters[0].id)}>
        {de ? 'Zu den Tik-Updates' : 'Open Tik updates'}
      </button>
    </div>
  );
}
