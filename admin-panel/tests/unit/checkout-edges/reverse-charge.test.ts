/** In Stripe Tax mode a VAT number from another EU country reaches Stripe only when VIES knows it. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';

const vies = vi.hoisted(() => vi.fn());
vi.mock('@/lib/validation/vies', async (original) => ({
  ...(await original<typeof import('@/lib/validation/vies')>()), checkViesVat: vies,
}));
import { prepareBuyerTaxIdentity } from '@/lib/stripe/buyer-tax-check';

function customer(saved: string[] = [], seller: string | null = 'PL') {
  const taxIds = saved.map((value, i) => ({ id: `txi_${i}`, value }));
  const calls = { added: [] as string[], removed: [] as string[] };
  const stripe = {
    tax: { settings: { retrieve: async () => ({ head_office: seller ? { address: { country: seller } } : null }) } },
    customers: {
      update: async () => ({}),
      listTaxIds: async () => ({ data: taxIds }),
      createTaxId: async (_: string, p: { value: string }) => { calls.added.push(p.value); },
      deleteTaxId: async (_: string, id: string) => { calls.removed.push(taxIds.find((t) => t.id === id)!.value); },
    },
  } as unknown as Stripe;
  return { stripe, calls };
}
async function order(saved: string[], identity: { country?: string; taxId?: string }, seller: string | null = 'PL') {
  const { stripe, calls } = customer(saved, seller);
  const prepared = await prepareBuyerTaxIdentity(stripe, identity);
  await prepared.apply('cus_1');
  return { ...calls, vies: prepared.vies };
}

beforeEach(() => { vies.mockReset().mockResolvedValue('valid'); });

describe('VAT number of the current order', () => {
  it('keeps an invented foreign number away from Stripe, also one saved before', async () => {
    vies.mockResolvedValue('invalid');
    expect(await order(['DE123456789'], { country: 'DE', taxId: 'DE123456789' })).toEqual({ added: [], removed: ['DE123456789'], vies: 'invalid' });
  });
  it('sends the number of a real foreign company', async () => {
    expect(await order([], { country: 'DE', taxId: '811 115 368' })).toEqual({ added: ['DE811115368'], removed: [], vies: 'valid' });
  });
  it('removes the company number when the same customer buys privately', async () => {
    expect(await order(['DE811115368'], { country: 'DE' })).toEqual({ added: [], removed: ['DE811115368'], vies: undefined });
    expect(await order(['DE811115368'], {})).toMatchObject({ removed: ['DE811115368'] });
  });
  it('goes on as before when VIES does not answer', async () => {
    vies.mockResolvedValue('unavailable');
    expect(await order([], { country: 'DE', taxId: 'DE811115368' })).toEqual({ added: ['DE811115368'], removed: [], vies: 'unavailable' });
  });
  it('does not ask VIES about a number of the seller country', async () => {
    expect(await order([], { country: 'PL', taxId: '1181697228' })).toEqual({ added: ['PL1181697228'], removed: [], vies: undefined });
    expect(vies).not.toHaveBeenCalled();
  });
  it('sends a number of the seller country even when the order note says VIES does not know it', async () => {
    const { stripe, calls } = customer([], 'DE');
    await (await prepareBuyerTaxIdentity(stripe, { country: 'DE', taxId: 'DE123456789' }, 'invalid')).apply('cus_1');
    expect(calls.added).toEqual(['DE123456789']);
    const abroad = customer([], 'PL');
    await (await prepareBuyerTaxIdentity(abroad.stripe, { country: 'DE', taxId: 'DE123456789' }, 'invalid')).apply('cus_1');
    expect(abroad.calls.added).toEqual([]);
  });
  it('asks VIES when Stripe does not say where the seller is', async () => {
    await order([], { country: 'PL', taxId: '1181697228' }, null);
    expect(vies).toHaveBeenCalledWith('PL1181697228');
  });
});
