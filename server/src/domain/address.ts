// An address of an endpoint or of a language model may hold a key in its query string or before the @, and so may an extra
// request header, although credentials belong in the stored credential. So only administrators, who can also change them, see
// those parts of an address and the values of the headers.
import type { Endpoint, Judge, Run, RunEndpointSnapshot } from './types.ts';

/** Stands for the value of a header that is not shown. It is never saved as a value. */
export const HIDDEN = '•••';

/** The address without the query string, the fragment and the user part. */
export function addressWithoutKeys(url: string): string {
  return url.replace(/[?#].*$/s, '').replace(/^([a-z]+:\/\/)[^/]*@/i, '$1');
}

function snapshotWithoutKeys<T extends Endpoint | RunEndpointSnapshot>(e: T): T {
  const { rest } = e.settings;
  if (!rest) return e;
  const headers = Object.fromEntries(Object.keys(rest.headers).map((name) => [name, HIDDEN]));
  return { ...e, settings: { ...e.settings, rest: { ...rest, url: addressWithoutKeys(rest.url), headers } } };
}

export const endpointWithoutKeys = (e: Endpoint): Endpoint => snapshotWithoutKeys(e);
export const judgeWithoutKeys = (j: Judge): Judge => ({ ...j, url: addressWithoutKeys(j.url) });
export const runWithoutKeys = (r: Run): Run => ({ ...r, endpoint: snapshotWithoutKeys(r.endpoint) });
