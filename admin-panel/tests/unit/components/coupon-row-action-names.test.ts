// @vitest-environment happy-dom
/** Each coupon row's Edit and Delete buttons name their coupon, so a screen reader list of buttons
 * tells the rows apart (PL/EN).
 * @see src/components/CouponsPageContent.tsx
 */
import React, { createElement } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CouponsPageContent from '@/components/CouponsPageContent';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

vi.mock('@/lib/coupons/fetch-coupons-page', () => ({ fetchCouponsPage: async () => ({ coupons: [
  { id: 'c1', code: 'SAVE10', name: 'Ten', discount_type: 'percentage', discount_value: 10, is_active: true, current_usage_count: 0, created_at: '2026-12-01T10:00:00Z' },
  { id: 'c2', code: 'WINTER', name: 'Winter', discount_type: 'percentage', discount_value: 20, is_active: true, current_usage_count: 0, created_at: '2026-12-01T10:00:00Z' },
], nextCursor: null, hasMore: false }) }));
vi.mock('@/hooks/useProducts', () => ({ fetchAllProductsForDropdown: async () => [] }));
vi.mock('@/lib/api/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/api/client')>()),
  api: { get: vi.fn(), listAll: async () => ({ data: [], truncated: false }), getCustom: async () => ({}) },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/components/CouponFormModal', () => ({ default: () => null }));

beforeEach(() => { vi.stubGlobal('React', React); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each([['pl', pl], ['en', en]] as const)('names the coupon in its row buttons (%s)', async (locale, messages) => {
  render(createElement(NextIntlClientProvider, { locale, messages, timeZone: 'UTC' }, createElement(CouponsPageContent)));
  await act(async () => {});
  for (const code of ['SAVE10', 'WINTER']) {
    expect(screen.getByRole('button', { name: messages.admin.coupons.editNamed.replace('{code}', code) })).toBeTruthy();
    expect(screen.getByRole('button', { name: messages.admin.coupons.deleteNamed.replace('{code}', code) })).toBeTruthy();
  }
});
