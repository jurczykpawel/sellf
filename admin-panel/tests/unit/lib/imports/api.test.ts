/**
 * History import API helpers: per-item checks before the database, account selection and creation, the
 * deadlock retry of import_history_items and the merged answer.
 * @see src/lib/imports/api.ts
 */
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  accountsToEnsure, callImportHistoryItems, decodeItemsCursor, deleteImportAccounts, encodeItemsCursor, ensureImportAccounts, IMPORT_RPC_ATTEMPTS,
  importItemsEnvelopeSchema, mergeImportResults, prepareImportItems,
} from '@/lib/imports/api';

const product = { checkout_profile: { v: 1, modules: [{ id: 'phone', required: false }] }, custom_checkout_fields: [{ id: 'notes', type: 'textarea', label: 'Notes', required: false, max_length: 500 }] };
const products = new Map([['course', product]]);
const order = (extra: Record<string, unknown> = {}) => ({
  kind: 'order', ref: 'o-1', email: 'Anna@Example.com', placed_at: '2026-03-12T10:15:00Z', currency: 'pln', total: 19900, status: 'paid',
  lines: [{ product: 'course', unit_price: 19900 }], ...extra,
});

describe('prepareImportItems', () => {
  it('turns checkout module values into the stored order details and keeps amounts in minor units', () => {
    const prepared = prepareImportItems([order({ modules: { phone: '+48600100200' }, custom_field_values: { notes: 'Faktura' } })], products);
    expect(prepared.rejections).toEqual([null]);
    const item = prepared.items[0] as Record<string, unknown>;
    expect(item).not.toHaveProperty('modules');
    expect(item.order_details).toEqual({ phone: expect.objectContaining({ value: '+48600100200' }) });
    expect(item.custom_field_values).toEqual({ notes: 'Faktura' });
    expect(item.total).toBe(19900);
    expect((item.lines as Array<{ unit_price: number }>)[0].unit_price).toBe(19900);
  });

  it('checks every order even without module values (stored answers default to none)', () => {
    const prepared = prepareImportItems([order()], products);
    expect(prepared.rejections).toEqual([null]);
    expect(prepared.items[0]).toMatchObject({ custom_field_values: {} });
    expect(prepared.items[0]).not.toHaveProperty('order_details');
  });

  it('refuses malformed module values, too long answers, raw stored details and unknown shapes, each with a code', () => {
    const prepared = prepareImportItems([
      order({ modules: 'ACME' }), order({ custom_field_values: { notes: 'x'.repeat(3000) } }), order({ order_details: { phone: { v: 1 } } }),
      { kind: 'order', ref: 'o-2' }, order({ lines: [{ product: 'missing', unit_price: 19900 }] }), { kind: 'customer', ref: 'c-1', email: 'c@example.com' },
    ], products);
    expect(prepared.rejections).toEqual(['invalid_order_details', 'invalid_custom_fields', 'invalid_item', 'invalid_item', 'product_not_found', null]);
    expect(prepared.errors[1]).toEqual([expect.objectContaining({ field: 'notes' })]);
    expect(prepared.errors[2]).toEqual([expect.objectContaining({ code: 'unrecognized_keys' })]);
  });
});

describe('order currency', () => {
  it('takes only a currency Sellf supports, in any letter case (amounts would be off otherwise)', () => {
    const codes = (currency: string) => prepareImportItems([order({ currency })], products).rejections[0];
    expect(codes('PLN')).toBeNull();
    expect(codes('jpy')).toBeNull();
    expect(codes('KWD')).toBe('invalid_item');
    expect(codes('XYZ')).toBe('invalid_item');
  });
});

describe('request envelope', () => {
  it('takes 1 to 100 items and nothing else', () => {
    const items = (count: number) => Array.from({ length: count }, () => ({}));
    expect(importItemsEnvelopeSchema.safeParse({ items: items(1) }).success).toBe(true);
    expect(importItemsEnvelopeSchema.safeParse({ items: items(100) }).success).toBe(true);
    expect(importItemsEnvelopeSchema.safeParse({ items: items(101) }).success).toBe(false);
    expect(importItemsEnvelopeSchema.safeParse({ items: [] }).success).toBe(false);
    expect(importItemsEnvelopeSchema.safeParse({ items: items(1), dry_run: true }).success).toBe(false);
  });
});

