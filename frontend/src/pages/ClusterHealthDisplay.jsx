import React, { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { displayApi, getErrorMessage } from '../services/api';
import ClusterHealthWidget from '../components/ClusterHealthWidget';
import { stageSize } from '../utils/dashboardStage';

// 1.5.51: Custom Dashboard view. /board (signed in administrator) or /board/<share key>
// (public, while sharing is on). /cluster-health stays as the old address.
export function DashboardStage({ config, clusters, system, now, error = '', children = null, cells = false }) {
  const size = stageSize(config);
  const columns = Number(config?.columns) || 8;
  const rows = Number(config?.rows) || 4;
  const clustersById = new Map((clusters || []).map((cluster) => [Number(cluster.id), cluster]));
  return (
    <div className="cd-stage" style={{ width: size.width, height: size.height }}>
      <div className="cd-stage-head">
        <div>
          <span className="cd-stage-kicker">UPC · Ultimate Private Cloud</span>
          <strong className="cd-stage-title">{config?.title || 'Custom Dashboard'}</strong>
        </div>
        <span className="cd-live"><i /> LIVE</span>
      </div>
      {error ? <div className="cd-error">{error}</div> : null}
      <div className="cd-grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}>
        {cells ? Array.from({ length: columns * rows }, (_, index) => (
          <div key={`cell-${index}`} className="cd-cell" style={{ gridColumn: `${(index % columns) + 1}`, gridRow: `${Math.floor(index / columns) + 1}` }} />
        )) : null}
        {children || (config?.widgets || []).map((widget) => (
          <article key={widget.id} className="cd-card" style={{ gridColumn: `${widget.x + 1} / span ${widget.w}`, gridRow: `${widget.y + 1} / span ${widget.h}` }}>
            <ClusterHealthWidget widget={widget} cluster={clustersById.get(Number(widget.clusterId))} system={system || {}} now={now} language={config?.language || 'en'} />
          </article>
        ))}
      </div>
    </div>
  );
}

export default function ClusterHealthDisplay() {
  const params = useParams();
  const shareKey = params.key || new URLSearchParams(window.location.search).get('key') || '';
  const [payload, setPayload] = useState(null);
  const [error, setError] = useState('');
  const [notShared, setNotShared] = useState(false);
  const [now, setNow] = useState(new Date());
  const [viewport, setViewport] = useState({ w: window.innerWidth, h: window.innerHeight });

  const load = async () => {
    try {
      const response = await displayApi.getClusterHealth(shareKey);
      setPayload(response.data || null);
      setError('');
      setNotShared(false);
    } catch (err) {
      if (err?.response?.status === 404) setNotShared(true);
      else setError(getErrorMessage(err, 'Dashboard unavailable'));
    }
  };

  useEffect(() => { load(); }, [shareKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const refreshSeconds = Number(payload?.config?.refreshSeconds || 10);
  useEffect(() => {
    const timer = window.setInterval(load, Math.max(5, refreshSeconds) * 1000);
    return () => window.clearInterval(timer);
  }, [refreshSeconds, shareKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    const update = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  useEffect(() => {
    if (payload?.config?.title) document.title = `${payload.config.title} · UPC`;
  }, [payload?.config?.title]);

  const config = payload?.config;
  const size = useMemo(() => stageSize(config || {}), [config]);

  if (notShared) {
    return <div className="cd-boot"><strong>Dashboard not shared</strong><span>This link is not active (any more).</span></div>;
  }
  if (!payload) {
    return <div className="cd-boot"><i /><strong>Custom Dashboard</strong>{error ? <span>{error}</span> : null}</div>;
  }
  if (config?.enabled === false) {
    return <div className="cd-boot"><strong>Dashboard switched off</strong></div>;
  }
  const scale = Math.min(viewport.w / size.width, viewport.h / size.height);
  return (
    <div className="cd-kiosk">
      <div className="cd-kiosk-stage" style={{ transform: `translate(-50%, -50%) scale(${scale})`, width: size.width, height: size.height }}>
        <DashboardStage config={config} clusters={payload.clusters} system={{ ...(payload.system || {}), tiles: payload.tiles || {} }} now={now} error={error} />
      </div>
    </div>
  );
}
