import { beforeEach, expect, it, vi } from 'vitest';
import { getAccessRenewalOffer } from '@/lib/access/renewal';

const { getUser, rpc } = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: () => ({ auth: { getUser } }) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc }) }));

const product = crypto.randomUUID();
const user = { id: crypto.randomUUID(), email_confirmed_at: '2026-01-01T00:00:00Z' };

beforeEach(() => {
  vi.resetAllMocks();
  getUser.mockResolvedValue({ data: { user } });
});

it.each([null, { id: user.id }])('requires a confirmed session', async account => {
  getUser.mockResolvedValue({ data: { user: account } });
  expect(await getAccessRenewalOffer(product)).toEqual({ reason: 'unauthenticated' });
  expect(rpc).not.toHaveBeenCalled();
});

it('quotes only for the session account', async () => {
  const offer = { access_id: crypto.randomUUID(), access_version: 7, duration_days: 14, unit_price: 49, currency: 'PLN' };
  rpc.mockResolvedValue({ data: offer });
  expect(await getAccessRenewalOffer(product)).toEqual(offer);
  expect(rpc).toHaveBeenCalledWith('access_renewal_offer', { p_product_id: product, p_user_id: user.id });
});

it('distinguishes refusals from failed reads', async () => {
  rpc.mockResolvedValueOnce({ data: { reason: 'active' } }).mockResolvedValueOnce({ error: { code: 'timeout' } })
    .mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValueOnce({ data: { unit_price: 0 } });
  expect(await getAccessRenewalOffer(product)).toEqual({ reason: 'active' });
  for (let i = 0; i < 3; i++) expect(await getAccessRenewalOffer(product)).toEqual({ reason: 'read_error' });
});

it.each(['free_available', 'payment_pending'])('passes the %s refusal through', async reason => {
  rpc.mockResolvedValue({ data: { reason } });
  expect(await getAccessRenewalOffer(product)).toEqual({ reason });
});
