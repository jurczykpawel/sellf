/** The country of a purchase is read from a header only where that header is set by the shop's own network. */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/actions/integrations', () => ({ getPublicIntegrationsConfig: async () => null }));

import { attributionRequestContext } from '@/lib/attribution/store';

const country = async (headers: Record<string, string>) => (await attributionRequestContext(new Headers(headers))).country;
afterEach(() => vi.unstubAllEnvs());

describe('buyer country', () => {
  it('comes from cf-ipcountry when the operator names the Cloudflare address header', async () => {
    vi.stubEnv('CLIENT_IP_HEADER', 'cf-connecting-ip');
    expect(await country({ 'cf-ipcountry': 'PL', 'x-vercel-ip-country': 'US' })).toBe('PL');
    expect(await country({ 'x-vercel-ip-country': 'US' })).toBeNull();
  });

  it('ignores cf-ipcountry when another address header is named', async () => {
    vi.stubEnv('CLIENT_IP_HEADER', 'x-nf-client-connection-ip');
    expect(await country({ 'cf-ipcountry': 'US' })).toBeNull();
  });

  it('is read as before without the variable', async () => {
    vi.stubEnv('CLIENT_IP_HEADER', '');
    expect(await country({ 'cf-ipcountry': 'PL' })).toBe('PL');
    expect(await country({ 'x-vercel-ip-country': 'DE' })).toBe('DE');
  });
});
