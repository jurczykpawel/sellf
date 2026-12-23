/** What an honest buyer of a subscription sees: purchase, renewal, cancellation, resume, a new purchase, redelivery. */
import { afterAll, describe, expect, it } from 'vitest';
import { access, cleanup, plan, shop, sql } from './shop';

afterAll(cleanup);

describe('the access of an honest subscriber', () => {
  it('opens on purchase, stays through a renewal, a cancellation at period end and a resume', async () => {
    const s = shop(); const sub = plan(s);
    await sub.bought();
    expect(access(s)).toBe('open');
    await sub.paid();
    await sub.cancelAtPeriodEnd();
    await sub.resume();
    expect(access(s)).toBe('open');
  });

  it('ends with the paid period, also when the end is delivered twice and before an older update', async () => {
    const s = shop(); const sub = plan(s);
    await sub.bought();
    await sub.cancelAtPeriodEnd();
    const older = { ...sub.state };
    await sub.end();
    expect(access(s)).toBe('30');
    await sub.deleted();
    Object.assign(sub.state, older);
    await sub.updated().catch(() => undefined);
    expect(access(s)).toBe('30');
  });

  it('is gone when the subscription ends without a paid period, and a new purchase opens it again', async () => {
    const s = shop(); const first = plan(s);
    first.state.status = 'trialing';
    await first.created();
    await first.end();
    expect(access(s)).toBe('none');
    const second = plan(s);
    await second.bought();
    expect(access(s)).toBe('open');
  });

  it('is linked to the other running subscription when one of two ends', async () => {
    const s = shop(); const first = plan(s); const second = plan(s);
    await first.bought();
    await second.bought();
    await second.end();
    expect(access(s)).toBe('open');
    expect(sql(`SELECT subscription_id FROM public.user_product_access WHERE user_id='${s.buyer}'`)).toBe(first.rowId());
  });
});
