// @vitest-environment happy-dom
/**
 * Payment status page: what the buyer reads about the login link timing.
 * - REG-rc5-A U2: past the daily address limit the resend button names the time it opens, not 48470 s.
 * - QA3-G U2 follow-up: a link parked while the purchase is still being stored is announced as
 *   coming within a minute, not as already sent.
 * @see src/app/[locale]/p/[slug]/payment-status/components/MagicLinkStatus.tsx
 * @see src/app/[locale]/p/[slug]/payment-status/hooks/useMagicLink.ts
 */
import { createElement } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MagicLinkStatus from '@/app/[locale]/p/[slug]/payment-status/components/MagicLinkStatus';
import { useMagicLink } from '@/app/[locale]/p/[slug]/payment-status/hooks/useMagicLink';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

vi.mock('@/components/captcha/CaptchaWidget', () => ({ default: () => null }));

const MESSAGES = { en, pl } as const;
const product = { id: 'p', name: 'Product', slug: 'product', description: '', icon: '', price: 10, currency: 'PLN' };
const statusProps = {
  product, customerEmail: 'buyer@example.com', magicLinkSent: true, termsAccepted: true,
  captchaToken: 'fresh', captchaError: null, captchaTimeout: false, showInteractiveWarning: false,
  magicLinkError: null as string | null, retryCountdown: 0, sending: false,
  onTermsAccept: vi.fn(), onCaptchaSuccess: vi.fn(), onCaptchaError: vi.fn(), onCaptchaTimeout: vi.fn(),
  onBeforeInteractive: vi.fn(), onAfterInteractive: vi.fn(), sendMagicLink: vi.fn(async () => {}),
};

function renderStatus(locale: 'en' | 'pl', props: Partial<typeof statusProps> & { linkDeferred?: boolean }) {
  return render(createElement(NextIntlClientProvider, { locale, messages: MESSAGES[locale], timeZone: 'UTC' },
    createElement(MagicLinkStatus, { ...statusProps, ...props })));
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-13T10:15:42Z')); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('resend button after the daily address limit (REG-rc5-A U2)', () => {
  it.each([
    ['pl', /^Wyślij ponownie po .*\d{1,2}:\d{2}/],
    ['en', /^Resend after .*\d{1,2}:\d{2}/],
  ] as const)('names the time, not the seconds (%s)', (locale, label) => {
    renderStatus(locale, { magicLinkError: 'limit', retryCountdown: 48470 });
    const button = screen.getByRole('button') as HTMLButtonElement;
    expect(button.textContent).toMatch(label);
    expect(button.textContent).not.toContain('48470');
    expect(button.disabled).toBe(true);
  });

  it.each([['pl', 'Wyślij ponownie za 45 s'], ['en', 'Resend in 45s']] as const)('keeps a short wait in seconds (%s)', (locale, label) => {
    renderStatus(locale, { retryCountdown: 45 });
    expect(screen.getByRole('button').textContent).toBe(label);
  });
});

describe('link parked until the purchase is stored (QA3-G U2 follow-up)', () => {
  it('the hook reports the deferred link as such', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, deferred: true }) }));
    const { result } = renderHook(() => useMagicLink({
      paymentStatus: 'magic_link_sent', customerEmail: 'buyer@example.com', sessionId: 'cs_test', product,
      termsAccepted: true, captchaToken: 'fresh', captchaReset: vi.fn(), showInteractiveWarning: false,
    }), { wrapper: ({ children }) => createElement(NextIntlClientProvider, { locale: 'pl', messages: pl }, children) });
    await act(async () => {});
    expect(result.current.sent).toBe(true);
    expect(result.current.deferred).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it.each([
    ['pl', 'Zakup opłacony', 'w ciągu minuty'],
    ['en', 'Purchase paid', 'within a minute'],
  ] as const)('the page says the link follows within a minute (%s)', (locale, heading, body) => {
    renderStatus(locale, { linkDeferred: true });
    expect(screen.getByRole('heading', { level: 3, name: new RegExp(heading) })).toBeTruthy();
    expect(document.body.textContent).toContain(body);
    expect(document.body.textContent).not.toContain(MESSAGES[locale].paymentStatus.magicLinkSent);
  });

  it('a sent link still reads as sent', () => {
    renderStatus('pl', {});
    expect(document.body.textContent).toContain(pl.paymentStatus.magicLinkSent);
  });
});
