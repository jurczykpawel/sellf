// @vitest-environment happy-dom
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import Default from '@/lib/checkout-templates/default';
import TipJar from '@/lib/checkout-templates/tip-jar';
import type { CheckoutTemplateProps } from '@/lib/checkout-templates/types';
import PaymentStatusLayout from '@/app/[locale]/p/[slug]/payment-status/components/PaymentStatusLayout';

vi.mock('next-intl', () => ({ useLocale: () => 'en' }));
vi.mock('@/components/checkout-templates/TipJarSidebar', () => ({ default: () => null }));
vi.mock('@/components/FloatingToolbar', () => ({ default: () => null }));
vi.mock('@/components/DemoCheckoutNotice', () => ({ DemoResetCountdown: () => null }));
vi.mock('@/components/SellfBranding', () => ({ default: () => null }));
vi.mock('@/components/WaitlistForm', () => ({ default: () => null }));
vi.mock('@/components/checkout-templates/OtoDeclineButton', () => ({ default: () => null }));
vi.mock('@/app/[locale]/checkout/[slug]/components/FreeProductForm', () => ({ default: () => null }));
vi.mock('@/app/[locale]/checkout/[slug]/components/PaidProductForm', () => ({ default: () => null }));
afterEach(cleanup);

const product = { id: crypto.randomUUID(), name: 'Course', slug: crypto.randomUUID(), price: 10, currency: 'PLN', icon: '', description: '' };
it.each([
  ['default', createElement(Default, { product } as CheckoutTemplateProps)],
  ['tip jar', createElement(TipJar, { product } as CheckoutTemplateProps)],
  ['payment status', createElement(PaymentStatusLayout, { product, children: 'Paid' })],
] as const)('links to the only main on %s', (_, page) => {
  render(page);
  const main = screen.getByRole('main');
  expect(main.id).toBe('main-content');
  expect(screen.getByRole('link', { name: 'Skip to content' }).getAttribute('href')).toBe('#' + main.id);
});
