// @vitest-environment happy-dom
import { createElement } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import MyProductsPage from '@/app/[locale]/my-products/page';
import pl from '@/messages/pl.json';
import en from '@/messages/en.json';

const mocks = vi.hoisted(() => ({ expired: vi.fn(async (): Promise<unknown[] | null> => []), localizations: vi.fn(), discover: null as unknown[] | null }));
vi.mock('@/lib/actions/expired-access', () => ({ getExpiredAccess: mocks.expired }));
vi.mock('@/lib/actions/product-localization', () => ({ getProductLocalizations: mocks.localizations }));
const user = { id: 'u1', email: 'a@b.pl' };
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user, loading: false }) }));
// The shared layout owns the page's single <main> landmark.
vi.mock('@/components/DashboardLayout', () => ({ default: ({ children }: { children: unknown }) => createElement('main', null, children as never) }));
vi.mock('next/image', () => ({ default: ({ alt }: { alt: string }) => createElement('img', { alt }) }));

const base = { icon: '📦', price: 49, currency: 'PLN', is_active: true, is_featured: false, created_at: '2026-01-01T00:00:00Z' };
const owned = { ...base, id: 'p-owned', name: 'Owned canonical', slug: 'owned', description: 'Owned canonical text', image_url: 'https://example.com/a.png', archived_at: null as string | null };
const other = { ...base, id: 'p-other', name: 'Other canonical', slug: 'other', description: 'Other canonical text', image_url: null };
vi.mock('@/lib/supabase/client', () => ({
  createClient: async () => ({
    from: (table: string) => {
      const result = table === 'user_product_access'
        ? { data: [{ id: 'a1', access_granted_at: '2026-01-02T00:00:00Z', access_expires_at: null, product: owned, subscription: null }], error: null }
        : { data: mocks.discover ?? [other], error: null };
      const chain: Record<string, unknown> = { then: (resolve: (value: unknown) => void) => resolve(result) };
      for (const method of ['select', 'eq', 'neq', 'order']) chain[method] = () => chain;
      return chain;
    },
  }),
}));

afterEach(() => { cleanup(); vi.resetAllMocks(); mocks.discover = null; owned.is_active = true; owned.archived_at = null; });
const view = (locale: 'pl' | 'en') => createElement(NextIntlClientProvider, { locale, messages: locale === 'pl' ? pl : en }, createElement(MyProductsPage));

it('renders owned and available cards in the active locale with locale-preserving links and canonical fallback (GitHub #73)', async () => {
  mocks.localizations.mockResolvedValue({ 'p-owned': { name: 'Własny kurs', description: 'Opis własnego', imageAlt: 'Okładka własnego' }, 'p-other': { name: 'Inny kurs' } });
  render(view('pl'));
  await screen.findByText('Własny kurs');
  expect(mocks.localizations).toHaveBeenCalledWith(expect.arrayContaining(['p-owned', 'p-other']), 'pl');
  expect(screen.getByText('Opis własnego')).toBeTruthy();
  expect(screen.getByAltText('Okładka własnego')).toBeTruthy();
  expect(screen.getByText('Inny kurs')).toBeTruthy();
  expect(screen.getByText('Other canonical text')).toBeTruthy();
  expect(screen.queryByText('Owned canonical')).toBeNull();
  expect(screen.getAllByRole('link').map(link => link.getAttribute('href')).sort()).toEqual(['/pl/p/other', '/pl/p/owned']);
});

it('keeps canonical text and unprefixed links in the default locale when nothing is translated', async () => {
  mocks.localizations.mockResolvedValue({});
  render(view('en'));
  await waitFor(() => expect(screen.getByText('Owned canonical')).toBeTruthy());
  expect(screen.getAllByRole('link').map(link => link.getAttribute('href')).sort()).toEqual(['/p/other', '/p/owned']);
});

it('translates every card of a catalog larger than one server request (201 products)', async () => {
  mocks.discover = Array.from({ length: 201 }, (_, i) => ({ ...base, id: `p-${i}`, name: `Canonical ${i}`, slug: `s-${i}`, description: `Canonical text ${i}`, image_url: null }));
  // Same limit as the server action: more than 200 IDs in one call returns nothing.
  mocks.localizations.mockImplementation(async (ids: string[]) => ids.length > 200 ? {} : Object.fromEntries(ids.map(id => [id, { name: `Przetłumaczony ${id}` }])));
  render(view('pl'));
  await screen.findByText('Przetłumaczony p-0');
  expect(screen.getByText('Przetłumaczony p-199')).toBeTruthy();
  expect(screen.getByText('Przetłumaczony p-200')).toBeTruthy();
  expect(screen.queryByText('Canonical 0')).toBeNull();
  for (const [ids] of mocks.localizations.mock.calls) expect((ids as string[]).length).toBeLessThanOrEqual(200);
});

it('keeps a paused purchase visible without a link to unavailable content', async () => {
  mocks.localizations.mockResolvedValue({}); owned.is_active = false;
  render(view('pl'));
  await screen.findByText('Owned canonical');
  expect(screen.getByText('Sprzedawca wstrzymał dostęp do tego produktu. Twój zakup pozostaje zapisany.')).toBeTruthy();
  expect(screen.getAllByRole('link').some(link => link.getAttribute('href') === '/pl/p/owned')).toBe(false);
});
it('still opens archived content for its buyer', async () => {
  mocks.localizations.mockResolvedValue({}); owned.is_active = false; owned.archived_at = '2026-11-19T12:00:00Z';
  render(view('pl')); await screen.findByText('Owned canonical');
  expect(screen.getAllByRole('link').some(link => link.getAttribute('href') === '/pl/p/owned')).toBe(true);
});
it('leaves the single <main> landmark to the shared layout', async () => {
  mocks.localizations.mockResolvedValue({});
  render(view('pl')); await screen.findByText('Owned canonical');
  expect(document.querySelectorAll('main')).toHaveLength(1);
});

it.each(['unavailable', 'disconnected'])('keeps active purchases available when the expired list is %s', async failure => {
  if (failure === 'disconnected') mocks.expired.mockRejectedValue(new Error('Connection interrupted'));
  else mocks.expired.mockResolvedValue(null);
  mocks.localizations.mockResolvedValue({});
  render(view('pl'));
  await screen.findByText('Owned canonical');
  expect(screen.getByText(pl.accessRenewal.read_error)).toBeTruthy();
});

it('links the translated expired card once, outside discovery, with the local end time', async () => {
  const expires = '2026-03-08T01:23:00Z';
  mocks.expired.mockResolvedValue([{ id: other.id, slug: other.slug, name: 'Kurs po polsku', expires, reason: null,
    offer: { shown_unit_price: 49, shown_days: 1, currency: 'PLN', access_version: 2 } }]);
  mocks.localizations.mockResolvedValue({});
  render(view('pl'));
  await screen.findByText('Kurs po polsku');
  expect(screen.queryByText(other.name)).toBeNull();
  expect(screen.getByRole('link', { name: /Przedłuż na 1 dzień za 49/ }).getAttribute('href')).toBe('/pl/checkout/other/renew');
  expect(document.querySelector('time')?.textContent).toContain(new Date(expires).toLocaleString('pl', { dateStyle: 'long', timeStyle: 'short' }));
});
