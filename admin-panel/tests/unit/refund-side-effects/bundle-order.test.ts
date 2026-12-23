/** A refunded order gives back the bundle before the components that follow it. */
import { randomUUID } from 'node:crypto';
import { account, administrator, fakeStripe, sql } from '../refund-state/shop';
import { accessEnd, bundle, grantByHand, groupOrder, fullCardRefund, transferRefund } from './kit';
import { beforeAll, describe, expect, it } from 'vitest';

const until = '2099-03-01';
beforeAll(async () => { await administrator(); });

describe.each(['component', 'bundle'] as const)('a bundle held by hand, bought and refunded (%s id first)', first => {
  it('bank transfer: the bundle and its component end on the date given by hand', async () => {
    const email = `side-${randomUUID()}@example.com`, user = await account(email);
    const { main, component } = bundle(first);
    grantByHand(user, main, until);
    const id = randomUUID();
    sql(`INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,amount,currency,status,payment_provider,pricing_snapshot_version,paid_at)
        VALUES('${id}','${main}','${user}','${email}',10000,'PLN','completed','bank_transfer',1,now());
      INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,quantity,unit_price,total_price,currency,product_name)
        VALUES('${id}','${main}','main_product',1,100,100,'PLN','Side bundle');
      SELECT public.snapshot_order_bundle_components('${id}');
      BEGIN; SELECT set_config('sellf.paid_order','${id}',true);
      SELECT public.grant_product_and_bundle_components('${user}','${main}',NULL,'${id}'); COMMIT;`);
    expect([accessEnd(user, main), accessEnd(user, component)]).toEqual(['open', 'open']);
    expect(await transferRefund(id)).toBe(200);
    expect([accessEnd(user, main), accessEnd(user, component)]).toEqual([until, until]);
  });

  it('group order: the participant keeps both until the date given by hand', async () => {
    const email = `side-${randomUUID()}@example.com`, buyer = await account(email);
    const guest = `side-${randomUUID()}@example.com`, participant = await account(guest);
    const { main: recording, component } = bundle(first);
    grantByHand(participant, recording, until);
    const event = bundle('bundle').component;
    const order = groupOrder(buyer, email, event, recording, [guest]);
    expect([accessEnd(participant, recording), accessEnd(participant, component)]).toEqual(['open', 'open']);
    await fullCardRefund(fakeStripe(), order.pi);
    expect([accessEnd(participant, recording), accessEnd(participant, component)]).toEqual([until, until]);
  });
});
