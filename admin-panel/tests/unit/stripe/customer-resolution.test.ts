import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * getOrCreateStripeCustomer resolution rules with Stripe + Supabase mocked.
 * An existing Stripe customer found by email is only reused by the account
 * named in its metadata.sellf_user_id.
 */

const mocks = vi.hoisted(() => ({
  retrieve: vi.fn(),
  search: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  upsert: vi.fn(),
  replace: vi.fn(),
  mappingByUser: null as { stripe_customer_id: string } | null,
}));

vi.mock('@/lib/stripe/server', () => ({
  getStripeServer: vi.fn(async () => ({
    customers: { retrieve: mocks.retrieve, search: mocks.search, create: mocks.create, update: mocks.update },
  })),
}));

vi.mock('@/lib/stripe/instance-marker', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/stripe/instance-marker')>(),
  getStripeInstanceId: async () => 'instance-a',
  isForeignStripeMarker: async (marker: string | null) => marker !== null && marker !== 'instance-a',
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({
    from: () => {
      let replacement: unknown;
      const filters: Record<string, string> = {};
      const q = {
        select: () => q,
        eq: (col: string, value: string) => {
          filters[col] = value;
          return q;
        },
        maybeSingle: async () => replacement ? mocks.replace(replacement, filters) : ({
          data: mocks.mappingByUser,
          error: null,
        }),
        update: (value: unknown) => {
          replacement = value;
          return q;
        },
        upsert: (...args: unknown[]) => {
          mocks.upsert(...args);
          return Promise.resolve({ error: null });
        },
      };
      return q;
    },
  })),
}));

import { EMAIL_REGEX, getOrCreateStripeCustomer } from '@/lib/stripe/customer';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.mappingByUser = null;
  mocks.retrieve.mockResolvedValue({ id: 'cus_mapped', metadata: { sellf_user_id: 'user-a' } });
  mocks.search.mockResolvedValue({ data: [] });
  mocks.create.mockResolvedValue({ id: 'cus_new' });
  mocks.update.mockResolvedValue({});
  mocks.replace.mockResolvedValue({ data: { stripe_customer_id: 'cus_new' }, error: null });
});

