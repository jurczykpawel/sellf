/**
 * Shared private-IP classifier used by URL validators and outbound HTTP agents.
 * Returns true for any address that should be unreachable from outbound webhooks.
 */

import { inPrefix, ipv6Bytes, NAT64_PREFIX } from './ipv6';

const IPV4_REGEX = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function isPrivateIPv4(address: string): boolean {
  const match = address.match(IPV4_REGEX);
  if (!match) return false;

  const [, a, b, c, d] = match.map(Number);
  if ([a, b, c, d].some((octet) => octet < 0 || octet > 255 || Number.isNaN(octet))) {
    return false;
  }

  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT / Tailscale (RFC 6598)
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;

  return false;
}

// Ranges that are never a public destination: ::/96, 64:ff9b:1::/48, fc00::/7, fe80::/10, fec0::/10, ff00::/8.
const BLOCKED_IPV6: Array<[number[], number]> = [
  [[], 96], [[0, 0x64, 0xff, 0x9b, 0, 1], 48], [[0xfc], 7], [[0xfe, 0x80], 10], [[0xfe, 0xc0], 10], [[0xff], 8],
];
// Ranges that carry an IPv4 address, which then decides: ::ffff:0:0/96, 64:ff9b::/96, 2002::/16.
const EMBEDDED_IPV4: Array<[number[], number, number]> = [
  [[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff], 96, 12], [NAT64_PREFIX, 96, 12], [[0x20, 0x02], 16, 2],
];

/** An address with a colon that is not a valid IPv6 address is refused. */
function isPrivateIPv6(address: string): boolean {
  const bytes = ipv6Bytes(address);
  if (!bytes) return true;
  if (BLOCKED_IPV6.some(([prefix, bits]) => inPrefix(bytes, prefix, bits))) return true;
  const embedded = EMBEDDED_IPV4.find(([prefix, bits]) => inPrefix(bytes, prefix, bits));
  return !!embedded && isPrivateIPv4(bytes.slice(embedded[2], embedded[2] + 4).join('.'));
}

/** True if the literal IP belongs to a private, loopback, link-local, or reserved range. */
export function isPrivateOrReservedIp(address: string): boolean {
  if (!address) return true;
  if (address.includes(':')) return isPrivateIPv6(address);
  return isPrivateIPv4(address);
}
