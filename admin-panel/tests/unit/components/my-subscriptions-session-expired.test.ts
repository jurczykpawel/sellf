// @vitest-environment happy-dom
/**
 * E1-B3: after signing out in another tab, cancelling a subscription in My purchases showed an English
 * "Unauthorized" toast. A 401 now raises the shared localized notice "Session expired — sign in again"
 * with a sign-in link (SessionExpiryNotice), instead of the server's text.
 * @see src/components/MySubscriptions.tsx
 * @see src/components/SessionExpiryNotice.tsx
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';
import MySubscriptions from '@/components/MySubscriptions';
import { toast } from 'sonner';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
const row = { id: 'sub-1', status: 'active', current_period_start: '2026-11-27T00:00:00Z', current_period_end: '2026-12-27T00:00:00Z',
  cancel_at_period_end: false, canceled_at: null, trial_end: null, stripe_subscription_id: 'sub_x',
  product: { id: 'p', name: 'Pro plan', slug: 'pro', currency: 'PLN', recurring_price: 30, billing_interval: 'month', billing_interval_count: 1 } };

it.each([['pl', 'Anuluj subskrypcję', 'Tak, anuluj'], ['en', 'Cancel subscription', 'Yes, cancel']] as const)('reports an expired session in %s instead of "Unauthorized"', async (locale, cancel, confirm) => {
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => init?.method === 'POST'
    ? Response.json({ error: 'Unauthorized' }, { status: 401 })
    : Response.json({ subscriptions: [row] })));
  const expired = vi.fn();
  window.addEventListener('sellf:session-expired', expired);
  try {
    await act(async () => { render(createElement(NextIntlClientProvider, { locale, messages: locale === 'pl' ? pl : en, timeZone: 'UTC' }, createElement(MySubscriptions))); });
    fireEvent.click(await screen.findByRole('button', { name: cancel }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: confirm })); });
    expect(expired).toHaveBeenCalledOnce();
    expect(toast.error).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener('sellf:session-expired', expired);
  }
});

it('reports an expired session when the list itself is refused', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'Unauthorized' }, { status: 401 })));
  const expired = vi.fn();
  window.addEventListener('sellf:session-expired', expired);
  try {
    await act(async () => { render(createElement(NextIntlClientProvider, { locale: 'pl', messages: pl, timeZone: 'UTC' }, createElement(MySubscriptions))); });
    expect(expired).toHaveBeenCalledOnce();
    expect(toast.error).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener('sellf:session-expired', expired);
  }
});

it.each([en, pl])('the shared notice has localized text', messages => {
  expect(messages.navigation.sessionExpired).toMatch(/sign in again|zaloguj się ponownie/);
});
