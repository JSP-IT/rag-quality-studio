// Outbound HTTP for the REST adapter and the judge: the SSRF guard at connect time, no redirects, a time limit for the
// whole exchange and a size limit for the response body. Responses are returned as text; callers treat them as
// untrusted input.
import http from 'node:http';
import https from 'node:https';
import { BlockedAddressError, checkUrl, guardedLookup, systemResolver, type NetworkPolicy, type Resolver } from '../security/ssrf.ts';
import { AdapterError } from './types.ts';

export interface HttpRequest {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
  maxBytes: number;
  signal?: AbortSignal;
}

export interface HttpResponse {
  status: number;
  contentType: string;
  body: string;
}

export type Transport = (request: HttpRequest) => Promise<HttpResponse>;

export function createTransport(policy: NetworkPolicy, resolver: Resolver = systemResolver): Transport {
  const lookup = guardedLookup(policy, resolver);
  return (request) =>
    new Promise<HttpResponse>((resolvePromise, reject) => {
      let url: URL;
      try {
        url = checkUrl(request.url, policy);
      } catch (err) {
        reject(new AdapterError('blocked_address', (err as Error).message));
        return;
      }
      if (request.signal?.aborted) {
        reject(new AdapterError('cancelled', 'The run was cancelled'));
        return;
      }
      const headers: Record<string, string> = { ...request.headers };
      if (request.body !== undefined) headers['content-length'] = String(Buffer.byteLength(request.body, 'utf8'));
      const mod = url.protocol === 'https:' ? https : http;
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        request.signal?.removeEventListener('abort', onAbort);
        fn();
      };
      const req = mod.request(url, { method: request.method, headers, lookup: lookup as never, agent: false }, (res) => {
        const declared = Number(res.headers['content-length'] ?? NaN);
        if (Number.isFinite(declared) && declared > request.maxBytes) {
          finish(() => reject(new AdapterError('too_large', `The response is larger than ${request.maxBytes} bytes`)));
          req.destroy();
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > request.maxBytes) {
            finish(() => reject(new AdapterError('too_large', `The response is larger than ${request.maxBytes} bytes`)));
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () =>
          finish(() =>
            resolvePromise({
              status: res.statusCode ?? 0,
              contentType: String(res.headers['content-type'] ?? ''),
              body: Buffer.concat(chunks).toString('utf8'),
            }),
          ),
        );
        res.on('error', (err) => finish(() => reject(new AdapterError('network', err.message))));
      });
      req.on('error', (err: Error & { code?: string }) =>
        finish(() =>
          reject(
            err instanceof BlockedAddressError || err.code === 'blocked_address'
              ? new AdapterError('blocked_address', err.message)
              : new AdapterError('network', `${err.code ?? 'error'}: ${err.message}`),
          ),
        ),
      );
      const timer = setTimeout(() => {
        finish(() => reject(new AdapterError('timeout', `No complete response within ${request.timeoutMs} ms`)));
        req.destroy();
      }, request.timeoutMs);
      const onAbort = () => {
        finish(() => reject(new AdapterError('cancelled', 'The run was cancelled')));
        req.destroy();
      };
      request.signal?.addEventListener('abort', onAbort);
      if (request.body !== undefined) req.write(request.body);
      req.end();
    });
}
