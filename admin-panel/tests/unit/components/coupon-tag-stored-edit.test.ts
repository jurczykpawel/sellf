// @vitest-environment happy-dom
/**
 * Coupon and tag forms start from the record read by id, not the list row (which can predate
 * the last save), and a record that cannot be read opens no form.
 * @see src/hooks/useStoredRecord.ts
 */
import React, { createElement } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CouponsPageContent from '@/components/CouponsPageContent';
import TagsPageContent from '@/components/TagsPageContent';

const mocks = vi.hoisted(() => ({ couponModal: vi.fn(), fetchPage: vi.fn(), get: vi.fn(), toastError: vi.fn() }));

vi.mock('next-intl', async (importOriginal) => {
  const { createNextIntlMock } = await import('@/../tests/mocks/next-intl');
  return createNextIntlMock(await importOriginal<typeof import('next-intl')>());
});
vi.mock('@/lib/coupons/fetch-coupons-page', () => ({ fetchCouponsPage: mocks.fetchPage }));
vi.mock('@/hooks/useProducts', () => ({ fetchAllProductsForDropdown: async () => [] }));
vi.mock('@/lib/api/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/api/client')>()),
  api: { get: mocks.get, listAll: async () => ({ data: [], truncated: false }), getCustom: async () => ({}) },
}));
vi.mock('@/lib/actions/tags', () => ({ deleteTag: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: mocks.toastError, warning: vi.fn() } }));
vi.mock('@/components/CouponFormModal', () => ({
  default: (props: { editingCoupon: { name: string } | null; returnFocusTo?: HTMLElement | null }) => {
    mocks.couponModal(props);
    return createElement('div', { role: 'dialog' }, props.editingCoupon?.name ?? 'new');
  },
}));
vi.mock('@/components/TagFormModal', () => ({
  default: ({ isOpen, tag }: { isOpen: boolean; tag: { name: string } | null }) => isOpen ? createElement('div', { role: 'dialog' }, tag?.name ?? 'new') : null,
}));

const coupon = (name: string) => ({ id: 'c1', code: 'SAVE10', name, discount_type: 'percentage', discount_value: 10, is_active: true, current_usage_count: 0, created_at: '2026-12-01T10:00:00Z' });
const tag = (name: string) => ({ id: 't1', name, slug: 'news', created_at: '2026-12-01T10:00:00Z' });

beforeEach(() => { vi.stubGlobal('React', React); });
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); });

it('coupons: the form starts from the stored coupon, not the list row', async () => {
  mocks.fetchPage.mockResolvedValue({ coupons: [coupon('Row copy')], nextCursor: null, hasMore: false });
  mocks.get.mockResolvedValue(coupon('Stored'));
  const view = render(createElement(CouponsPageContent));
  await act(async () => {});
  await act(async () => { fireEvent.click(view.getByRole('button', { name: 'editNamed' })); });
  expect(mocks.get).toHaveBeenCalledWith('coupons', 'c1');
  expect(view.getByRole('dialog').textContent).toBe('Stored');
});

it('coupons: the edit form returns focus to the row button that opened it', async () => {
  mocks.fetchPage.mockResolvedValue({ coupons: [coupon('Row copy')], nextCursor: null, hasMore: false });
  mocks.get.mockResolvedValue(coupon('Stored'));
  const view = render(createElement(CouponsPageContent));
  await act(async () => {});
  const edit = view.getByRole('button', { name: 'editNamed' });
  edit.focus();
  await act(async () => { fireEvent.click(edit); });
  expect(mocks.couponModal.mock.lastCall?.[0].returnFocusTo).toBe(edit);
});

it('coupons: a coupon that cannot be read opens no form and says so', async () => {
  mocks.fetchPage.mockResolvedValue({ coupons: [coupon('Row copy')], nextCursor: null, hasMore: false });
  mocks.get.mockRejectedValue(new Error('offline'));
  const view = render(createElement(CouponsPageContent));
  await act(async () => {});
  await act(async () => { fireEvent.click(view.getByRole('button', { name: 'editNamed' })); });
  expect(view.queryByRole('dialog')).toBeNull();
  expect(mocks.toastError).toHaveBeenCalledWith('recordLoadError');
});

it('tags: the form starts from the stored tag, not the list row', async () => {
  mocks.get.mockResolvedValue(tag('Stored'));
  const view = render(createElement(TagsPageContent, { initialTags: [tag('Row copy')] }));
  await act(async () => { fireEvent.click(view.getByRole('button', { name: 'edit' })); });
  expect(mocks.get).toHaveBeenCalledWith('tags', 't1');
  expect(view.getByRole('dialog').textContent).toBe('Stored');
});
