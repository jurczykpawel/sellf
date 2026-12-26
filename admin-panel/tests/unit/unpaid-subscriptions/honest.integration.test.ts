/** A buyer who pays gets one account, one row, access and one subscription.created, in either event order. */
import { accounts, checkout, cleanup, confirm, plan, rows, sent, signedInAccount } from './shop';
import { hasAccess } from '../subscription-terms/shop';
import { afterAll, describe, expect, it } from 'vitest';

afterAll(cleanup);

const kinds = [
  { name: 'pay what you want', values: { allow_custom_price: true, custom_price_min: 5 }, amount: 20, live: 'active' },
  { name: 'fixed price', values: {}, amount: undefined, live: 'active' },
  { name: 'fixed price with a trial', values: { trial_days: 7 }, amount: undefined, live: 'trialing' },
] as const;

describe.each(['guest', 'signed-in'] as const)('%s buyer', who => {
  describe.each(kinds)('$name', ({ values, amount, live }) => {
    it.each(['subscription events first', 'invoice first'] as const)('%s', async order => {
      const product = await plan(values);
      const buyer = who === 'signed-in' ? await signedInAccount() : undefined;
      const sub = await checkout(product, { buyer, amount });
      const trial = live === 'trialing';
      const starts = trial ? 'trialing' : 'incomplete';
      sub.state.status = live;
      if (order === 'subscription events first') {
        expect(await sub.created(starts)).toMatchObject({ processed: true });
        if (!trial) expect(await sub.updated('incomplete')).toMatchObject({ processed: true });
        expect(await sub.paid()).toMatchObject({ processed: true });
      } else {
        expect(await sub.paid()).toMatchObject({ processed: true });
        if (!trial) expect(await sub.updated('incomplete')).toMatchObject({ processed: true });
        expect(await sub.created(starts)).toMatchObject({ processed: true });
      }
      expect(accounts(sub.email)).toBe(1);
      expect(await rows(sub.id)).toBe(1);
      // A guest's access opens once the address is confirmed, as before.
      confirm(sub.email);
      expect(hasAccess(sub.email, product.id)).toBe(true);
      expect((await sent(product)).filter(e => e.event === 'subscription.created')).toEqual([{ event: 'subscription.created', status: live }]);
    });
  });
});
