import { describe, it, expect, vi } from 'vitest';
import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import { buildTaxSnapshotFromInvoice, captureAndPersistInvoiceTax } from '@/lib/services/tax-snapshot';

/** Minimal Stripe.Invoice fixture for the order-level normalizer. */
function fakeInvoice(o: Record<string, unknown>): Stripe.Invoice {
  return {
    id: 'in_test',
    currency: 'pln',
    total_excluding_tax: 10000,
    total: 12300,
    total_taxes: [
      { amount: 2300, tax_behavior: 'exclusive', taxability_reason: 'standard_rated', taxable_amount: 10000, tax_rate_details: { tax_rate: 'txr_1' } },
    ],
    automatic_tax: { enabled: false },
    ...o,
  } as unknown as Stripe.Invoice;
}

describe('buildTaxSnapshotFromInvoice', () => {
  it('netto (exclusive) 23% → net/tax/rate captured', () => {
    const snap = buildTaxSnapshotFromInvoice(fakeInvoice({}));
    expect(snap.netTotal).toBe(10000);
    expect(snap.taxTotal).toBe(2300);
    expect(snap.status).toBe('captured');
    expect(snap.stripeTaxApplied).toBe(false);
    expect(snap.lines[0].vatRate).toBe(23);
    expect(snap.lines[0].taxBehavior).toBe('exclusive');
    expect(snap.lines[0].taxabilityReason).toBe('standard_rated');
  });

  it('brutto (inclusive) → rate from TRUE net, not taxable_amount (which Stripe sets to gross)', () => {
    // Real Stripe inclusive: taxable_amount = GROSS (12300). amount/taxable_amount would give
    // 18.7%; correct is amount/total_excluding_tax = 2300/10000 = 23%.
    const snap = buildTaxSnapshotFromInvoice(fakeInvoice({
      total_taxes: [{ amount: 2300, tax_behavior: 'inclusive', taxability_reason: 'standard_rated', taxable_amount: 12300 }],
    }));
    expect(snap.lines[0].taxBehavior).toBe('inclusive');
    expect(snap.lines[0].vatRate).toBe(23); // not 18.7
    expect(snap.netTotal).toBe(10000);
  });

  it('no tax → status none, taxTotal 0 (from total - net)', () => {
    const snap = buildTaxSnapshotFromInvoice(fakeInvoice({ total_taxes: [], total: 10000 }));
    expect(snap.taxTotal).toBe(0);
    expect(snap.status).toBe('none');
  });

  it('missing net (total_excluding_tax null) → unavailable', () => {
    const snap = buildTaxSnapshotFromInvoice(fakeInvoice({ total_excluding_tax: null }));
    expect(snap.netTotal).toBeNull();
    expect(snap.status).toBe('unavailable');
  });

  it('automatic_tax enabled → stripeTaxApplied true', () => {
    const snap = buildTaxSnapshotFromInvoice(fakeInvoice({ automatic_tax: { enabled: true } }));
    expect(snap.stripeTaxApplied).toBe(true);
  });

  it('multiple tax components → vatRate null, totals summed', () => {
    const snap = buildTaxSnapshotFromInvoice(fakeInvoice({
      total_excluding_tax: 15000,
      total: 16500,
      total_taxes: [
        { amount: 1000, tax_behavior: 'exclusive', taxability_reason: 'standard_rated', taxable_amount: 10000 },
        { amount: 500, tax_behavior: 'exclusive', taxability_reason: 'standard_rated', taxable_amount: 5000 },
      ],
    }));
    expect(snap.taxTotal).toBe(1500);
    expect(snap.lines[0].vatRate).toBeNull();
  });
});

/** Stripe tax rate reads. */
function rates(rate: Record<string, unknown> | Error = { percentage: 23, effective_percentage: 23 }) {
  const retrieve = vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => { if (rate instanceof Error) throw rate; return rate; });
  return { retrieve, stripe: { taxRates: { retrieve } } as unknown as Stripe };
}

