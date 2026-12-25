import { describe, expect, it } from 'vitest';
import { parseSecretKey } from '../src/config.ts';
import { bearerToken, SecretBox } from '../src/security/crypto.ts';
import { redact } from '../src/security/redact.ts';
import { assertAddressAllowed, checkUrl, classifyAddress, guardedLookup, parseAllowList, unmapIPv4, type NetworkPolicy } from '../src/security/ssrf.ts';

const closed: NetworkPolicy = { allowPrivateNetworks: false, allowList: { hosts: [], cidrs: [] } };
const open: NetworkPolicy = { allowPrivateNetworks: true, allowList: { hosts: [], cidrs: [] } };

describe('bearer token', () => {
  it('reads the token of the header', () => {
    expect(bearerToken('Bearer abc')).toBe('abc');
    expect(bearerToken('bearer   abc ')).toBe('abc');
    for (const other of [undefined, '', 'Bearer', 'Bearer ', 'Bearerabc', 'Basic abc']) expect(bearerToken(other)).toBe('');
  });
});

describe('SSRF guard', () => {
  it.each([
    ['127.0.0.1', 'loopback'],
    ['127.255.0.9', 'loopback'],
    ['::1', 'loopback'],
    ['10.1.2.3', 'private'],
    ['172.16.0.1', 'private'],
    ['172.31.255.255', 'private'],
    ['192.168.1.10', 'private'],
    ['100.64.0.1', 'private'],
    ['fd12:3456::1', 'private'],
    ['169.254.10.10', 'link_local'],
    ['fe80::1', 'link_local'],
    ['169.254.169.254', 'metadata'],
    ['fd00:ec2::254', 'metadata'],
    ['0.0.0.0', 'unspecified'],
    ['::', 'unspecified'],
    ['224.0.0.1', 'multicast'],
    ['255.255.255.255', 'reserved'],
    ['192.0.2.1', 'reserved'],
    ['::ffff:127.0.0.1', 'loopback'],
    ['::ffff:7f00:1', 'loopback'],
    ['::ffff:a9fe:a9fe', 'metadata'],
    ['8.8.8.8', 'public'],
    ['2606:4700::1111', 'public'],
    ['172.32.0.1', 'public'],
  ])('classifies %s as %s', (address, cls) => {
    expect(classifyAddress(address)).toBe(cls);
  });

  it('unmaps IPv4-mapped IPv6 addresses', () => {
    expect(unmapIPv4('::ffff:10.0.0.1')).toBe('10.0.0.1');
    expect(unmapIPv4('[::ffff:c0a8:0101]')).toBe('192.168.1.1');
    expect(unmapIPv4('8.8.8.8')).toBe('8.8.8.8');
  });

  it('refuses private, loopback, link-local and metadata addresses by default', () => {
    for (const a of ['127.0.0.1', '10.0.0.1', '169.254.0.1', '169.254.169.254', '::1']) {
      expect(() => assertAddressAllowed(a, 'rag.example.com', closed)).toThrow(/ALLOW_PRIVATE_NETWORKS/);
    }
    expect(() => assertAddressAllowed('93.184.216.34', 'rag.example.com', closed)).not.toThrow();
  });

  it('allows private networks and loopback with the setting, but never metadata or link-local', () => {
    expect(() => assertAddressAllowed('10.0.0.1', 'rag.internal', open)).not.toThrow();
    expect(() => assertAddressAllowed('127.0.0.1', 'localhost', open)).not.toThrow();
    expect(() => assertAddressAllowed('169.254.169.254', 'x', open)).toThrow();
    expect(() => assertAddressAllowed('169.254.1.1', 'x', open)).toThrow();
    expect(() => assertAddressAllowed('0.0.0.0', 'x', open)).toThrow(/never allowed/);
  });

  it('allows listed hosts and networks only', () => {
    const list = parseAllowList('rag.internal.example.com, *.search.example.org, 10.20.0.0/16, fd00::/8');
    expect(list.hosts).toEqual(['rag.internal.example.com', '*.search.example.org']);
    const policy = { allowPrivateNetworks: false, allowList: list };
    expect(() => assertAddressAllowed('10.9.9.9', 'rag.internal.example.com', policy)).not.toThrow();
    expect(() => assertAddressAllowed('10.9.9.9', 'eu.search.example.org', policy)).not.toThrow();
    expect(() => assertAddressAllowed('10.20.1.1', 'anything', policy)).not.toThrow();
    expect(() => assertAddressAllowed('10.21.1.1', 'anything', policy)).toThrow();
    // A listed host name never opens the metadata address.
    expect(() => assertAddressAllowed('169.254.169.254', 'rag.internal.example.com', policy)).toThrow();
    expect(() => parseAllowList('10.0.0.0/40')).toThrow();
    expect(() => parseAllowList('bad host!')).toThrow();
  });

  it('checks the URL: scheme, credentials and literal addresses', () => {
    expect(() => checkUrl('ftp://example.com/', closed)).toThrow(/http/);
    expect(() => checkUrl('file:///etc/passwd', closed)).toThrow();
    expect(() => checkUrl('https://user:pass@example.com/', closed)).toThrow(/credentials/i);
    expect(() => checkUrl('http://127.0.0.1:3312/', closed)).toThrow();
    expect(() => checkUrl('http://[::1]/', closed)).toThrow();
    expect(() => checkUrl('http://169.254.169.254/latest/meta-data', open)).toThrow();
    expect(checkUrl('https://rag.example.com/query', closed).hostname).toBe('rag.example.com');
  });

  it('checks every resolved address at connect time (DNS rebinding)', async () => {
    const lookup = guardedLookup(closed, async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.5', family: 4 },
    ]);
    const err = await new Promise<Error | null>((resolve) => lookup('rag.example.com', { all: true }, (e) => resolve(e)));
    expect(err?.message).toMatch(/10\.0\.0\.5/);
    const ok = guardedLookup(closed, async () => [{ address: '93.184.216.34', family: 4 }]);
    const addresses = await new Promise<unknown>((resolve) => ok('rag.example.com', { all: true }, (_e, a) => resolve(a)));
    expect(addresses).toEqual([{ address: '93.184.216.34', family: 4 }]);
  });
});

