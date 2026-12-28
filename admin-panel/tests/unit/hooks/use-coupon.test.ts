// @vitest-environment happy-dom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { calculatePricing } from '@/hooks/usePricing';
import { useCoupon } from '@/hooks/useCoupon';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${JSON.stringify(values)}` : key,
}));
const query = vi.hoisted(() => ({ value: '' }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(query.value) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn() } }));

const fetchMock = vi.fn();

beforeEach(() => {
  query.value = '';
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe('useCoupon rate limit', () => {
  it('shows a localised message with the wait time instead of the raw API text', async () => {
    fetchMock.mockResolvedValue({
      status: 429,
      json: async () => ({ error: 'rate_limited', retryAfterSeconds: 3600 }),
    });
    const { result } = renderHook(() => useCoupon({ productId: 'p1' }));

    await act(async () => { await result.current.handleVerifyCoupon('ABC'); });

    expect(result.current.couponError).toContain('couponRateLimited');
    expect(result.current.couponError).not.toContain('Too many requests');
    expect(result.current.couponError).toContain('"minutes":60');
  });
});

it.each(['', 'show_promo=true', 'coupon='])('keeps entry hidden for %s', value => {
  query.value = value;
  const { result } = renderHook(() => useCoupon({ productId: 'p1' }));
  expect(result.current.showCouponInput).toBe(false);
});
it('uses the actual code in the link to expose and prefill entry', () => {
  query.value = 'coupon=LINK10'; fetchMock.mockImplementation(() => new Promise(() => {}));
  const { result } = renderHook(() => useCoupon({ productId: 'p1' }));
  expect(result.current.showCouponInput).toBe(true);
  expect(result.current.couponCode).toBe('LINK10');
});

it('does not quote a discount when the selected checkout does not accept coupons', async () => {
  query.value = 'coupon=HALF'; fetchMock.mockImplementation(() => new Promise(() => {}));
  const { result } = renderHook(() => useCoupon({ productId: 'subscription', enabled: false }));
  await act(async () => { void result.current.handleVerifyCoupon('HALF'); });
  expect(fetchMock).not.toHaveBeenCalled();
  expect(result.current.appliedCoupon).toBeNull();
  expect(result.current.isVerifyingCoupon).toBe(false);
});

it('keeps the OTO scope when a previous email lookup finishes later', async () => {
  vi.useFakeTimers();
  const pending = Promise.withResolvers<unknown>();
  fetchMock.mockReturnValue(pending.promise);
  const { result } = renderHook(() => useCoupon({ productId: 'p1', email: 'buyer@example.com', isOtoMode: true }));
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  await act(async () => {
    result.current.applyOtoCoupon({ id: 'oto', code: 'OTO', discount_type: 'percentage', discount_value: 10, allowed_product_ids: ['p1'] }, 'OTO');
  });
  await act(async () => {
    pending.resolve({ json: async () => ({ found: true, code: 'OTO', discount_type: 'percentage', discount_value: 10, exclude_order_bumps: false }) });
  });
  const price = calculatePricing({ baseProductId: 'p1', productPrice: 100, productCurrency: 'USD', bumps: [{ id: 'bump', price: 20, selected: true }], coupon: result.current.appliedCoupon });
  expect(price.discountAmount).toBe(10);
  expect(price.totalPayable).toBe(110);
  vi.useRealTimers();
});
it('names an automatically applied coupon in its confirmation to the signed-in buyer', async () => {
  vi.useFakeTimers();
  fetchMock.mockResolvedValue({ json: async () => ({ found: true, code: 'BUYER10', discount_type: 'percentage', discount_value: 10 }) });
  renderHook(() => useCoupon({ productId: 'p1', email: 'buyer@example.com', signedIn: true }));
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(toast.success).toHaveBeenCalledWith('couponAutoApplied:{"code":"BUYER10"}');
  vi.useRealTimers();
});

describe('useCoupon automatic coupon', () => {
  const autoApplyCalls = () => fetchMock.mock.calls.filter(([url]) => url === '/api/coupons/auto-apply');

  it('never asks for an automatic coupon for a guest, whose typed address never selects one @J793', async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValue({ status: 200, json: async () => ({ found: false }) });
    renderHook(() => useCoupon({ productId: 'p1', email: 'typed@example.com', signedIn: false }));
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(autoApplyCalls()).toHaveLength(0);
  });

  it('asks once for the signed-in buyer @J793', async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValue({ status: 200, json: async () => ({ found: false }) });
    renderHook(() => useCoupon({ productId: 'p1', email: 'buyer@example.com', signedIn: true }));
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(autoApplyCalls()).toHaveLength(1);
  });
});

it('waits for the account before checking a link and localizes rejection', async () => {
  vi.useFakeTimers();
  query.value = 'coupon=USED';
  fetchMock.mockResolvedValue({ json: async () => ({ valid: false, error: 'Already used' }) });
  const { result, rerender } = renderHook((loading: boolean) => useCoupon({
    productId: 'p', authLoading: loading, signedIn: !loading, email: loading ? undefined : 'buyer@example.com',
  }), { initialProps: true });
  expect(fetchMock).not.toHaveBeenCalled();
  await act(async () => rerender(false));
  expect(JSON.parse(fetchMock.mock.calls[0][1].body).email).toBe('buyer@example.com');
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(result.current.couponError).toBe('linkCouponRejected');
  expect(result.current.appliedCoupon).toBeNull();
});
