// @vitest-environment happy-dom
/** W429-16/17: the icon-only license row actions have names, and focus stays in the row after Revoke. */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ t: (key: string) => key }));
vi.mock('next-intl', () => ({ useTranslations: () => h.t, useLocale: () => 'en' }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
import IssuedLicensesSettings from '@/components/settings/IssuedLicensesSettings';
afterEach(() => { cleanup(); Reflect.deleteProperty(window, 'confirm'); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const row = { id: 'e1210000-0000-4000-a000-000000000002', product_id: 'product-id', email: 'buyer@example.com', order_id: 'pi_1', kid: 'key-id',
  issued_at: '2026-01-01T00:00:00Z', expires_at: null as string | null, revoked_at: null as string | null, revoked_by_dispute_id: null as string | null,
  issuance_source: 'purchase', license_domain: null, products: { name: 'Course', slug: 'course', license_tier: 'pro' } };

function stubServer() {
  const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'DELETE') { row.revoked_at = '2026-02-01T00:00:00Z'; return new Response(JSON.stringify({ revoked: true }), { status: 200 }); }
    return new Response(JSON.stringify({ licenses: [row], products: [], total: 1 }), { status: 200 });
  });
  vi.stubGlobal('fetch', fetch);
  Object.defineProperty(window, 'confirm', { configurable: true, writable: true, value: vi.fn(() => true) });
}

it('names every icon-only action by its accessible name', async () => {
  row.revoked_at = null; stubServer();
  render(createElement(IssuedLicensesSettings, { enabled: true }));
  expect(await screen.findByRole('button', { name: 'reveal' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'copy' })).toBeTruthy();
  const revoke = screen.getByRole('button', { name: 'revoke' });
  expect(revoke.getAttribute('aria-label')).toBe('revoke');
  expect(screen.getByRole('button', { name: 'reveal' }).getAttribute('aria-label')).toBe('reveal');
});

it('keeps focus in the row once Revoke removes its own button', async () => {
  row.revoked_at = null; stubServer();
  render(createElement(IssuedLicensesSettings, { enabled: true }));
  const revoke = await screen.findByRole('button', { name: 'revoke' });
  revoke.focus();
  fireEvent.click(revoke);
  await waitFor(() => expect(screen.queryByRole('button', { name: 'revoke' })).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'reveal' })));
});
