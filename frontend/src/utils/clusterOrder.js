// 1.5.161: cluster choice on every page with a cluster selection. Lists run in alphabetical order
// (case and accents ignored, numbers by value), the preselected cluster is the first one that is set up
// for the page (isReady), without one simply the first in the alphabet.
const nameOf = (cluster) => String(cluster?.name ?? cluster?.clusterName ?? '');

export const byClusterName = (a, b) => nameOf(a).localeCompare(nameOf(b), undefined, { sensitivity: 'base', numeric: true });

export function sortClusters(list) {
  return Array.isArray(list) ? [...list].sort(byClusterName) : [];
}

export function defaultCluster(list, isReady = null, usable = null) {
  const sorted = sortClusters(list).filter((cluster) => (usable ? usable(cluster) : true));
  return (isReady ? sorted.find((cluster) => isReady(cluster)) : null) || sorted[0] || null;
}

export function defaultClusterId(list, isReady = null, key = 'id', usable = null) {
  const cluster = defaultCluster(list, isReady, usable);
  return cluster && cluster[key] != null ? String(cluster[key]) : '';
}
