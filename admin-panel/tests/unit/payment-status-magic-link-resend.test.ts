// @vitest-environment happy-dom
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MagicLinkStatus from '@/app/[locale]/p/[slug]/payment-status/components/MagicLinkStatus';
import { useMagicLink } from '@/app/[locale]/p/[slug]/payment-status/hooks/useMagicLink';

vi.mock('@/components/captcha/CaptchaWidget', () => ({ default: () => null }));
vi.mock('next-intl', () => ({ useLocale: () => 'pl', useTranslations: () => (key: string) => key }));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('payment status magic link retry', () => {
  it.each([[500, 'send_failed'], [429, 'rate_limited']] as const)('recovers after %i with a fresh captcha', async (status, code) => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status, json: async () => ({ code }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchMock);
    const reset = vi.fn();
    const { result, rerender } = renderHook(({ token }) => useMagicLink({
      paymentStatus: 'magic_link_sent', customerEmail: 'buyer@example.com', sessionId: 'cs_test',
      product: { id: 'p', name: 'Product', slug: 'product', description: '', icon: '', price: 10, currency: 'PLN' },
      termsAccepted: true, captchaToken: token, captchaReset: reset, showInteractiveWarning: false,
    }), { initialProps: { token: 'first' as string | null } });
    await act(async () => {});
    expect(result.current.error).toBe(code === 'rate_limited' ? 'paidLinkRateLimitError' : 'paidLinkSendError');
    expect(reset).toHaveBeenCalledOnce();
    rerender({ token: null });
    await act(async () => { await result.current.sendMagicLink(); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    rerender({ token: 'fresh' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    if (status === 429) {
      expect(result.current.retryCountdown).toBe(60);
      await act(async () => { await result.current.sendMagicLink(); });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      for (let second = 0; second < 60; second++) {
        await act(async () => { vi.advanceTimersByTime(1000); });
      }
    }
    await act(async () => { await result.current.sendMagicLink(); });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.current.sent).toBe(true);
    expect(result.current.error).toBeNull();
  });
});

it('offers retry with a countdown and disables sending until ready', () => {
  const send = vi.fn(async () => {});
  const props = {
    product: { id: 'p', name: 'Product', slug: 'product', description: '', icon: '', price: 10, currency: 'PLN' },
    customerEmail: 'buyer@example.com', magicLinkSent: true, termsAccepted: true,
    captchaToken: 'fresh', captchaError: null, captchaTimeout: false, showInteractiveWarning: false,
    magicLinkError: 'Zakup jest opłacony. Nie udało się wysłać linku logowania; spróbuj ponownie.', retryCountdown: 60, sending: false,
    onTermsAccept: vi.fn(), onCaptchaSuccess: vi.fn(), onCaptchaError: vi.fn(), onCaptchaTimeout: vi.fn(),
    onBeforeInteractive: vi.fn(), onAfterInteractive: vi.fn(), sendMagicLink: send,
  };
  const { rerender } = render(createElement(MagicLinkStatus, props));
  expect(screen.getByText(/Zakup jest opłacony/)).toBeTruthy();
  expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole('button').textContent).toBe('resendLinkCountdown');
  rerender(createElement(MagicLinkStatus, { ...props, retryCountdown: 0 }));
  fireEvent.click(screen.getByRole('button', { name: 'resendLoginLink' }));
  expect(send).toHaveBeenCalledOnce();
  rerender(createElement(MagicLinkStatus, { ...props, resendQueued: '18:30' }));
  expect(screen.getByText(/resendQueuedAt/)).toBeTruthy();
  expect(screen.queryByText(/Zakup jest opłacony/)).toBeNull();
  rerender(createElement(MagicLinkStatus, { ...props, magicLinkError: null, retryCountdown: 0 }));
  expect(screen.getByRole('button', { name: 'resendLoginLink' })).toBeTruthy();
  rerender(createElement(MagicLinkStatus, { ...props, retryCountdown: 0, captchaToken: '' }));
  expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true);
});

it('allows an explicit resend after success and cooldown without auto-sending again', async () => {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
  vi.stubGlobal('fetch', fetchMock);
  const { result } = renderHook(() => useMagicLink({
    paymentStatus: 'magic_link_sent', customerEmail: 'buyer@example.com', sessionId: 'cs_test',
    product: { id: 'p', name: 'Product', slug: 'product', price: 10, currency: 'PLN' },
    termsAccepted: true, captchaToken: 'fresh', captchaReset: vi.fn(), showInteractiveWarning: false,
  }));
  await act(async () => {});
  expect(result.current.sent).toBe(true);
  expect(result.current.retryCountdown).toBe(60);
  await act(async () => { await result.current.sendMagicLink(); });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  for (let second = 0; second < 60; second++) await act(async () => { vi.advanceTimersByTime(1000); });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await act(async () => { await result.current.sendMagicLink(); });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(result.current.retryCountdown).toBe(60);
});

it.each([
  [{ code: 'rate_limited', queued: true }, 'paidLinkQueued', 60],
  [{ code: 'rate_limited', queued: true, retryAfterSeconds: 3600 }, 'paidLinkQueuedAfterLimit', 3600],
] as const)('promises only the delivery time the queue can keep (%j, U3)', async (body, message, countdown) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 429, json: async () => body }));
  const { result } = renderHook(() => useMagicLink({
    paymentStatus: 'magic_link_sent', customerEmail: 'buyer@example.com', sessionId: 'cs_test',
    product: { id: 'p', name: 'Product', slug: 'product', price: 10, currency: 'PLN' },
    termsAccepted: true, captchaToken: 'fresh', captchaReset: vi.fn(), showInteractiveWarning: false,
  }));
  await act(async () => {});
  expect(result.current.error).toBe(message);
  expect(result.current.retryCountdown).toBe(countdown);
});

