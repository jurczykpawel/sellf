import { describe, expect, it, vi } from 'vitest';
import { backfillBuyerDetails, buildBuyerDetails, BuyerSaveError } from '@/lib/payment/buyer-details';
import embeddedCompany from '../../fixtures/stripe/embedded-company-customer.json';
import { TAX_ID_MAX_LENGTH } from '@/lib/validation/tax-id';

/**
 * Safety net: a paid order always ends up with order_details.buyer, filled from
 * the Stripe session when the checkout form did not store it.
 */

function makeClient(result: { data?: unknown; error?: unknown } | Error) {
  const rpc = vi.fn(async () => {
    if (result instanceof Error) throw result;
    return { data: result.data ?? null, error: result.error ?? null };
  });
  return { rpc } as unknown as Parameters<typeof backfillBuyerDetails>[0] & { rpc: typeof rpc };
}

const METADATA = {
  first_name: 'Anna',
  last_name: 'Nowak',
  full_name: 'Anna Nowak',
  terms_accepted: 'true',
  needs_invoice: 'true',
  nip: '5252248481',
  company_name: 'Nowak Sp. z o.o.',
  address: 'Krótka 2',
  city: 'Kraków',
  postal_code: '30-001',
  country: 'PL',
};

describe('backfillBuyerDetails', () => {
  it('fills a missing buyer from session metadata', async () => {
    const client = makeClient({ data: 1 });

    await backfillBuyerDetails(client, { sessionId: 'cs_test_1', metadata: METADATA, customerDetails: null });

    expect(client.rpc).toHaveBeenCalledTimes(1);
    const [name, args] = (client.rpc as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(name).toBe('set_payment_order_buyer');
    expect(args).toMatchObject({ p_session_id: 'cs_test_1', p_only_if_missing: true });
    expect(args.p_buyer).toMatchObject({
      v: 1,
      source: 'stripe_metadata',
      first_name: 'Anna',
      last_name: 'Nowak',
      nip: '5252248481',
      company_name: 'Nowak Sp. z o.o.',
      terms_accepted: true,
      needs_invoice: true,
    });
  });

  it('falls back to Stripe customer_details when the metadata is empty', async () => {
    const client = makeClient({ data: 1 });

    await backfillBuyerDetails(client, {
      sessionId: 'cs_test_2',
      metadata: {},
      customerDetails: {
        name: 'Piotr Zieliński',
        address: { line1: 'Długa 3', city: 'Gdańsk', postal_code: '80-001', country: 'PL' },
      } as never,
    });

    const args = (client.rpc as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(args.p_buyer).toMatchObject({
      full_name: 'Piotr Zieliński',
      first_name: 'Piotr',
      last_name: 'Zieliński',
      address: 'Długa 3',
      city: 'Gdańsk',
      postal_code: '80-001',
      country: 'PL',
      source: 'stripe_metadata',
    });
  });

  it('skips storage when Stripe has no buyer fields', async () => {
    const client = makeClient(new Error('offline'));
    await backfillBuyerDetails(client, { sessionId: 'cs_test_empty', metadata: {}, customerDetails: null });
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it.each(['22023', '23514', '23502', '54000', 'P0001', 'PGRST102'])('continues after permanent data rejection %s', async code => {
    const client = makeClient({ error: { code } });
    const log = vi.spyOn(console, 'error');
    try {
      await expect(backfillBuyerDetails(client, { sessionId: 'cs_test_data', metadata: METADATA, customerDetails: null })).resolves.toBeUndefined();
      expect(log).toHaveBeenCalledWith(expect.stringContaining('[backfillBuyerDetails]'), code);
    } finally {
      log.mockRestore();
    }
  });

  it('asks the database to leave an existing buyer untouched', async () => {
    const client = makeClient({ data: 0 });

    await expect(
      backfillBuyerDetails(client, { sessionId: 'cs_test_3', metadata: METADATA, customerDetails: null }),
    ).resolves.toBeUndefined();

    const args = (client.rpc as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(args.p_only_if_missing).toBe(true);
  });

  it.each(['XX000', '08006', '40001', '55P03', '57014', 'PGRST003', '42501', '42883', ''])('retries a storage failure %s', async code => {
    const client = makeClient({ error: { message: 'boom', code } });

    await expect(
      backfillBuyerDetails(client, { sessionId: 'cs_test_4', metadata: METADATA, customerDetails: null }),
    ).rejects.toThrow(BuyerSaveError);
  });

  it('retries a network failure', async () => {
    const client = makeClient(new Error('network down'));

    await expect(
      backfillBuyerDetails(client, { sessionId: 'cs_test_5', metadata: METADATA, customerDetails: null }),
    ).rejects.toThrow(BuyerSaveError);
  });
});

describe('buildBuyerDetails — tax id length', () => {
  it('keeps an accepted tax id whole up to the shared limit', () => {
    const taxId = 'X'.repeat(TAX_ID_MAX_LENGTH);
    expect(buildBuyerDetails({ nip: taxId }, 'checkout').nip).toBe(taxId);
  });
});

it('records an organization invoice requested through Stripe tax collection', async () => {
  const client = makeClient({ data: 1 });
  await backfillBuyerDetails(client, { sessionId: 'cs_embed_company', metadata: {}, customerDetails: embeddedCompany as never });
  expect((client.rpc as ReturnType<typeof vi.fn>).mock.calls[0][1].p_buyer).toMatchObject({ type: 'organization', needs_invoice: true, nip: '5260250274', company_name: 'Embedded Company' });
});

// Stripe sets customer_details.name to the business name when the buyer pays as a company; the
// person's name is individual_name (REG-rc6-A U-2: the buyer read as first name "Embedded").
it('never splits a company name into the buyer first and last name', async () => {
  const client = makeClient({ data: 1 });
  await backfillBuyerDetails(client, { sessionId: 'cs_embed_company_name', metadata: {}, customerDetails: embeddedCompany as never });
  expect((client.rpc as ReturnType<typeof vi.fn>).mock.calls[0][1].p_buyer).toMatchObject({ first_name: '', last_name: '', full_name: '', company_name: 'Embedded Company' });
});

it('takes the person from individual_name next to a company', async () => {
  const client = makeClient({ data: 1 });
  await backfillBuyerDetails(client, { sessionId: 'cs_embed_company_person', metadata: {}, customerDetails: { ...embeddedCompany, individual_name: 'Jan Kowalski' } as never });
  expect((client.rpc as ReturnType<typeof vi.fn>).mock.calls[0][1].p_buyer).toMatchObject({ first_name: 'Jan', last_name: 'Kowalski', full_name: 'Jan Kowalski', company_name: 'Embedded Company' });
});

it('keeps an invoice for a named person personal when no company identifier was collected', async () => {
  const client = makeClient({ data: 1 });
  await backfillBuyerDetails(client, { sessionId: 'cs_person_invoice', metadata: { needs_invoice: 'true' }, customerDetails: { name: 'Jan Nowak', tax_ids: [] } as never });
  const buyer = (client.rpc as ReturnType<typeof vi.fn>).mock.calls[0][1].p_buyer;
  expect(buyer.needs_invoice).toBe(true);
  expect(buyer.type).toBeUndefined();
});
