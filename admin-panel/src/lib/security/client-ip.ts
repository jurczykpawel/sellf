// Read trusted client IP from the LAST X-Forwarded-For hop (the one our own
// proxy appends), never the first (attacker-controlled). See .env.example.

export type HeadersLike = { get(name: string): string | null };

export function extractTrustedClientIp(headers: HeadersLike): string | null {
  if (process.env.TRUSTED_PROXY !== 'true') return null;

  const xff = headers.get('x-forwarded-for');
  if (xff) {
    const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
    const last = parts[parts.length - 1];
    if (last) return last;
  }

  const xRealIp = headers.get('x-real-ip')?.trim();
  if (xRealIp) return xRealIp;

  return null;
}

/**
 * The address a request limit counts. One IPv6 subscriber usually holds a whole /64, so its addresses
 * count as one client; IPv4 (also written as ::ffff:…) stays as it is.
 */
export function rateLimitSource(ip: string): string {
  if (!ip.includes(':') || /^(::|(0{1,4}:){5})ffff:/i.test(ip)) return ip;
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
