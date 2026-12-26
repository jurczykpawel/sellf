// @vitest-environment happy-dom
/** `?open=` opens a product only; the API client keeps an id inside one path segment. */
import React, { createElement } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ProductsPageContent from '@/components/ProductsPageContent';

const mocks = vi.hoisted(() => ({ get: vi.fn(), toastError: vi.fn(), params: new URLSearchParams() }));
vi.mock('next-intl', async importOriginal => {
  const { createNextIntlMock } = await import('@/../tests/mocks/next-intl');
  return createNextIntlMock(await importOriginal<typeof import('next-intl')>());
});
vi.mock('next/navigation', () => ({ useSearchParams: () => mocks.params, useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: mocks.toastError, warning: vi.fn() } }));
vi.mock('@/lib/api/client', async importOriginal => ({ ...(await importOriginal<typeof import('@/lib/api/client')>()),
  api: { list: async () => ({ data: [], pagination: { has_more: false, next_cursor: null, total: 0 } }), get: mocks.get } }));
vi.mock('@/components/FilterBar', () => ({ default: () => null }));
vi.mock('@/components/ProductsTable', () => ({ default: () => null }));
vi.mock('@/components/ProductFormModal/wizard/ProductCreationWizard', () => ({ default: () => null }));

beforeEach(() => { vi.stubGlobal('React', React); mocks.get.mockReset().mockResolvedValue(null); mocks.toastError.mockReset(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const openLink = async (value: string) => {
  mocks.params = new URLSearchParams({ open: value });
  await act(async () => { render(createElement(ProductsPageContent)); });
};

it.each(['../webhooks/aaaaaaaa-0000-4000-a000-000000000001', '../../../auth/x', 'aaaaaaaa-0000-4000-a000-000000000001?x=1', 'abc'])
('reports "%s" as not found without reading it', async value => {
  await openLink(value);
  expect(mocks.get).not.toHaveBeenCalled();
  expect(mocks.toastError).toHaveBeenCalledWith('notFoundError');
});
it('reads the product of a UUID', async () => {
  await openLink('aaaaaaaa-0000-4000-a000-000000000001');
  expect(mocks.get).toHaveBeenCalledWith('products', 'aaaaaaaa-0000-4000-a000-000000000001');
});
it.each(['get', 'update', 'delete'] as const)('%s encodes the id', async method => {
  const { api } = await vi.importActual<typeof import('@/lib/api/client')>('@/lib/api/client');
  const fetch = vi.fn<(url: string) => Promise<Response>>(async () => new Response('{"data":{}}', { status: 200 }));
  vi.stubGlobal('fetch', fetch);
  await (method === 'update' ? api.update('products', '../a?b', {}) : api[method]('products', '../a?b'));
  expect(fetch.mock.calls[0][0]).toBe('/api/v1/products/..%2Fa%3Fb');
});
