/**
 * 1.5.141: an edition asks the dashboards to read its menu again (e.g. a new count on a menu item).
 * Separate module so editions can import it without importing editions/index.jsx (which loads them).
 */
import { useEffect, useState } from 'react';

const listeners = new Set();

export function requestEditionRefresh() {
  listeners.forEach((listener) => { try { listener(); } catch (_) { /* ignore */ } });
}

export function useEditionRefresh() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const listener = () => setTick((value) => value + 1);
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);
  return tick;
}
