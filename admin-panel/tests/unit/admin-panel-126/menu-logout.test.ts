// @vitest-environment happy-dom
/** Logout in the storefront menu leaves the page only after the server has answered. */
import React, { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import SiteMenu from '@/components/SiteMenu';

const auth = vi.hoisted(() => ({ signOut: vi.fn(async () => {}) }));
vi.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u', email: 'buyer@example.com' }, loading: false, signOut: auth.signOut }) }));
vi.mock('@/components/providers/theme-provider', () => ({ useTheme: () => ({ theme: 'system', setTheme: vi.fn(), resolvedTheme: 'light', isLocked: true }) }));
beforeEach(() => { vi.stubGlobal('React', React); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('does not reload the page while the logout request is in flight', async () => {
  const reload = vi.fn();
  vi.spyOn(window.location, 'reload').mockImplementation(reload);
  render(createElement(SiteMenu));
  await act(async () => { fireEvent.click(screen.getAllByRole('button')[0]); });
  await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'logout' })); });
  expect(auth.signOut).toHaveBeenCalledOnce();
  expect(reload).not.toHaveBeenCalled();
});