describe('captureAndPersistInvoiceTax — applied rate', () => {
  const supabase = { from: () => ({ update: () => ({ eq: async () => ({ error: null }) }) }) } as unknown as SupabaseClient<Database>;
  const tax = (amount: number, behavior = 'inclusive') =>
    ({ amount, tax_behavior: behavior, taxability_reason: 'standard_rated', tax_rate_details: { tax_rate: 'txr_23' } });
  const capture = (o: Record<string, unknown>, stripe: Stripe) =>
    captureAndPersistInvoiceTax({ stripe, supabase, invoice: fakeInvoice(o), transactionId: 'tx_1' });

  // Gross 7, 11 and 15 PLN: the rounded amounts give 23.02, 23.04 and 22.95.
  it.each([[569, 131], [894, 206], [1220, 280], [700, 161, 'exclusive']] as const)(
    'reports the rate Stripe applied (net %i, tax %i)', async (net, amount, behavior?: string) => {
      const { stripe, retrieve } = rates();
      const snap = await capture({ total_excluding_tax: net, total: net + amount, total_taxes: [tax(amount, behavior)] }, stripe);
      expect(snap?.lines[0].vatRate).toBe(23);
      expect(snap).toMatchObject({ netTotal: net, taxTotal: amount, status: 'captured' });
      expect(retrieve).toHaveBeenCalledWith('txr_23', {}, { timeout: 5_000, maxNetworkRetries: 0 });
    });

  it('prefers the effective percentage', async () => {
    const snap = await capture({}, rates({ percentage: 23, effective_percentage: 0 }).stripe);
    expect(snap?.lines[0].vatRate).toBe(0);
  });

  it.each([new Error('rate unavailable'), { percentage: null, effective_percentage: null }])(
    'works the rate out from the amounts when Stripe gives none', async (answer) => {
      const snap = await capture({ total_excluding_tax: 894, total: 1100, total_taxes: [tax(206)] }, rates(answer).stripe);
      expect(snap).toMatchObject({ status: 'captured', netTotal: 894, taxTotal: 206 });
      expect(snap?.lines[0].vatRate).toBe(23.04);
    });

  it.each([[0, null], [10000, 0]])('keeps the amounts-based rate when no tax was charged (net %i)', async (net, vatRate) => {
    const { stripe, retrieve } = rates();
    const snap = await capture({ total_excluding_tax: net, total: net, total_taxes: [tax(0)] }, stripe);
    expect(snap?.lines[0]).toMatchObject({ taxAmount: 0, vatRate });
    expect(retrieve).not.toHaveBeenCalled();
  });

  it.each([[[tax(100), tax(50)]], [[]]])('reads no rate for two or no tax components', async (total_taxes) => {
    const { stripe, retrieve } = rates();
    const snap = await capture({ total_taxes }, stripe);
    expect(snap?.lines[0].vatRate).toBeNull();
    expect(retrieve).not.toHaveBeenCalled();
  });
});

describe('captureAndPersistInvoiceTax — fail-safe (never blocks billing)', () => {
  function fakeSupabase() {
    const updates: Array<{ table: string; values: Record<string, unknown> }> = [];
    const client = {
      from(table: string) {
        return {
          update(values: Record<string, unknown>) {
            return { eq: async () => { updates.push({ table, values }); return { data: null, error: null }; } };
          },
        };
      },
    } as unknown as SupabaseClient<Database>;
    return { client, updates };
  }

  it('no transactionId → undefined, no DB write', async () => {
    const { client, updates } = fakeSupabase();
    const res = await captureAndPersistInvoiceTax({ stripe: rates().stripe, supabase: client, invoice: fakeInvoice({}), transactionId: null });
    expect(res).toBeUndefined();
    expect(updates).toHaveLength(0);
  });

  it('persists order-level net/tax/status and returns the snapshot', async () => {
    const { client, updates } = fakeSupabase();
    const res = await captureAndPersistInvoiceTax({ stripe: rates().stripe, supabase: client, invoice: fakeInvoice({}), transactionId: 'tx_1' });
    expect(res?.netTotal).toBe(10000);
    expect(updates).toEqual([
      { table: 'payment_transactions', values: { net_total: 10000, tax_total: 2300, tax_snapshot_status: 'captured' } },
    ]);
  });

  it('FAIL-SAFE: a DB error on the persist marks status unavailable and never throws', async () => {
    // First update (the net/tax write) throws; the catch must record tax_snapshot_status:'unavailable'
    // and resolve undefined — billing must never be blocked by a snapshot failure.
    const recorded: Array<Record<string, unknown>> = [];
    let calls = 0;
    const client = {
      from() {
        return {
          update(values: Record<string, unknown>) {
            return {
              eq: async () => {
                calls += 1;
                if (calls === 1) throw new Error('db down');
                recorded.push(values);
                return { data: null, error: null };
              },
            };
          },
        };
      },
    } as unknown as SupabaseClient<Database>;

    let threw = false;
    const res = await captureAndPersistInvoiceTax({ stripe: rates().stripe, supabase: client, invoice: fakeInvoice({}), transactionId: 'tx_1' })
      .catch(() => { threw = true; return undefined; });
    expect(threw).toBe(false);
    expect(res).toBeUndefined();
    expect(recorded).toEqual([{ tax_snapshot_status: 'unavailable' }]);
  });
});
