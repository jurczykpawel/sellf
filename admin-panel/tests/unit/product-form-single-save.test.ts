// @vitest-environment happy-dom
/**
 * One save at a time: a second submit while the first is still checking the waitlist webhook
 * (or still saving) is ignored, so a double click cannot send two saves.
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type React from 'react';
import { useProductForm } from '@/components/ProductFormModal/hooks/useProductForm';
import type { Product } from '@/types';

const mocks = vi.hoisted(() => ({ getCustom: vi.fn(), bundleRead: vi.fn(), getProductCategories: vi.fn(), getProductTags: vi.fn(), waitlistConfig: vi.fn() }));

vi.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }));
vi.mock('@/components/providers/config-provider', () => {
  const config = { trustedDownloadDomains: [] };
  return { useConfig: () => config };
});
vi.mock('@/lib/actions/categories', () => ({ getCategories: vi.fn().mockResolvedValue({ success: true, data: [] }), getProductCategories: mocks.getProductCategories }));
vi.mock('@/lib/actions/tags', () => ({ getTags: vi.fn().mockResolvedValue({ success: true, data: [] }), getProductTags: mocks.getProductTags }));
vi.mock('@/lib/api/dashboard-reads', () => ({
  readProductDefaults: vi.fn().mockResolvedValue({ default_currency: 'PLN', tax_rate: 0.23, omnibus_enabled: false, tax_mode: 'local', is_vat_exempt: false, vat_exempt_note: null }),
}));
vi.mock('@/lib/supabase/client', () => ({
  createClient: vi.fn().mockResolvedValue({
    rpc: mocks.waitlistConfig,
    from: () => ({ select: () => ({ eq: () => ({ order: mocks.bundleRead }) }) }),
  }),
}));
vi.mock('@/hooks/useProducts', () => ({ fetchAllProductsForDropdown: vi.fn().mockResolvedValue([]) }));
vi.mock('@/lib/api/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/api/client')>()), api: { getCustom: mocks.getCustom } }));
vi.mock('@/utils/themeUtils', () => ({ getIconEmoji: () => '🚀' }));

/** Stored product as GET /api/v1/products/:id returns it: categories and tags embedded. */
const stored = (extra: Partial<Product> = {}) => ({
  id: 'p1', name: 'Course', slug: 'course', description: 'About', price: 50, currency: 'PLN', vat_rate: 23,
  is_active: true, product_type: 'one_time', content_delivery_type: 'content', content_config: { content_items: [] },
  categories: [{ id: 'c1', name: 'Cat', slug: 'cat' }], tags: [{ id: 't1', name: 'Tag', slug: 'tag' }],
  ...extra,
}) as unknown as Product;

const submitEvent = { preventDefault: () => {} } as React.FormEvent;

beforeEach(() => {
  mocks.getProductCategories.mockImplementation(() => new Promise(() => {}));
  mocks.getProductTags.mockImplementation(() => new Promise(() => {}));
  mocks.getCustom.mockResolvedValue({ has_oto: false });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('sends one save for two submits made during the waitlist check', async () => {
  let openGate!: () => void;
  const gate = new Promise<void>(resolve => { openGate = resolve; });
  mocks.waitlistConfig.mockResolvedValueOnce({ data: { has_webhook: true, products_count: 0 }, error: null })
    .mockImplementation(async () => { await gate; return { data: { has_webhook: true, products_count: 0 }, error: null }; });
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  const product = stored({ enable_waitlist: true });
  const { result } = renderHook(() => useProductForm({ product, isOpen: true, onSubmit }));
  await act(async () => {});
  expect(result.current.storedDataState).toBe('ready');

  let first!: Promise<void>;
  let second!: Promise<void>;
  act(() => {
    first = result.current.handleSubmit(submitEvent);
    second = result.current.handleSubmit(submitEvent);
  });
  await act(async () => { openGate(); await first; await second; });
  expect(onSubmit).toHaveBeenCalledTimes(1);
});

it('accepts the next save once the previous one has finished', async () => {
  mocks.waitlistConfig.mockResolvedValue({ data: { has_webhook: true, products_count: 0 }, error: null });
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  const product = stored({ enable_waitlist: true });
  const { result } = renderHook(() => useProductForm({ product, isOpen: true, onSubmit }));
  await act(async () => {});
  await act(async () => { await result.current.handleSubmit(submitEvent); });
  await act(async () => { await result.current.handleSubmit(submitEvent); });
  expect(onSubmit).toHaveBeenCalledTimes(2);
});

it("saves stored materials without settings left over from another content type", async () => {
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  const item = { id: '1', type: 'markdown_text', title: 'Notes', order: 1, is_active: true,
    config: { markdown: 'Read me', autoplay: false, button_label: 'old', foo: 'bar' } };
  const product = stored({ content_config: { content_items: [item] } } as Partial<Product>);
  const { result } = renderHook(() => useProductForm({ product, isOpen: true, onSubmit }));
  await act(async () => {});
  await act(async () => { await result.current.handleSubmit(submitEvent); });
  expect(onSubmit.mock.calls[0][0].content_config.content_items[0].config).toEqual({ markdown: 'Read me', foo: 'bar' });
});
