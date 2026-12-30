// @vitest-environment happy-dom
/**
 * Products page feedback in the panel language: a failed editor load, a refused save of an
 * archived bundle or product, and where focus and the URL end up when an editor opened from a
 * link (`?open=<id>`) closes.
 *
 * @see src/components/ProductsPageContent.tsx
 */
import React, { createElement } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';
import ProductsPageContent from '@/components/ProductsPageContent';
import { ApiError } from '@/lib/api/client';
import type { Product } from '@/types';

const mocks = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(), update: vi.fn(), putCustom: vi.fn(), toastError: vi.fn(), toastWarning: vi.fn(), toastSuccess: vi.fn(), params: new URLSearchParams(), listed: true }));

vi.mock('next/navigation', () => ({
  useSearchParams: () => mocks.params,
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError, warning: mocks.toastWarning } }));
vi.mock('@/lib/api/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/api/client')>()),
  api: { list: mocks.list, get: mocks.get, update: mocks.update, putCustom: mocks.putCustom, deleteCustom: async () => undefined },
}));
vi.mock('@/components/FilterBar', () => ({ default: () => null }));
vi.mock('@/components/ProductsTable', () => ({
  default: ({ products }: { products: Product[] }) => createElement('div', null,
    mocks.listed ? products.map(p => createElement('button', { key: p.id, id: `product-edit-${p.id}` }, `edit ${p.id}`)) : null),
}));
vi.mock('@/components/ProductFormModal/wizard/ProductCreationWizard', () => ({
  default: ({ product, onSubmit, onClose }: { product: Product | null; onSubmit: (data: unknown) => Promise<void>; onClose: () => void }) =>
    createElement('div', { role: 'dialog' },
      createElement('button', { onClick: onClose }, 'close'),
      createElement('button', { onClick: () => { void onSubmit({ ...product }).catch(() => {}); } }, 'save')),
}));

const ID = 'aaaaaaaa-0000-4000-a000-000000000001';
const product = { id: ID, name: 'Course', slug: 'course', price: 50 } as unknown as Product;
const page = { data: [product], pagination: { has_more: false, next_cursor: null, total: 1 } };
const messages = { en, pl } as const;
const show = (locale: 'en' | 'pl') => render(createElement(NextIntlClientProvider, { locale, messages: messages[locale] as never, onError: () => {} },
  createElement(ProductsPageContent)));

