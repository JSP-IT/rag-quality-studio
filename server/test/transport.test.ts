// The real HTTP transport against a local server on the port reserved for tests (55433).
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTransport } from '../src/adapters/transport.ts';

const PORT = 55433;
const BASE = `http://127.0.0.1:${PORT}`;
let server: http.Server;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/slow') return; // never answers
    if (req.url === '/big') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(`"${'x'.repeat(50_000)}"`);
      return;
    }
    if (req.url === '/stream') {
      // No Content-Length: the limit must apply while reading.
      res.writeHead(200, { 'content-type': 'application/json', 'transfer-encoding': 'chunked' });
      for (let i = 0; i < 20; i++) res.write('x'.repeat(5000));
      res.end();
      return;
    }
    if (req.url === '/redirect') {
      res.writeHead(302, { location: 'http://169.254.169.254/' });
      res.end();
      return;
    }
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ method: req.method, auth: req.headers.authorization ?? null, body }));
    });
  });
  await new Promise<void>((resolve) => server.listen(PORT, '127.0.0.1', resolve));
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const allowLoopback = createTransport({ allowPrivateNetworks: true, allowList: { hosts: [], cidrs: [] } });
const req = (path: string, over: Record<string, unknown> = {}) => ({ url: `${BASE}${path}`, method: 'POST' as const, headers: {}, body: '{"q":1}', timeoutMs: 2000, maxBytes: 10_000, ...over });

describe('HTTP transport', () => {
  it('refuses loopback addresses unless private networks are allowed', async () => {
    const closed = createTransport({ allowPrivateNetworks: false, allowList: { hosts: [], cidrs: [] } });
    await expect(closed(req('/echo'))).rejects.toMatchObject({ code: 'blocked_address' });
    // The host name is resolved and its address checked when connecting.
    await expect(closed(req('/echo', { url: `http://localhost:${PORT}/echo` }))).rejects.toMatchObject({ code: 'blocked_address' });
  });

  it('sends the request and returns the body when allowed', async () => {
    const res = await allowLoopback(req('/echo', { headers: { authorization: 'Bearer t' } }));
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ method: 'POST', auth: 'Bearer t', body: '{"q":1}' });
  });

  it('times out', async () => {
    const started = Date.now();
    await expect(allowLoopback(req('/slow', { timeoutMs: 300 }))).rejects.toMatchObject({ code: 'timeout' });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('limits the response size, by Content-Length and while reading', async () => {
    await expect(allowLoopback(req('/big'))).rejects.toMatchObject({ code: 'too_large' });
    await expect(allowLoopback(req('/stream'))).rejects.toMatchObject({ code: 'too_large' });
  });

  it('does not follow redirects', async () => {
    const res = await allowLoopback(req('/redirect'));
    expect(res.status).toBe(302);
  });

  it('stops when the run is cancelled', async () => {
    const controller = new AbortController();
    const pending = allowLoopback(req('/slow', { signal: controller.signal, timeoutMs: 5000 }));
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'cancelled' });
  });
});
