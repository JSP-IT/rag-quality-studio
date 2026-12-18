// Server-side request forgery guard for the configured RAG and judge endpoints. Addresses are checked when the
// connection is made, after name resolution (so a host name that later resolves to an internal address is caught too):
// loopback, private, link-local, cloud metadata and other special addresses are refused unless an administrator
// allows private networks (ALLOW_PRIVATE_NETWORKS) or lists the host or network (ENDPOINT_ALLOW_LIST).
import { BlockList, isIP } from 'node:net';
import { lookup as dnsLookup } from 'node:dns';

export type AddressClass = 'public' | 'private' | 'loopback' | 'link_local' | 'metadata' | 'unspecified' | 'multicast' | 'reserved';

export interface Cidr {
  address: string;
  prefix: number;
  family: 'ipv4' | 'ipv6';
}

export interface AllowList {
  /** Exact host names (lowercase), or "*.example.com" for every subdomain. */
  hosts: string[];
  cidrs: Cidr[];
}

export interface NetworkPolicy {
  allowPrivateNetworks: boolean;
  allowList: AllowList;
}

export class BlockedAddressError extends Error {
  readonly code = 'blocked_address';
  readonly addressClass: AddressClass | 'scheme' | 'credentials';

  constructor(message: string, addressClass: AddressClass | 'scheme' | 'credentials') {
    super(message);
    this.addressClass = addressClass;
  }
}

function list(entries: [string, number, 'ipv4' | 'ipv6'][]): BlockList {
  const b = new BlockList();
  for (const [address, prefix, family] of entries) b.addSubnet(address, prefix, family);
  return b;
}

// Checked in this order: the first list that contains the address gives its class.
const CLASSES: [AddressClass, BlockList][] = [
  ['metadata', list([['169.254.169.254', 32, 'ipv4'], ['100.100.100.200', 32, 'ipv4'], ['fd00:ec2::254', 128, 'ipv6']])],
  ['unspecified', list([['0.0.0.0', 8, 'ipv4'], ['::', 128, 'ipv6']])],
  ['loopback', list([['127.0.0.0', 8, 'ipv4'], ['::1', 128, 'ipv6']])],
  ['link_local', list([['169.254.0.0', 16, 'ipv4'], ['fe80::', 10, 'ipv6']])],
  [
    'private',
    list([
      ['10.0.0.0', 8, 'ipv4'],
      ['172.16.0.0', 12, 'ipv4'],
      ['192.168.0.0', 16, 'ipv4'],
      ['100.64.0.0', 10, 'ipv4'],
      ['fc00::', 7, 'ipv6'],
    ]),
  ],
  ['multicast', list([['224.0.0.0', 4, 'ipv4'], ['ff00::', 8, 'ipv6']])],
  [
    'reserved',
    list([
      ['192.0.0.0', 24, 'ipv4'],
      ['192.0.2.0', 24, 'ipv4'],
      ['198.18.0.0', 15, 'ipv4'],
      ['198.51.100.0', 24, 'ipv4'],
      ['203.0.113.0', 24, 'ipv4'],
      ['240.0.0.0', 4, 'ipv4'],
      ['::', 96, 'ipv6'],
      ['64:ff9b::', 96, 'ipv6'],
      ['64:ff9b:1::', 48, 'ipv6'],
      ['100::', 64, 'ipv6'],
      ['2001:db8::', 32, 'ipv6'],
      ['2002::', 16, 'ipv6'],
    ]),
  ],
];

/** An IPv4 address mapped into IPv6 (::ffff:127.0.0.1 or ::ffff:7f00:1) as its IPv4 address; anything else unchanged. */
export function unmapIPv4(address: string): string {
  const a = address.toLowerCase().replace(/^\[|\]$/g, '');
  if (isIP(a) !== 6) return a;
  let canonical: string;
  try {
    // The URL parser writes every spelling of an IPv6 address in one canonical, compressed form.
    canonical = new URL(`http://[${a}]/`).hostname.slice(1, -1);
  } catch {
    return a;
  }
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
  if (!hex) return canonical;
  const hi = parseInt(hex[1]!, 16);
  const lo = parseInt(hex[2]!, 16);
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
}

/** The class of an IP address; anything that is not an IP address counts as reserved. */
export function classifyAddress(address: string): AddressClass {
  const a = unmapIPv4(address);
  const version = isIP(a);
  if (version === 0) return 'reserved';
  const family = version === 4 ? 'ipv4' : 'ipv6';
  for (const [cls, blocks] of CLASSES) if (blocks.check(a, family)) return cls;
  return 'public';
}

