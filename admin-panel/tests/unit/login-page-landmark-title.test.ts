// @vitest-environment happy-dom

import { createElement } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LoginPage from '@/components/LoginPage';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams('error=magic_link_expired'),
}));
vi.mock('next-intl', async (importOriginal) => {
  const { createNextIntlMock } = await import('@/../tests/mocks/next-intl');
  return createNextIntlMock(await importOriginal<typeof import('next-intl')>());
});
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock('@/components/providers/config-provider', () => ({ useConfig: () => ({ demoMode: false, passwordLoginEnabled: false, oauthProviders: [] }) }));
vi.mock('@/components/SiteMenu', () => ({ default: () => null }));
vi.mock('@/components/LoginForm', () => ({ default: () => createElement('form', null, createElement('input', { id: 'email' })) }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const en = (await import('@/messages/en.json')).default;
  const pl = (await import('@/messages/pl.json')).default;
  return { getTranslations: async ({ locale, namespace }: { locale: 'en' | 'pl'; namespace: 'auth' }) =>
    createTranslator({ locale, messages: (locale === 'pl' ? pl : en)[namespace] }) };
});
vi.mock('@/lib/actions/shop-config', () => ({ getShopConfig: async () => ({ shop_name: 'Acme' }) }));

afterEach(cleanup);

describe('login page', () => {
  it('wraps the login content in exactly one main landmark', () => {
    const { container } = render(createElement(LoginPage, { shopName: 'Acme' }));
    const mains = container.querySelectorAll('main');
    expect(mains).toHaveLength(1);
    expect(mains[0].querySelector('#email')).not.toBeNull();
  });

  it('has a localized title with the shop name', async () => {
    const { generateMetadata } = await import('@/app/[locale]/login/page');
    expect((await generateMetadata({ params: Promise.resolve({ locale: 'pl' }) })).title).toBe('Logowanie – Acme');
    expect((await generateMetadata({ params: Promise.resolve({ locale: 'en' }) })).title).toBe('Sign in – Acme');
  });
});
