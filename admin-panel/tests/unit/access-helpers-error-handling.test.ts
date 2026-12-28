/**
 * Asserts that the user_product_access helpers in
 * subscription-handlers.ts capture and surface DB errors instead of
 * silently swallowing them. The earlier code path
 * (`await supabase.from(...).update(...)` discarded) hid legitimate
 * write failures; the helpers now return `{ ok, reason }` so callers
 * can decide whether to escalate (force a Stripe retry) or log and
 * continue.
 */
import { describe, it, expect } from 'vitest';
import {
  upsertUserProductAccess,
  revokeUserProductAccessForSubscription,
} from '@/app/api/webhooks/stripe/subscription-handlers';

interface QueryStub {
  data?: unknown;
  error?: { code?: string; message: string } | null;
}

function buildSupabaseStub(stubs: {
  selectAccess?: QueryStub;
  updateAccess?: QueryStub;
  insertAccess?: QueryStub;
  release?: QueryStub;
  onRelease?: (args: unknown) => void;
}) {
  return {
    rpc: async (name: string, args: unknown) => {
      if (name !== 'release_subscription_access') throw new Error(`unexpected rpc: ${name}`);
      stubs.onRelease?.(args);
      return stubs.release ?? { error: null };
    },
    from: (table: string) => {
      if (table !== 'user_product_access') throw new Error(`unexpected table: ${table}`);
      return {
        select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => stubs.selectAccess ?? { data: null, error: null } }) }) }),
        update: () => ({ eq: async () => stubs.updateAccess ?? { error: null } }),
        insert: async () => stubs.insertAccess ?? { error: null },
      };
    },
  };
}

describe('upsertUserProductAccess error surfacing', () => {
  it('returns ok:true when row already exists and update succeeds', async () => {
    const supabase = buildSupabaseStub({
      selectAccess: { data: { id: 'access-1' }, error: null },
      updateAccess: { error: null },
    });
    const r = await upsertUserProductAccess(supabase as never, 'u1', 'p1', 'sub-row-1');
    expect(r.ok).toBe(true);
  });

  it('returns ok:false when access lookup errors', async () => {
    const supabase = buildSupabaseStub({
      selectAccess: { error: { message: 'connection lost' } },
    });
    const r = await upsertUserProductAccess(supabase as never, 'u1', 'p1', 'sub-row-1');
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/lookup/i);
  });

  it('returns ok:false when update errors', async () => {
    const supabase = buildSupabaseStub({
      selectAccess: { data: { id: 'access-1' }, error: null },
      updateAccess: { error: { message: 'rls denied' } },
    });
    const r = await upsertUserProductAccess(supabase as never, 'u1', 'p1', 'sub-row-1');
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/update/i);
  });

  it('returns ok:false when insert errors (no existing row)', async () => {
    const supabase = buildSupabaseStub({
      selectAccess: { data: null, error: null },
      insertAccess: { error: { code: '23503', message: 'fk violation' } },
    });
    const r = await upsertUserProductAccess(supabase as never, 'u1', 'p1', 'sub-row-1');
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/insert/i);
  });
});

describe('revokeUserProductAccessForSubscription error surfacing', () => {
  it('returns ok:true and is a no-op when no access row exists', async () => {
    const supabase = buildSupabaseStub({
      selectAccess: { data: null, error: null },
    });
    const r = await revokeUserProductAccessForSubscription(supabase as never, 'u1', 'p1', 'sub-1');
    expect(r.ok).toBe(true);
  });

  it('returns ok:true and is a no-op when access points at a different sub', async () => {
    const supabase = buildSupabaseStub({
      selectAccess: { data: { id: 'a-1', subscription_id: 'OTHER-sub' }, error: null },
    });
    const r = await revokeUserProductAccessForSubscription(supabase as never, 'u1', 'p1', 'sub-1');
    expect(r.ok).toBe(true);
  });

  it('returns ok:false when access lookup errors', async () => {
    const supabase = buildSupabaseStub({
      selectAccess: { error: { message: 'connection lost' } },
    });
    const r = await revokeUserProductAccessForSubscription(supabase as never, 'u1', 'p1', 'sub-1');
    expect(r.ok).toBe(false);
  });

  it('asks the database what follows the end, with the paid deadline', async () => {
    const calls: unknown[] = [];
    const supabase = buildSupabaseStub({
      selectAccess: { data: { id: 'a-1', subscription_id: 'sub-1' }, error: null },
      onRelease: (args) => calls.push(args),
    });
    await expect(revokeUserProductAccessForSubscription(supabase as never, 'u1', 'p1', 'sub-1', '2027-01-01T00:00:00.000Z'))
      .resolves.toEqual({ ok: true });
    expect(calls).toEqual([{ p_access_id: 'a-1', p_subscription_id: 'sub-1', p_paid_until: '2027-01-01T00:00:00.000Z' }]);
  });

  it('returns ok:false when the release errors', async () => {
    const supabase = buildSupabaseStub({
      selectAccess: { data: { id: 'a-1', subscription_id: 'sub-1' }, error: null },
      release: { error: { message: 'connection lost' } },
    });
    const r = await revokeUserProductAccessForSubscription(supabase as never, 'u1', 'p1', 'sub-1');
    expect(r).toEqual({ ok: false, reason: 'access release failed' });
  });
});