describe('credentials', () => {
  it('encrypts and decrypts bound to the record', () => {
    const box = new SecretBox(Buffer.alloc(32, 1));
    const stored = box.encrypt('sk-test-123456789', 'endpoints:a');
    expect(stored).not.toContain('sk-test');
    expect(box.decrypt(stored, 'endpoints:a')).toBe('sk-test-123456789');
    expect(() => box.decrypt(stored, 'endpoints:b')).toThrow();
    expect(() => new SecretBox(Buffer.alloc(32, 2)).decrypt(stored, 'endpoints:a')).toThrow();
  });

  it('reads SECRET_KEY as base64 or hex of 32 bytes', () => {
    expect(parseSecretKey(Buffer.alloc(32, 3).toString('base64'))?.length).toBe(32);
    expect(parseSecretKey('ab'.repeat(32))?.length).toBe(32);
    expect(parseSecretKey('too-short')).toBeNull();
  });

  it('redacts credentials from log texts', () => {
    expect(redact('failed with Bearer abcdef123456', [])).toBe('failed with Bearer [redacted]');
    expect(redact('url?api_key=supersecret&x=1')).toBe('url?api_key=[redacted]&x=1');
    expect(redact('{"password": "hunter22"}')).toBe('{"password": "[redacted]"}');
    expect(redact('key sk-abcdefghijkl leaked')).toBe('key [redacted] leaked');
    expect(redact('the value my-own-secret appears', ['my-own-secret'])).toBe('the value [redacted] appears');
  });
});
