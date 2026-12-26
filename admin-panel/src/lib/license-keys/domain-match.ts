/**
 * Which hosts a licensed domain covers. Server only: the Public Suffix List (with its private
 * section) is too large for the checkout, which imports domain.ts.
 */
import { parse } from 'tldts';
import { normalizeLicenseDomain } from '@/lib/license-keys/domain';

/** An ending many owners share (`com.pl`, `vercel.app`). `host` is a normalized license domain. */
export function isSharedDomainSuffix(host: string): boolean {
  return parse(host, { allowPrivateDomains: true, validateHostname: false }).publicSuffix === host;
}

/** Policy A: an apex binding includes the apex and all of its subdomains; a shared ending only itself. */
export function domainMatches(licensedDomain: unknown, instanceDomain: unknown): boolean {
  const licensed = normalizeLicenseDomain(licensedDomain);
  const instance = normalizeLicenseDomain(instanceDomain);
  if (!licensed || !instance) return false;
  return instance === licensed || (!isSharedDomainSuffix(licensed) && instance.endsWith(`.${licensed}`));
}