/** Parses ENDPOINT_ALLOW_LIST: comma-separated host names, IP addresses and CIDR networks. */
export function parseAllowList(text: string): AllowList {
  const out: AllowList = { hosts: [], cidrs: [] };
  for (const raw of text.split(',')) {
    const entry = raw.trim().toLowerCase();
    if (!entry) continue;
    const [addr, prefixText] = entry.split('/');
    const version = isIP(addr ?? '');
    if (version) {
      const max = version === 4 ? 32 : 128;
      const prefix = prefixText === undefined ? max : Number(prefixText);
      if (!Number.isInteger(prefix) || prefix < 0 || prefix > max) throw new Error(`invalid network ${entry}`);
      out.cidrs.push({ address: addr!, prefix, family: version === 4 ? 'ipv4' : 'ipv6' });
    } else if (/^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(entry)) {
      out.hosts.push(entry);
    } else {
      throw new Error(`invalid host or network ${entry}`);
    }
  }
  return out;
}

function hostAllowed(hostname: string, hosts: string[]): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  return hosts.some((entry) => (entry.startsWith('*.') ? h.endsWith(entry.slice(1)) : h === entry));
}

function inCidrs(address: string, cidrs: Cidr[]): boolean {
  const a = unmapIPv4(address);
  const version = isIP(a);
  if (!version) return false;
  return cidrs.some((c) => {
    if ((c.family === 'ipv4') !== (version === 4)) return false;
    const b = new BlockList();
    b.addSubnet(c.address, c.prefix, c.family);
    return b.check(a, c.family);
  });
}

/** Throws BlockedAddressError unless the policy allows connecting to this address for this host name. */
export function assertAddressAllowed(address: string, hostname: string, policy: NetworkPolicy): void {
  const cls = classifyAddress(address);
  if (cls === 'public') return;
  if (cls === 'unspecified' || cls === 'multicast') {
    throw new BlockedAddressError(`The address ${address} (${cls}) is never allowed`, cls);
  }
  if (inCidrs(address, policy.allowList.cidrs)) return;
  if (cls !== 'metadata' && hostAllowed(hostname, policy.allowList.hosts)) return;
  if (policy.allowPrivateNetworks && (cls === 'private' || cls === 'loopback')) return;
  throw new BlockedAddressError(
    `The address ${address} of ${hostname} is ${cls.replace('_', '-')}; allow it with ALLOW_PRIVATE_NETWORKS or ENDPOINT_ALLOW_LIST`,
    cls,
  );
}

/** Checks an endpoint URL before anything is sent: http(s), no credentials in the URL, and an allowed literal IP. */
export function checkUrl(text: string, policy: NetworkPolicy): URL {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new BlockedAddressError('The address is not a valid URL', 'scheme');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new BlockedAddressError('Only http:// and https:// addresses are allowed', 'scheme');
  if (url.username || url.password) throw new BlockedAddressError('Put credentials in the stored credential, not in the URL', 'credentials');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) assertAddressAllowed(host, host, policy);
  return url;
}

type LookupAddress = { address: string; family: number };
export type Resolver = (hostname: string) => Promise<LookupAddress[]>;

export const systemResolver: Resolver = (hostname) =>
  new Promise((resolvePromise, reject) => {
    dnsLookup(hostname, { all: true, verbatim: true }, (err, addresses) => (err ? reject(err) : resolvePromise(addresses)));
  });

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/**
 * A `lookup` function for http.request and net.connect: resolves the name, refuses the connection when any of its
 * addresses is not allowed, and otherwise connects only to the checked addresses.
 */
export function guardedLookup(policy: NetworkPolicy, resolver: Resolver = systemResolver) {
  return (hostname: string, options: { all?: boolean; family?: number | string } | number, callback: LookupCallback): void => {
    const all = typeof options === 'object' && options.all === true;
    resolver(hostname)
      .then((addresses) => {
        if (addresses.length === 0) throw Object.assign(new Error(`${hostname} has no addresses`), { code: 'ENOTFOUND' });
        for (const a of addresses) assertAddressAllowed(a.address, hostname, policy);
        if (all) callback(null, addresses);
        else callback(null, addresses[0]!.address, addresses[0]!.family);
      })
      .catch((err: NodeJS.ErrnoException) => callback(err, all ? [] : '', 0));
  };
}
