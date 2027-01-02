/** With buyer mails off the confirmation still reaches the mail, and nothing else does. */
import { describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ shop: 'Shop', otp: vi.fn(async (_input: any) => ({ error: null })) }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth/magic-link/buyer-email-policy', () => ({ readShopMailSettings: async () => ({ buyerEmails: false, shopName: mocks.shop }) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
  rpc: async () => ({ data: 'id', error: null }), auth: { signInWithOtp: mocks.otp },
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

describe('names the database accepts (500 characters, shop 200)', () => {
  const sent = async (shop: string, product: string) => {
    mocks.shop = shop;
    mocks.otp.mockClear();
    await deliverMagicLink({ email: 'a@example.com', redirectTo: 'https://shop.test/pl/p/x', shouldCreateUser: true,
      data: { purchase_product: product, delivery_consent: { at: 'now' } } as never });
    return mocks.otp.mock.calls[0][0].options.data;
  };
  it('shortens the shop in the subject as in the mail', async () => {
    const data = await sent('S'.repeat(300), 'P'.repeat(200));
    expect(data.purchase_product_subject).toBe(`${'P'.repeat(200)} (${'S'.repeat(200)})`);
  });
  it('leaves the shop out of a subject that would be too long', async () => {
    const data = await sent('S'.repeat(32), 'P'.repeat(484));
    expect(data.purchase_product_subject).toBe('P'.repeat(484));
    expect(data.purchase_product).toBe('P'.repeat(484));
  });
  it('shortens a list of products over the limit', async () => {
    const data = await sent('Shop', '😀'.repeat(700));
    for (const text of [data.purchase_product, data.purchase_product_subject]) expect(Array.from(text as string)).toHaveLength(500);
    expect(data.purchase_product.endsWith('…')).toBe(true);
  });
});
