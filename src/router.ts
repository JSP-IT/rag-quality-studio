// Hash-based routing (#/runs/abc), so the built client works from any path without server-side rewrite rules.
import { useSyncExternalStore } from 'react';

/** Which runs the page shows: all, those in progress, or those that failed their criteria and nobody has accepted. */
export type RunFilter = 'all' | 'running' | 'failed';

export type Route =
  | { page: 'home' }
  | { page: 'datasets' }
  | { page: 'dataset'; id: string }
  | { page: 'endpoints' }
  | { page: 'endpoint'; id: string | null }
  | { page: 'runs'; show: RunFilter }
  | { page: 'newRun'; datasetId: string | null }
  | { page: 'run'; id: string }
  | { page: 'compare'; baseline: string | null; candidate: string | null }
  | { page: 'people' }
  | { page: 'audit' }
  | { page: 'account' }
  | { page: 'settings' }
  | { page: 'notFound' };

export type Section = 'home' | 'datasets' | 'endpoints' | 'runs' | 'compare' | 'people' | 'audit' | 'account' | 'settings';

export function parseRoute(hash: string): Route {
  const raw = hash.replace(/^#\/?/, '');
  const [path = '', query = ''] = raw.split('?');
  const params = new URLSearchParams(query);
  const parts = path.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
  const [first, second] = parts;
  if (parts.length === 0) return { page: 'home' };
  if (first === 'datasets' && parts.length === 1) return { page: 'datasets' };
  if (first === 'datasets' && second && parts.length === 2) return { page: 'dataset', id: second };
  if (first === 'endpoints' && parts.length === 1) return { page: 'endpoints' };
  if (first === 'endpoints' && second && parts.length === 2) return { page: 'endpoint', id: second === 'new' ? null : second };
  if (first === 'runs' && parts.length === 1) {
    const show = params.get('show');
    return { page: 'runs', show: show === 'running' || show === 'failed' ? show : 'all' };
  }
  if (first === 'runs' && second === 'new' && parts.length === 2) return { page: 'newRun', datasetId: params.get('dataset') };
  if (first === 'runs' && second && parts.length === 2) return { page: 'run', id: second };
  if (first === 'compare' && parts.length === 1) return { page: 'compare', baseline: params.get('baseline'), candidate: params.get('candidate') };
  if (first === 'people' && parts.length === 1) return { page: 'people' };
  if (first === 'audit' && parts.length === 1) return { page: 'audit' };
  if (first === 'account' && parts.length === 1) return { page: 'account' };
  if (first === 'settings' && parts.length === 1) return { page: 'settings' };
  return { page: 'notFound' };
}

export function sectionOf(route: Route): Section | null {
  switch (route.page) {
    case 'home':
      return 'home';
    case 'datasets':
    case 'dataset':
      return 'datasets';
    case 'endpoints':
    case 'endpoint':
      return 'endpoints';
    case 'runs':
    case 'newRun':
    case 'run':
      return 'runs';
    case 'notFound':
      return null;
    default:
      return route.page;
  }
}

const e = encodeURIComponent;

export const paths = {
  home: () => '#/',
  datasets: () => '#/datasets',
  dataset: (id: string) => `#/datasets/${e(id)}`,
  endpoints: () => '#/endpoints',
  endpoint: (id: string | null) => `#/endpoints/${id ? e(id) : 'new'}`,
  runs: (show: RunFilter = 'all') => `#/runs${show === 'all' ? '' : `?show=${show}`}`,
  newRun: (datasetId?: string) => `#/runs/new${datasetId ? `?dataset=${e(datasetId)}` : ''}`,
  run: (id: string) => `#/runs/${e(id)}`,
  compare: (baseline?: string | null, candidate?: string | null) => {
    const p = new URLSearchParams();
    if (baseline) p.set('baseline', baseline);
    if (candidate) p.set('candidate', candidate);
    const s = p.toString();
    return `#/compare${s ? `?${s}` : ''}`;
  },
  people: () => '#/people',
  audit: () => '#/audit',
  account: () => '#/account',
  settings: () => '#/settings',
};

export function navigate(hash: string): void {
  window.location.hash = hash.slice(1);
}

function subscribe(listener: () => void): () => void {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}

export function useHash(): string {
  return useSyncExternalStore(subscribe, () => window.location.hash);
}