describe('accounts', () => {
  it('names one account per e-mail, preferring the customer item, and skips refused items', () => {
    const items = [order({ ref: 'o-1' }), { kind: 'customer', ref: 'c-1', email: 'anna@example.com', name: 'Anna', locale: 'pl' }, order({ ref: 'o-2', email: 'jan@example.com' }), order({ ref: 'o-3', email: 'bad@example.com' })];
    expect(accountsToEnsure(items, [null, null, null, 'invalid_item'])).toEqual([
      { email: 'anna@example.com', ref: 'c-1', name: 'Anna', locale: 'pl' }, { email: 'jan@example.com', ref: 'o-2' },
    ]);
  });

  it('creates accounts confirmed, without mail, with the import marker; an existing one is left alone; other errors stop the request', async () => {
    const createUser = vi.fn(async ({ email }: { email: string }) => email === 'known@example.com'
      ? { error: { code: 'email_exists', message: 'exists' } } : { error: null });
    const admin = { auth: { admin: { createUser } } } as unknown as SupabaseClient;
    const created = await ensureImportAccounts(admin, [{ email: 'anna@example.com', ref: 'c-1', name: 'Anna' }, { email: 'known@example.com', ref: 'c-2' }], { id: 'b-1', source_system: 'woo' });
    expect([...created]).toEqual(['anna@example.com']);
    expect(createUser).toHaveBeenCalledWith({ email: 'anna@example.com', email_confirm: true, user_metadata: { full_name: 'Anna' },
      app_metadata: { sellf_import: { batch: 'b-1', source: 'woo', ref: 'c-1' } } });
    for (const [args] of createUser.mock.calls) expect(Object.keys(args)).not.toEqual(expect.arrayContaining(['password']));
    const failing = { auth: { admin: { createUser: async () => ({ error: { code: 'unexpected_failure', message: 'down' } }) } } } as unknown as SupabaseClient;
    await expect(ensureImportAccounts(failing, [{ email: 'x@example.com', ref: 'c' }], { id: 'b', source_system: 'woo' })).rejects.toThrow(/account creation failed/);
  });
});

describe('deleteImportAccounts', () => {
  it('deletes listed accounts, keeps the retained ones and any that signed in or got data since, and reports failures instead of throwing', async () => {
    const since: Record<string, string> = { 'u-3': 'signed_in', 'u-5': 'has_data_outside_import' };
    const rpc = vi.fn(async (name: string, args: { p_user: string }) => (args.p_user === 'u-6'
      ? { data: null, error: { message: 'unavailable' } } : { data: name === 'import_account_retention' ? since[args.p_user] ?? null : null, error: null }));
    const deleteUser = vi.fn(async (id: string) => (id === 'u-4' ? { error: { message: 'Database error deleting user' } } : { error: null }));
    const admin = { rpc, auth: { admin: { deleteUser } } } as unknown as SupabaseClient;
    const outcome = await deleteImportAccounts(admin, [
      { id: 'u-1', email: 'a@example.com', action: 'delete' }, { id: 'u-2', email: 'b@example.com', action: 'retain', reason: 'has_data_outside_import' },
      { id: 'u-3', email: 'c@example.com', action: 'delete' }, { id: 'u-4', email: 'd@example.com', action: 'delete' },
      { id: 'u-5', email: 'e@example.com', action: 'delete' }, { id: 'u-6', email: 'f@example.com', action: 'delete' },
    ]);
    expect(outcome).toEqual({
      deleted: [{ id: 'u-1', email: 'a@example.com' }],
      retained: [{ id: 'u-2', email: 'b@example.com', reason: 'has_data_outside_import' }, { id: 'u-3', email: 'c@example.com', reason: 'signed_in' },
        { id: 'u-5', email: 'e@example.com', reason: 'has_data_outside_import' }],
      failed: [{ id: 'u-4', email: 'd@example.com', error: 'Database error deleting user' }, { id: 'u-6', email: 'f@example.com', error: 'unavailable' }],
    });
    expect(deleteUser.mock.calls.map(([id]) => id).sort()).toEqual(['u-1', 'u-4']);
  });
});