describe('getOrCreateStripeCustomer', () => {
  it('returns the stored mapping for a signed-in user', async () => {
    mocks.mappingByUser = { stripe_customer_id: 'cus_mapped' };

    await expect(getOrCreateStripeCustomer({ email: 'a@example.com', userId: 'user-a' })).resolves.toBe('cus_mapped');
    expect(mocks.retrieve).toHaveBeenCalledWith('cus_mapped');
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it.each(['missing', 'deleted', 'other installation', 'other account', 'without an account'])('replaces a mapped customer that is %s', async (reason) => {
    mocks.mappingByUser = { stripe_customer_id: 'cus_mapped' };
    if (reason === 'missing') mocks.retrieve.mockRejectedValueOnce({ statusCode: 404, code: 'resource_missing' });
    if (reason === 'deleted') mocks.retrieve.mockResolvedValueOnce({ id: 'cus_mapped', deleted: true });
    if (reason === 'other installation') {
      mocks.retrieve.mockResolvedValueOnce({ id: 'cus_mapped', metadata: { sellf_user_id: 'user-a', sellf_instance: 'instance-b' } });
    }
    if (reason === 'without an account') {
      mocks.retrieve.mockResolvedValueOnce({ id: 'cus_mapped', metadata: {} });
    }
    if (reason === 'other account') {
      mocks.retrieve.mockResolvedValueOnce({ id: 'cus_mapped', metadata: { sellf_user_id: 'user-b' } });
    }

    await expect(getOrCreateStripeCustomer({ email: 'a@example.com', userId: 'user-a' })).resolves.toBe('cus_new');
    expect(mocks.create).toHaveBeenCalledWith(
      { email: 'a@example.com', metadata: { sellf_user_id: 'user-a', sellf_instance: 'instance-a' } },
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
    );
    expect(mocks.replace).toHaveBeenCalledWith(
      expect.objectContaining({ stripe_customer_id: 'cus_new' }),
      { user_id: 'user-a', stripe_customer_id: 'cus_mapped' },
    );
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it.each([403, 429, 500])('preserves the mapping when Stripe fails with HTTP %i', async (statusCode) => {
    const error = Object.assign(new Error('Stripe request failed'), { statusCode });
    mocks.mappingByUser = { stripe_customer_id: 'cus_mapped' };
    mocks.retrieve.mockRejectedValueOnce(error);

    await expect(getOrCreateStripeCustomer({ email: 'a@example.com', userId: 'user-a' })).rejects.toBe(error);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('returns the verified mapping when another request has already replaced it', async () => {
    mocks.mappingByUser = { stripe_customer_id: 'cus_mapped' };
    mocks.retrieve.mockRejectedValueOnce({ statusCode: 404, code: 'resource_missing' })
      .mockResolvedValueOnce({ id: 'cus_winner', metadata: { sellf_user_id: 'user-a', sellf_instance: 'instance-a' } });
    mocks.replace.mockImplementationOnce(async () => {
      mocks.mappingByUser = { stripe_customer_id: 'cus_winner' };
      return { data: null, error: null };
    });

    await expect(getOrCreateStripeCustomer({ email: 'a@example.com', userId: 'user-a' })).resolves.toBe('cus_winner');
    expect(mocks.retrieve).toHaveBeenLastCalledWith('cus_winner');
  });

  it('gives a signed-in user a new customer instead of an unowned one with the account email', async () => {
    mocks.search.mockResolvedValue({ data: [{ id: 'cus_guest', metadata: {} }] });

    await expect(getOrCreateStripeCustomer({ email: 'a@example.com', userId: 'user-a' })).resolves.toBe('cus_new');
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 'user-a', stripe_customer_id: 'cus_new' }),
      expect.anything(),
    );
  });

  it('reuses the customer marked with this account', async () => {
    mocks.search.mockResolvedValue({ data: [{ id: 'cus_own', metadata: { sellf_user_id: 'user-a' } }] });

    await expect(getOrCreateStripeCustomer({ email: 'a@example.com', userId: 'user-a' })).resolves.toBe('cus_own');
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 'user-a', stripe_customer_id: 'cus_own' }),
      expect.anything(),
    );
  });

  it('creates a separate customer when the match belongs to another account (metadata)', async () => {
    mocks.search.mockResolvedValue({ data: [{ id: 'cus_other', metadata: { sellf_user_id: 'user-b' } }] });

    await expect(getOrCreateStripeCustomer({ email: 'b@example.com', userId: 'user-a' })).resolves.toBe('cus_new');
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.create).toHaveBeenCalledWith({ email: 'b@example.com', metadata: { sellf_user_id: 'user-a', sellf_instance: 'instance-a' } });
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 'user-a', stripe_customer_id: 'cus_new' }),
      expect.anything(),
    );
  });

  it('keeps the mapping an account received meanwhile', async () => {
    await getOrCreateStripeCustomer({ email: 'a@example.com', userId: 'user-a' });
    expect(mocks.upsert).toHaveBeenCalledWith(expect.anything(), { onConflict: 'user_id', ignoreDuplicates: true });
  });

  it.each([{}, { sellf_user_id: 'user-b' }, { sellf_instance: 'instance-a' }, { sellf_instance: 'instance-b' }])(
    'gives every guest a customer of their own, also when one with that address and metadata %j exists', async metadata => {
      mocks.search.mockResolvedValue({ data: [{ id: 'cus_other', metadata }] });

      await expect(getOrCreateStripeCustomer({ email: 'g@example.com' })).resolves.toBe('cus_new');
      expect(mocks.create).toHaveBeenCalledWith({ email: 'g@example.com', metadata: { sellf_instance: 'instance-a' } });
      expect(mocks.search).not.toHaveBeenCalled();
      expect(mocks.update).not.toHaveBeenCalled();
      expect(mocks.upsert).not.toHaveBeenCalled();
    });

  it('keeps an email match from a different installation separate', async () => {
    mocks.search.mockResolvedValue({ data: [{ id: 'cus_other', metadata: { sellf_user_id: 'user-a', sellf_instance: 'instance-b' } }] });

    await expect(getOrCreateStripeCustomer({ email: 'a@example.com', userId: 'user-a' })).resolves.toBe('cus_new');
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('decides on an address of any shape at once', () => {
    const started = performance.now();
    expect(EMAIL_REGEX.test(`a@${'.b'.repeat(25)}@`)).toBe(false);
    expect(performance.now() - started).toBeLessThan(50);
    const former = /^[^\s@\\():"]+@[^\s@\\():"]+(\.[^\s@\\():"]+)+$/;
    for (let i = 0; i < 100_000; i++) {
      const sample = Array.from({ length: 1 + Math.floor(Math.random() * 9) }, () => 'ab.@@.: '[Math.floor(Math.random() * 8)]).join('');
      if (EMAIL_REGEX.test(sample) !== former.test(sample)) throw new Error(`Different answer for ${JSON.stringify(sample)}`);
    }
  });
});
