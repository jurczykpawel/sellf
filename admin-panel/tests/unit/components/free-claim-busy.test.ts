// @vitest-environment happy-dom
/**
 * E3-B11: on a slow connection the free claim gave no sign it was being sent. The submit button
 * stays disabled and announces aria-busy while the request runs and while the page moves on.
 *
 * @see src/app/[locale]/checkout/[slug]/components/FreeProductForm.tsx
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Product } from '@/types';
const mocks = vi.hoisted(() => ({ submit: vi.fn(), push: vi.fn(), user: null as null | { email: string } }));
vi.mock('next-intl', () => ({ useLocale: () => 'pl', useTranslations: () => (key: string) => key }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }), useSearchParams: () => new URLSearchParams() }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.user, isAdmin: false }) }));
vi.mock('@/components/providers/config-provider', () => ({ useConfig: () => ({ oauthProviders: [], siteUrl: 'http://localhost' }) }));
vi.mock('@/hooks/useTracking', () => ({ useTracking: () => ({ track: vi.fn(async () => {}) }) }));
vi.mock('@/hooks/useOto', () => ({ useOto: () => ({}) }));
vi.mock('@/hooks/useCheckoutRedirect', () => ({ useCheckoutRedirect: () => ({ hasAccess: false }) }));
vi.mock('@/hooks/useCaptcha', () => ({ useCaptcha: () => ({ token: 'solved', isLoading: false }) }));
vi.mock('@/components/captcha/CaptchaWidget', () => ({ default: () => null }));
vi.mock('@/app/[locale]/checkout/[slug]/components/ProductShowcase', () => ({ default: () => null }));
vi.mock('@/lib/auth/magic-link/submit', () => ({ submitMagicLink: mocks.submit, magicLinkRetryAt: () => '' }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import FreeProductForm from '@/app/[locale]/checkout/[slug]/components/FreeProductForm';
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); mocks.user = null; });
const product = { id: 'free', slug: 'free', currency: 'PLN' } as Product;
const submitButton = () => document.querySelector('button[type=submit]')!;

it('marks the guest claim busy while the link is being sent', async () => {
  let finish!: (value: unknown) => void;
  mocks.submit.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  render(createElement(FreeProductForm, { product, collectTermsOfService: false }));
  const status = screen.getByRole('status');
  expect(status.textContent).toBe('');
  fireEvent.change(screen.getByLabelText('emailAddress'), { target: { value: 'buyer@example.com' } });
  fireEvent.submit(submitButton().closest('form')!);
  await waitFor(() => expect(submitButton().getAttribute('aria-busy')).toBe('true'));
  expect(submitButton().hasAttribute('disabled')).toBe(true);
  await act(async () => { finish({ ok: true }); });
  expect(status.textContent).toBe('checkEmailForMagicLink');
  expect(submitButton().getAttribute('aria-busy')).toBe('false');
  expect(submitButton().hasAttribute('disabled')).toBe(false);
});

it('keeps a signed-in claim busy after access is granted, until the next page opens', async () => {
  mocks.user = { email: 'buyer@example.com' };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true })));
  render(createElement(FreeProductForm, { product, collectTermsOfService: false }));
  fireEvent.submit(submitButton().closest('form')!);
  await waitFor(() => expect(mocks.push).toHaveBeenCalledOnce());
  expect(submitButton().getAttribute('aria-busy')).toBe('true');
  expect(submitButton().hasAttribute('disabled')).toBe(true);
});

it('frees a signed-in claim the server refused', async () => {
  mocks.user = { email: 'buyer@example.com' };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'nope' }, { status: 500 })));
  render(createElement(FreeProductForm, { product, collectTermsOfService: false }));
  fireEvent.submit(submitButton().closest('form')!);
  await waitFor(() => expect(submitButton().getAttribute('aria-busy')).toBe('false'));
  expect(submitButton().hasAttribute('disabled')).toBe(false);
});
