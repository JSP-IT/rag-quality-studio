// An address of an endpoint or of a language model may hold a key in its query string or before the @, although credentials
// belong in the stored credential. So only administrators, who can also change the address, see those parts.
import type { Endpoint, Judge, Run, RunEndpointSnapshot } from './types.ts';

/** The address without the query string, the fragment and the user part. */
export function addressWithoutKeys(url: string): string {
  return url.replace(/[?#].*$/s, '').replace(/^([a-z]+:\/\/)[^/]*@/i, '$1');
}

function snapshotWithoutKeys<T extends Endpoint | RunEndpointSnapshot>(e: T): T {
  const { rest } = e.settings;
  return rest ? { ...e, settings: { ...e.settings, rest: { ...rest, url: addressWithoutKeys(rest.url) } } } : e;
}

export const endpointWithoutKeys = (e: Endpoint): Endpoint => snapshotWithoutKeys(e);
export const judgeWithoutKeys = (j: Judge): Judge => ({ ...j, url: addressWithoutKeys(j.url) });
export const runWithoutKeys = (r: Run): Run => ({ ...r, endpoint: snapshotWithoutKeys(r.endpoint) });