beforeEach(() => {
  vi.stubGlobal('React', React);
  mocks.params = new URLSearchParams();
  mocks.listed = true;
  mocks.list.mockResolvedValue(page);
  window.history.replaceState(null, '', '/pl/dashboard/products');
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it.each([
  ['pl', 'Nie udało się wczytać produktu. Spróbuj ponownie.'],
  ['en', 'Could not load the product. Try again.'],
] as const)('a product that cannot be loaded is reported in %s, not as a message key', async (locale, text) => {
  mocks.params = new URLSearchParams('open=00000000-0000-4000-8000-000000000000');
  mocks.get.mockRejectedValue(new ApiError('INTERNAL_ERROR', 'Database error', 500));
  show(locale);
  await act(async () => {});
  expect(mocks.toastError).toHaveBeenCalledWith(text);
});

it.each([
  ['pl', 'Nie znaleziono produktu (mógł zostać usunięty).'],
  ['en', 'Product not found (it may have been deleted).'],
] as const)('a link to a product that does not exist says so in %s instead of asking to try again', async (locale, text) => {
  mocks.params = new URLSearchParams('open=00000000-0000-4000-8000-000000000000');
  window.history.replaceState(null, '', '/pl/dashboard/products?open=00000000-0000-4000-8000-000000000000');
  mocks.get.mockRejectedValue(new ApiError('NOT_FOUND', 'Product not found', 404));
  show(locale);
  await act(async () => {});
  expect(mocks.toastError).toHaveBeenCalledWith(text);
  expect(window.location.search).toBe('');
});

it('a link with a malformed product id is reported as not found too', async () => {
  mocks.params = new URLSearchParams('open=not-a-uuid');
  mocks.get.mockRejectedValue(new ApiError('INVALID_INPUT', 'Invalid product ID format', 400));
  show('en');
  await act(async () => {});
  expect(mocks.toastError).toHaveBeenCalledWith('Product not found (it may have been deleted).');
});

it.each([
  ['pl', 'bundle_archived', 'Ten pakiet jest w archiwum. Przywróć go, zanim zmienisz jego skład.'],
  ['en', 'bundle_archived', 'This bundle is in the archive. Restore it before changing its contents.'],
  ['pl', 'product_archived', 'Ten produkt jest w archiwum. Przywróć go, zanim go aktywujesz.'],
  ['en', 'product_archived', 'This product is in the archive. Restore it before activating it.'],
  ['pl', 'sessions_reserved', 'Nie można usunąć terminu ani puli miejsc, na które są już rezerwacje.'],
  ['en', 'sessions_reserved', 'A date or seat tier with reservations cannot be removed.'],
] as const)('a refused save (%s, %s) is worded in the panel language', async (locale, code, text) => {
  mocks.get.mockResolvedValue(product);
  mocks.update.mockRejectedValue(new ApiError('CONFLICT', 'Restore it from the archive first', 409, { code: [code] }));
  mocks.params = new URLSearchParams(`open=${ID}`);
  const view = show(locale);
  await act(async () => {});
  await act(async () => { fireEvent.click(view.getByRole('button', { name: 'save' })); });
  expect(mocks.toastError).toHaveBeenCalledWith(text);
  expect(view.queryByRole('dialog')).not.toBeNull();
});

it('a save refused because of another tab stays long enough to read what to do', async () => {
  mocks.get.mockResolvedValue(product);
  mocks.update.mockRejectedValue(new ApiError('CONFLICT', 'Stale', 409, { reason: ['stale_product'] }));
  mocks.params = new URLSearchParams(`open=${ID}`);
  const view = show('pl');
  await act(async () => {});
  await act(async () => { fireEvent.click(view.getByRole('button', { name: 'save' })); });
  expect(mocks.toastError).toHaveBeenCalledWith(pl.admin.products.staleProductError, { duration: 20_000 });
});

it('closing an editor opened from a link removes ?open= from the URL and focuses that product row', async () => {
  mocks.get.mockResolvedValue(product);
  mocks.params = new URLSearchParams(`open=${ID}&page=2`);
  window.history.replaceState(null, '', `/pl/dashboard/products?open=${ID}&page=2`);
  const length = window.history.length;
  const view = show('pl');
  await act(async () => {});
  await act(async () => { fireEvent.click(view.getByRole('button', { name: 'close' })); });
  expect(view.queryByRole('dialog')).toBeNull();
  expect(window.location.pathname + window.location.search).toBe('/pl/dashboard/products?page=2');
  expect(window.history.length).toBe(length);
  expect(document.activeElement).toBe(document.getElementById(`product-edit-${ID}`));
});

it('when that product is not on the list, focus goes to the page heading', async () => {
  mocks.listed = false;
  mocks.get.mockResolvedValue(product);
  mocks.params = new URLSearchParams(`open=${ID}`);
  window.history.replaceState(null, '', `/pl/dashboard/products?open=${ID}`);
  const view = show('pl');
  await act(async () => {});
  await act(async () => { fireEvent.click(view.getByRole('button', { name: 'close' })); });
  expect(document.activeElement).toBe(view.getByRole('heading', { level: 1 }));
});

it('saving an editor opened from a link removes ?open= from the URL and focuses that product row', async () => {
  mocks.get.mockResolvedValue(product);
  mocks.update.mockResolvedValue(product);
  mocks.params = new URLSearchParams(`open=${ID}&page=2`);
  window.history.replaceState(null, '', `/pl/dashboard/products?open=${ID}&page=2`);
  const view = show('pl');
  await act(async () => {});
  await act(async () => { fireEvent.click(view.getByRole('button', { name: 'save' })); });
  expect(view.queryByRole('dialog')).toBeNull();
  expect(window.location.pathname + window.location.search).toBe('/pl/dashboard/products?page=2');
  expect(document.activeElement).toBe(document.getElementById(`product-edit-${ID}`));
});

it.each([
  ['pl', 'Popraw zaznaczone pola formularza.'],
  ['en', 'Fix the highlighted form fields.'],
] as const)('a slug another product uses points at the slug field (%s)', async (locale, text) => {
  mocks.get.mockResolvedValue(product);
  mocks.update.mockRejectedValue(new ApiError('ALREADY_EXISTS', 'A product with this slug already exists', 409, { slug: ['taken'] }));
  mocks.params = new URLSearchParams(`open=${ID}`);
  const view = show(locale);
  await act(async () => {});
  await act(async () => { fireEvent.click(view.getByRole('button', { name: 'save' })); });
  expect(mocks.toastError).toHaveBeenCalledWith(text);
});

it.each([
  ['pl', 'Zapisano produkt „Course”, ale jego kategorie, tagi lub oferta OTO nie zostały zapisane. Otwórz produkt i zapisz go ponownie.'],
  ['en', 'Saved “Course”, but its categories, tags or OTO offer were not saved. Open the product and save it again.'],
] as const)('a save with parts not written warns instead of reporting success (%s)', async (locale, text) => {
  mocks.get.mockResolvedValue(product);
  mocks.update.mockResolvedValue({ ...product, _warnings: ['failed to attach one or more tags'] });
  mocks.params = new URLSearchParams(`open=${ID}`);
  const view = show(locale);
  await act(async () => {});
  await act(async () => { fireEvent.click(view.getByRole('button', { name: 'save' })); });
  expect(mocks.toastWarning).toHaveBeenCalledWith(text);
  expect(mocks.toastSuccess).not.toHaveBeenCalled();
});

it('a one-time offer that could not be saved is reported too', async () => {
  // The editor stand-in submits the loaded product, here with an OTO offer turned on.
  mocks.get.mockResolvedValue({ ...product, oto_enabled: true, oto_product_id: 'p3' });
  mocks.update.mockResolvedValue(product);
  mocks.putCustom.mockRejectedValue(new ApiError('INTERNAL_ERROR', 'boom', 500));
  mocks.params = new URLSearchParams(`open=${ID}`);
  const view = show('en');
  await act(async () => {});
  await act(async () => { fireEvent.click(view.getByRole('button', { name: 'save' })); });
  expect(mocks.toastWarning).toHaveBeenCalledTimes(1);
  expect(mocks.toastSuccess).not.toHaveBeenCalled();
});