describe('callImportHistoryItems', () => {
  const args = { batch: 'b-1', items: [{}], rejections: [null], dryRun: false };
  const answer = { batch_id: 'b-1', dry_run: false, results: [], counts: { created: 0, unchanged: 0, conflict: 0, invalid: 0 } };

  it('repeats a deadlocked transaction and returns the answer', async () => {
    const rpc = vi.fn().mockResolvedValueOnce({ data: null, error: { code: '40P01', message: 'deadlock detected' } }).mockResolvedValueOnce({ data: answer, error: null });
    const result = await callImportHistoryItems({ rpc } as unknown as SupabaseClient, args);
    expect(result.data).toEqual(answer);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenCalledWith('import_history_items', { p_batch: 'b-1', p_items: [{}], p_dry_run: false, p_rejections: null });
  });

  it('gives up after a bounded number of deadlocks and never repeats other errors', async () => {
    const deadlock = vi.fn().mockResolvedValue({ data: null, error: { code: '40P01', message: 'deadlock detected' } });
    expect((await callImportHistoryItems({ rpc: deadlock } as unknown as SupabaseClient, args)).error?.code).toBe('40P01');
    expect(deadlock).toHaveBeenCalledTimes(IMPORT_RPC_ATTEMPTS);
    expect(IMPORT_RPC_ATTEMPTS).toBe(3);
    const other = vi.fn().mockResolvedValue({ data: null, error: { code: '55000', message: 'batch_not_open' } });
    await callImportHistoryItems({ rpc: other } as unknown as SupabaseClient, { ...args, rejections: ['invalid_item'] });
    expect(other).toHaveBeenCalledTimes(1);
    expect(other).toHaveBeenCalledWith('import_history_items', expect.objectContaining({ p_rejections: ['invalid_item'] }));
  });
});

describe('mergeImportResults', () => {
  it('adds field errors and accounts, and answers a dry-run customer as the real run would', () => {
    const merged = mergeImportResults({ batch_id: 'b', dry_run: true, counts: { created: 0, unchanged: 0, conflict: 0, invalid: 3 }, results: [
      { kind: 'customer', ref: 'c-1', outcome: 'invalid', error_code: 'customer_missing' },
      { kind: 'order', ref: 'o-1', outcome: 'invalid', error_code: 'customer_missing' },
      { kind: 'order', ref: 'o-2', outcome: 'invalid', error_code: 'invalid_order_details' },
    ] }, { items: [{ email: 'new@example.com' }, { email: 'NEW@example.com' }, { email: 'old@example.com' }], rejections: [null, null, 'invalid_order_details'],
      errors: [null, null, [{ field: 'phone', code: 'invalid' }]] }, { created: new Set(), missing: new Set(['new@example.com']) });
    expect(merged.results).toEqual([
      { kind: 'customer', ref: 'c-1', outcome: 'created', target_id: null, account: 'would_create' },
      { kind: 'order', ref: 'o-1', outcome: 'invalid', error_code: 'customer_missing', account: 'would_create' },
      { kind: 'order', ref: 'o-2', outcome: 'invalid', error_code: 'invalid_order_details', errors: [{ field: 'phone', code: 'invalid' }] },
    ]);
    expect(merged.counts).toEqual({ created: 1, unchanged: 0, conflict: 0, invalid: 2 });
  });
});

describe('item cursor', () => {
  it('round-trips the last id and refuses anything else', () => {
    expect(decodeItemsCursor(encodeItemsCursor(42))).toBe(42);
    expect(decodeItemsCursor('nope')).toBeNull();
    expect(decodeItemsCursor(Buffer.from('{"after":"1"}').toString('base64url'))).toBeNull();
  });
});
