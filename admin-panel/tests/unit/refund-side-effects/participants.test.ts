/** A participant of a refunded group order loses what the order gave, whatever the bundle holds now. */
import { randomUUID } from 'node:crypto';
import { account, administrator, fakeStripe, product, sql } from '../refund-state/shop';
import { accessEnd, bundle, fullCardRefund, groupOrder } from './kit';
import { beforeAll, describe, expect, it } from 'vitest';

beforeAll(async () => { await administrator(); });

async function sold() {
  const email = `side-${randomUUID()}@example.com`, buyer = await account(email);
  const guest = `side-${randomUUID()}@example.com`, participant = await account(guest);
  const { main: recording, component } = bundle('bundle');
  const order = groupOrder(buyer, email, product('Side event'), recording, [guest]);
  expect([accessEnd(participant, recording), accessEnd(participant, component)]).toEqual(['open', 'open']);
  return { order, guest, participant, recording, component };
}
const takeOut = (recording: string) => sql(`DELETE FROM public.bundle_items WHERE bundle_product_id='${recording}';`);

describe('a full refund of a group order', () => {
  it('takes a component the seller removed from the bundle after the sale', async () => {
    const { order, participant, recording, component } = await sold();
    takeOut(recording);
    await fullCardRefund(fakeStripe(), order.pi);
    expect([accessEnd(participant, recording), accessEnd(participant, component)]).toEqual(['none', 'none']);
  });

  it('takes a component named only by the terms the order saved for the participant', async () => {
    const { order, participant, recording, component } = await sold();
    sql(`DELETE FROM public.order_bundle_components WHERE transaction_id='${order.id}';
      UPDATE public.payment_transactions SET bundle_components_recorded_at=NULL WHERE id='${order.id}';`);
    takeOut(recording);
    await fullCardRefund(fakeStripe(), order.pi);
    expect([accessEnd(participant, recording), accessEnd(participant, component)]).toEqual(['none', 'none']);
  });

  it('keeps the component the participant also bought alone', async () => {
    const { order, guest, participant, recording, component } = await sold();
    const own = randomUUID();
    sql(`INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,session_id,amount,currency,status,pricing_snapshot_version,paid_at)
        VALUES('${own}','${component}','${participant}','${guest}','cs_test_${own.replaceAll('-', '')}',10000,'PLN','completed',1,now());
      BEGIN; SELECT set_config('sellf.paid_order','${own}',true);
      SELECT public.grant_product_and_bundle_components('${participant}','${component}',NULL,'${own}'); COMMIT;`);
    takeOut(recording);
    await fullCardRefund(fakeStripe(), order.pi);
    expect([accessEnd(participant, recording), accessEnd(participant, component)]).toEqual(['none', 'open']);
  });
});
