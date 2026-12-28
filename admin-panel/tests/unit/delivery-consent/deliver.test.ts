/** With buyer mails off the confirmation still reaches the mail, and nothing else does. */
import { describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ otp: vi.fn(async (_input: any) => ({ error: null })) }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth/magic-link/buyer-email-policy', () => ({ readBuyerEmailPolicy: async () => false }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
  rpc: async () => ({ data: 'id', error: null }), auth: { signInWithOtp: mocks.otp },
  from: () => ({ select: () => ({ single: async () => ({ data: { shop_name: 'Shop' } }) }) }),
}) }));
import { deliverMagicLink } from '@/lib/auth/magic-link/deliver';

describe('mail content with buyer mails off', () => {
  it('carries the consent and the product names', async () => {
    const delivery_consent = { at: 'now', items: [{ text: 'Od razu', products: 'TakeOS' }] } as never;
    await deliverMagicLink({ email: 'a@example.com', redirectTo: 'https://shop.test/auth/callback?redirect_to=%2Fpl%2Fp%2Fx', shouldCreateUser: true,
      data: { purchase_product: 'TakeOS', purchase_amount: '1', delivery_consent } });
    const data = mocks.otp.mock.calls[0][0].options.data;
    expect(data).toMatchObject({ delivery_consent, purchase_product: 'TakeOS', locale: 'pl' });
    expect(data.purchase_amount).toBeUndefined();
  });
});
