// @vitest-environment happy-dom
/**
 * Saving a product writes its OTO offer with the values the seller entered:
 * a zero discount stays zero instead of falling back to the default.
 */
import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useProducts } from '@/hooks/useProducts';

const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), putCustom: vi.fn(), deleteCustom: vi.fn() }));
vi.mock('@/lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/client')>()),
  api: mocks,
}));

const oto = {
  oto_enabled: true, oto_product_id: 'p3', oto_discount_type: 'fixed', oto_discount_value: 0, oto_duration_minutes: 30,
  oto_downsell_product_id: null, oto_downsell_discount_type: null, oto_downsell_discount_value: null, oto_downsell_duration_minutes: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.create.mockResolvedValue({ id: 'p1' });
  mocks.update.mockResolvedValue({ id: 'p1' });
  mocks.putCustom.mockResolvedValue({});
});

it('keeps a zero OTO discount when updating a product', async () => {
  const { result } = renderHook(() => useProducts());
  await act(async () => { await result.current.updateProduct('p1', { name: 'Course', price: 10, ...oto }); });
  expect(mocks.putCustom).toHaveBeenCalledWith('products/p1/oto', expect.objectContaining({ discount_type: 'fixed', discount_value: 0, duration_minutes: 30 }));
});

it('keeps a zero OTO discount when creating a product', async () => {
  const { result } = renderHook(() => useProducts());
  await act(async () => { await result.current.createProduct({ name: 'Course', price: 10, ...oto }); });
  expect(mocks.putCustom).toHaveBeenCalledWith('products/p1/oto', expect.objectContaining({ discount_value: 0 }));
});
