/** Unpaid orders are limited per address and network; a confirmed account counts its own only. */
import { elapse, h, place, product, signIn } from './kit';
import { db, mail, network } from '../../helpers/shop-checkout';
import { describe, expect, it } from 'vitest';

const ask = (productId: string, email: string, from?: string) => place({ productId, email }, from);
async function foreign(productId: string, email: string, count: number) {
  let from = network(), made = 0;
  for (let i = 0; i < count; i++) {
    if (i % 3 === 0) from = network();
    if ((await ask(productId, email, from)).status === 200) made++;
  }
  return made;
}

describe('limit of unpaid transfer orders', () => {
  it('orders from another network do not stop the owner of the address', async () => {
    const course = await product(), anna = mail('anna');
    expect(await foreign(course.id, anna, 3)).toBe(3);
    expect((await ask(course.id, anna)).status).toBe(200);
  });

  it('a fourth unpaid order from one network is refused and gets no invoice', async () => {
    const course = await product(), email = mail('same'), home = network();
    for (let i = 0; i < 3; i++) expect((await ask(course.id, email, home)).status).toBe(200);
    h.autoInvoice = true;
    expect((await ask(course.id, email, home)).status).toBe(429);
    expect(h.invoiced).toEqual([]);
    const all = await db.from('payment_transactions').select('id,invoices(transaction_id)').eq('customer_email', email).throwOnError();
    expect(all.data).toHaveLength(3);
  });

  it('one address holds at most three times the limit, not less than ten', async () => {
    const course = await product(), email = mail('total');
    expect(await foreign(course.id, email, 10)).toBe(10);
    expect((await ask(course.id, email)).status).toBe(429);
  });

  it('a signed-in buyer counts only the orders of the account', async () => {
    const course = await product(), anna = mail('account');
    expect(await foreign(course.id, anna, 10)).toBe(10);
    await signIn(anna);
    const home = network();
    for (let i = 0; i < 3; i++) expect((await ask(course.id, anna, home)).status).toBe(200);
    expect((await ask(course.id, anna)).status).toBe(429);
  });

  it('orders past their payment term no longer count', async () => {
    const course = await product(), email = mail('expired'), home = network();
    for (let i = 0; i < 3; i++) elapse((await ask(course.id, email, home)).id, 15);
    expect((await ask(course.id, email, home)).status).toBe(200);
  });
});
