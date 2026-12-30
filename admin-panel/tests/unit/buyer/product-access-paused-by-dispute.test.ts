// @vitest-environment happy-dom
/** A buyer whose access a payment dispute paused is told so, without an offer to buy again;
 * a buyer whose access ended is offered the product in a frame that matches the good news (PL/EN).
 * @see src/app/[locale]/p/[slug]/components/ProductExpiredState.tsx
 */
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import ProductExpiredState from '@/app/[locale]/p/[slug]/components/ProductExpiredState';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';
import type { ExpiredEntry } from '@/lib/access/expired';
import type { Product } from '@/types';

vi.mock('@/components/FloatingToolbar', () => ({ default: () => null }));
afterEach(cleanup);
const product = { id: 'p1', name: 'Course', slug: 'course', price: 49, currency: 'PLN', icon: '📦', product_type: 'one_time' } as unknown as Product;
const show = (locale: 'pl' | 'en', pausedByDispute: boolean, expired?: ExpiredEntry) => {
  const messages = locale === 'pl' ? pl : en;
  render(createElement(NextIntlClientProvider, { locale, messages, timeZone: 'UTC' }, createElement(ProductExpiredState, { product, pausedByDispute, expired })));
  return messages.productView;
};

it.each(['pl', 'en'] as const)('says access is paused until the payment dispute is resolved, with no purchase offer, in %s', locale => {
  const t = show(locale, true);
  expect(screen.getByRole('heading', { name: t.accessPausedByDispute })).toBeTruthy();
  expect(screen.getByText(t.accessPausedByDisputeMessage)).toBeTruthy();
  expect(screen.queryByText(t.accessExpired)).toBeNull();
  expect(screen.queryByText(t.canPurchaseAgain)).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
});

it.each(['pl', 'en'] as const)('shows an ended access with the repurchase offer in a non-alarming frame in %s', locale => {
  const t = show(locale, false);
  expect(screen.getByRole('heading', { name: t.accessExpired })).toBeTruthy();
  const offer = screen.getByText(t.canPurchaseAgain).parentElement!;
  expect(offer.className).not.toMatch(/danger/);
  expect(screen.getByRole('link').getAttribute('href')).toBe(`/${locale}/checkout/course`);
});

it.each(['no_source', 'read_error', 'unavailable', 'active', 'no_access'] as const)(
  'keeps the ordinary purchase button for %s on the product page', reason => {
    const t = show('pl', false, {
      id: product.id, name: product.name, slug: product.slug, reason,
      expires: '2021-01-20T10:00:00Z', offer: null, closed: false, net: false,
    });
    expect(screen.getByText(t.canPurchaseAgain)).toBeTruthy();
    expect(screen.getByRole('link', { name: /Kup ponownie/ }).getAttribute('href')).toBe('/pl/checkout/course');
  },
);