it('marks only the button resend as explicit; the automatic send is not (W343mr P1)', async () => {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
  vi.stubGlobal('fetch', fetchMock);
  const { result } = renderHook(() => useMagicLink({
    paymentStatus: 'magic_link_sent', customerEmail: 'buyer@example.com', sessionId: 'cs_test',
    product: { id: 'p', name: 'Product', slug: 'product', price: 10, currency: 'PLN' },
    termsAccepted: true, captchaToken: 'fresh', captchaReset: vi.fn(), showInteractiveWarning: false,
  }));
  await act(async () => {});
  expect(JSON.parse(fetchMock.mock.calls[0][1].body).resend).toBeUndefined();
  for (let second = 0; second < 60; second++) await act(async () => { vi.advanceTimersByTime(1000); });
  await act(async () => { await result.current.sendMagicLink(); });
  expect(JSON.parse(fetchMock.mock.calls[1][1].body).resend).toBe(true);
});

it('re-reads the payment when the link cannot be sent, so a refunded purchase shows as refunded (QA4 AF-S9)', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 502, json: async () => ({ code: 'send_failed' }) }));
  const onSendFailed = vi.fn();
  const { result } = renderHook(() => useMagicLink({
    paymentStatus: 'magic_link_sent', customerEmail: 'buyer@example.com', sessionId: 'cs_test',
    product: { id: 'p', name: 'Product', slug: 'product', price: 10, currency: 'PLN' },
    termsAccepted: true, captchaToken: 'fresh', captchaReset: vi.fn(), showInteractiveWarning: false, onSendFailed,
  }));
  await act(async () => {});
  expect(result.current.error).toBe('paidLinkSendError');
  expect(onSendFailed).toHaveBeenCalledOnce();
});

it('does not re-read the payment for a link parked in the queue', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 502, json: async () => ({ code: 'send_failed', queued: true }) }));
  const onSendFailed = vi.fn();
  renderHook(() => useMagicLink({
    paymentStatus: 'magic_link_sent', customerEmail: 'buyer@example.com', sessionId: 'cs_test',
    product: { id: 'p', name: 'Product', slug: 'product', price: 10, currency: 'PLN' },
    termsAccepted: true, captchaToken: 'fresh', captchaReset: vi.fn(), showInteractiveWarning: false, onSendFailed,
  }));
  await act(async () => {});
  expect(onSendFailed).not.toHaveBeenCalled();
});

// E3-B10: the page names the paid order instead of sending the buyer's address, and a link already
// delivered for this purchase is not sent again on every visit; the explicit resend still works.
describe('payment status link for a named order', () => {
  const product = { id: 'p', name: 'Product', slug: 'product', description: '', icon: '', price: 10, currency: 'PLN' };
  const bodies = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string));
  it('sends the first link automatically by order reference, without the address', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }); vi.stubGlobal('fetch', fetchMock);
    renderHook(() => useMagicLink({ paymentStatus: 'magic_link_sent', customerEmail: 'b***@example.com', sessionId: 'cs_test_abc', product, termsAccepted: true, captchaToken: 'token', captchaReset: vi.fn(), showInteractiveWarning: false, autoSend: true }));
    await act(async () => {});
    expect(bodies(fetchMock)).toEqual([expect.objectContaining({ flow: 'post_checkout', paymentRef: 'cs_test_abc', productSlug: 'product' })]);
    expect(bodies(fetchMock)[0]).not.toHaveProperty('email');
  });
  it('does not resend on a later visit, shows the link as sent and keeps the explicit resend', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }); vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useMagicLink({ paymentStatus: 'magic_link_sent', customerEmail: 'b***@example.com', paymentIntentId: 'pi_3abc', product, termsAccepted: true, captchaToken: 'token', captchaReset: vi.fn(), showInteractiveWarning: false, autoSend: false }));
    await act(async () => {});
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.sent).toBe(true);
    expect(result.current.sending).toBe(false);
    await act(async () => { await result.current.sendMagicLink(); });
    expect(bodies(fetchMock)).toEqual([expect.objectContaining({ paymentRef: 'pi_3abc', resend: true })]);
  });
  it('on a later visit a failed explicit resend still re-reads the payment', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 502, json: async () => ({ code: 'send_failed' }) }); vi.stubGlobal('fetch', fetchMock);
    const onSendFailed = vi.fn();
    const { result } = renderHook(() => useMagicLink({ paymentStatus: 'magic_link_sent', customerEmail: 'b***@example.com', paymentIntentId: 'pi_3abc', product, termsAccepted: true, captchaToken: 'token', captchaReset: vi.fn(), showInteractiveWarning: false, autoSend: false, onSendFailed }));
    await act(async () => {});
    expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => { await result.current.sendMagicLink(); });
    expect(bodies(fetchMock)).toEqual([expect.objectContaining({ paymentRef: 'pi_3abc', resend: true })]);
    expect(onSendFailed).toHaveBeenCalledOnce();
  });
});
