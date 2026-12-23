// The client address comes from the header the operator names in CLIENT_IP_HEADER. Without it: the LAST
// X-Forwarded-For hop (the one our own proxy appends), never the first (attacker-controlled), then
// X-Real-IP. See .env.example.

import { isIP } from 'node:net';
import { inPrefix, ipv6Bytes, NAT64_PREFIX } from '@/lib/security/ipv6';

export type HeadersLike = { get(name: string): string | null };

export function extractTrustedClientIp(headers: HeadersLike): string | null {
  if (process.env.TRUSTED_PROXY !== 'true') return null;

  const named = process.env.CLIENT_IP_HEADER?.trim().toLowerCase();
  const lastOf = (name: string) => headers.get(name)?.split(',').map((s) => s.trim()).filter(Boolean).pop();
  // A present X-Forwarded-For decides alone: a client can add its own X-Real-IP.
  const value = named ? lastOf(named) : lastOf('x-forwarded-for') ?? lastOf('x-real-ip');
  // Some proxies add the port: 1.2.3.4:5678, [2001:db8::1]:443.
  const address = value?.replace(/^\[(.*)\](:\d+)?$|^([\d.]+):\d+$/, (_, v6, _port, v4) => v6 ?? v4);

  return address && isIP(address) ? address : null;
}

/**
 * The address a request limit counts. One IPv6 subscriber usually holds a whole /64, so its addresses
 * count as one client; IPv4 (also written as ::ffff:…) stays as it is. A NAT64 address (64:ff9b::/96)
 * counts as the IPv4 address it carries.
 */
export function rateLimitSource(ip: string): string {
  if (!ip.includes(':') || /^(::|(0{1,4}:){5})ffff:/i.test(ip)) return ip;
  const bytes = ipv6Bytes(ip);
  if (bytes && inPrefix(bytes, NAT64_PREFIX, 96)) return bytes.slice(12).join('.');
  const [head, tail] = ip.split('%')[0].split('::');
  const groups = head ? head.split(':') : [];
  if (tail !== undefined) {
    const last = tail ? tail.split(':') : [];
    while (groups.length + last.length < 8) groups.push('0');
    groups.push(...last);
  }
  return `${groups.slice(0, 4).map((group) => group.toLowerCase().replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

export function getClientIp(request: Request): string {
  return extractTrustedClientIp(request.headers) ?? 'unknown';
}
