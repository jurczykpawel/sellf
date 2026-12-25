/** MP5 panel rules: the form refuses what the server refuses, hidden UI saves nothing, a duplicate keeps mode and code. */
import { describe, expect, it, vi } from 'vitest';

const flag = vi.hoisted(() => ({ on: false }));
const rpc = vi.hoisted(() => vi.fn(async () => ({ error: null as { code: string } | null })));
vi.mock('@/lib/orders/payment-mode', async original => ({ ...await original<typeof import('@/lib/orders/payment-mode')>(),
  get MANAGED_PAYMENTS_UI_ENABLED() { return flag.on; } }));
vi.mock('@/lib/actions/admin-auth', () => ({ withAdminAuth: async (fn: (ctx: unknown) => unknown) => fn({ supabase: { rpc } }) }));

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: () => ({ select: () => ({
  single: async () => ({ data: { default_sales_mode: 'managed', managed_payments_enabled: true } }) }) }) }) }));

import { getSalesModeSettings, saveSalesModeSettings } from '@/lib/actions/sales-mode';
import { managedFormProblem } from '@/components/ProductFormModal/sales-mode';
import { initialFormData, type ProductFormData } from '@/components/ProductFormModal/types';
import { duplicateProductDraft } from '@/lib/product-duplicate';
import type { Product } from '@/types';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

const settings = { default_sales_mode: 'managed', managed_payments_enabled: true };
const form: ProductFormData = { ...initialFormData, price: 500, vat_rate: 23, sales_mode: 'managed', stripe_tax_code: 'txcd_20060158' };
const other = (over: Partial<Product>) => ({ id: 'other', ...over }) as Product;

describe('shop settings', () => {
  it('reads with the server key, because signed-in users have no SELECT on the columns', async () => {
    expect(await getSalesModeSettings()).toEqual({ success: true, data: settings });
  });
  it('writes nothing while the choice is hidden', async () => {
    flag.on = false;
    expect(await saveSalesModeSettings(settings)).toEqual({ success: false });
    expect(rpc).not.toHaveBeenCalled();
  });
  it('saves through the audited admin function and refuses an unknown mode', async () => {
    flag.on = true;
    expect(await saveSalesModeSettings({ ...settings, default_sales_mode: 'other' })).toEqual({ success: false });
    expect(rpc).not.toHaveBeenCalled();
    expect(await saveSalesModeSettings(settings)).toEqual({ success: true });
    expect(rpc).toHaveBeenCalledWith('admin_update_sales_mode_settings', { p_default_sales_mode: 'managed', p_managed_payments_enabled: true });
  });
});

describe('product form rules', () => {
  it('allows a fixed-price one-time product with a gross price', () => {
    expect(managedFormProblem(form, 'local')).toBeNull();
  });
  it.each([
    ['MANAGED_EVENT_UNAVAILABLE', { event_mode: true }],
    ['MANAGED_SUBSCRIPTION_UNAVAILABLE', { product_type: 'subscription' }],
    ['MANAGED_CUSTOM_PRICE_UNAVAILABLE', { allow_custom_price: true }],
    ['MANAGED_NET_PRICE_UNAVAILABLE', { price_includes_vat: false }],
    ['MANAGED_BANK_TRANSFER_UNAVAILABLE', { checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person'], bank_transfer_for: ['person'] }] } }],
  ] as const)('refuses %s', (code, change) => {
    expect(managedFormProblem({ ...form, ...change } as ProductFormData, 'local')).toBe(code);
  });
  it('refuses a bundle holding an event and allows one without', () => {
    const bundle = { ...form, is_bundle: true, bundleItemIds: ['other'] };
    expect(managedFormProblem(bundle, 'local', [other({ event_mode: true })])).toBe('MANAGED_EVENT_UNAVAILABLE');
    expect(managedFormProblem(bundle, 'local', [other({ event_mode: false })])).toBeNull();
  });
  it('refuses an add-on of the other mode and allows the same mode', () => {
    expect(managedFormProblem(form, 'local', [other({ sales_mode: 'direct' })], ['other'])).toBe('BUMP_SALES_MODE_MISMATCH');
    expect(managedFormProblem(form, 'local', [other({ sales_mode: 'managed' })], ['other'])).toBeNull();
  });
});

it('keeps the payment mode and tax code on a duplicate', () => {
  const copy = duplicateProductDraft({ id: 'p', slug: 'course', name: 'Course', sales_mode: 'managed', stripe_tax_code: 'txcd_20060258' } as Product, 'Copy ');
  expect(copy).toMatchObject({ sales_mode: 'managed', stripe_tax_code: 'txcd_20060258' });
});

describe('the panel explains every blocker to the seller', () => {
  const codes = ['MANAGED_SUBSCRIPTION_UNAVAILABLE', 'MANAGED_CUSTOM_PRICE_UNAVAILABLE', 'MANAGED_EVENT_UNAVAILABLE',
    'MANAGED_NET_PRICE_UNAVAILABLE', 'MANAGED_SESSION_FAILED', 'MANAGED_BANK_TRANSFER_UNAVAILABLE',
    'BUMP_SALES_MODE_MISMATCH', 'MANAGED_PAYMENTS_DISABLED'];
  it.each([['en', en], ['pl', pl]] as const)('has its own %s text for each code, not the buyer message', (_locale, messages) => {
    const blocked = (messages.paymentMode as { blocked?: Record<string, string> }).blocked ?? {};
    expect(Object.keys(blocked).sort()).toEqual([...codes].sort());
    for (const text of Object.values(blocked)) expect(text).not.toMatch(/seller|sprzedawc|try again|spróbuj ponownie/i);
  });
});
