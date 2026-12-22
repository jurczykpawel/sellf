import { expect, it, vi } from 'vitest';
import { enrichBuyerWebhook } from '@/lib/webhooks/buyer-notifications';
it('delivers the current key with license.issued and license.updated, without changing the other license events @J20', async () => {
 const single = vi.fn(async () => ({ data: { license_key: 'signed.key', expires_at: '2028-01-01' }, error: null }));
 const q = { select: vi.fn(() => q), eq: vi.fn(() => q), single };
 const db = { from: vi.fn(() => q) };
 const data = { license: { id: 'license-1', expiresAt: '2027-01-01' }, customer: { email: 'buyer@example.com', locale: 'en' } };
 const current = { ...data, license: { ...data.license, expiresAt: '2028-01-01' }, licenseKey: 'signed.key' };
 expect(await enrichBuyerWebhook('license.issued', data, db as never)).toEqual(current);
 // An extended grant re-signs its key: the update carries the key that is valid now.
 expect(await enrichBuyerWebhook('license.updated', data, db as never)).toEqual(current);
 expect(await enrichBuyerWebhook('license.revoked', data, db as never)).toEqual(data);
 expect(single).toHaveBeenCalledTimes(2);
});
it('does not consume an issued notification without its delivery key', async () => {
 const q = { select: () => q, eq: () => q, single: async () => ({ data: null, error: {} }) };
 await expect(enrichBuyerWebhook('license.issued', { license: { id: 'l' } }, { from: () => q } as never)).rejects.toThrow();
});
