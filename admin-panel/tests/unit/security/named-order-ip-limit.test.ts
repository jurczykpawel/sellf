/** A request naming a paid order has its own higher limit per network, taken before captcha and Stripe. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const checkRateLimit = vi.hoisted(() => vi.fn<(action: string, max: number, minutes: number) => Promise<boolean>>(async () => true));
const verifyCaptchaToken = vi.hoisted(() => vi.fn(async () => ({ success: true })));
const resolvePaymentRefBuyer = vi.hoisted(() => vi.fn(async () => null));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit, getRateLimitIdentifier: async () => 'ip:203.0.113.7' }));
vi.mock('@/lib/captcha/verify', () => ({ verifyCaptchaToken }));
vi.mock('@/lib/auth/magic-link/payment-ref', () => ({ resolvePaymentRefBuyer }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }));

import { requestMagicLink } from '@/lib/auth/magic-link/request';

const NAMED = { paymentRef: 'cs_test_abc', captchaToken: 't', flow: 'post_checkout' as const, productSlug: 'course' };

beforeEach(() => { checkRateLimit.mockClear(); verifyCaptchaToken.mockClear(); resolvePaymentRefBuyer.mockClear(); });

describe('named-order link requests', () => {
  it('are refused past their network limit before any captcha or payment lookup', async () => {
    checkRateLimit.mockImplementation(async action => action !== 'magic_link_order_ip');
    expect(await requestMagicLink(NAMED)).toEqual({ ok: false, code: 'rate_limited' });
    expect(checkRateLimit).toHaveBeenCalledWith('magic_link_order_ip', 30, 15);
    expect(verifyCaptchaToken).not.toHaveBeenCalled();
    expect(resolvePaymentRefBuyer).not.toHaveBeenCalled();
  });

  it('do not take that limit when no order is named', async () => {
    checkRateLimit.mockImplementation(async () => false);
    await requestMagicLink({ email: 'a@b.com', captchaToken: 't', flow: 'login' });
    expect(checkRateLimit).not.toHaveBeenCalledWith('magic_link_order_ip', expect.anything(), expect.anything());
  });
});
