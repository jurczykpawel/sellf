/** One after-purchase offer per buyer: asking again without a purchase never mints a fresh one. */
import { describe, expect, it } from 'vitest';
import { db, mail } from '../../helpers/shop-checkout';
import { item, sql } from './shop';

async function funnel() {
  const [source, upsell, downsell] = [await item(), await item(), await item()];
  const { error } = await db.from('oto_offers').insert({ source_product_id: source.id, oto_product_id: upsell.id, discount_type: 'percentage', discount_value: 20,
    duration_minutes: 60, downsell_product_id: downsell.id, downsell_discount_type: 'percentage', downsell_discount_value: 30, downsell_duration_minutes: 60 });
  if (error) throw error;
  const purchase = (email: string) => sql(`INSERT INTO public.payment_transactions(product_id,customer_email,session_id,amount,currency,status,payment_provider)
    VALUES('${source.id}','${email}','cs_test_'||replace(gen_random_uuid()::text,'-',''),10000,'PLN','completed','stripe') RETURNING id;`);
  const offer = async (email: string, transaction?: string) => (await db.rpc('generate_oto_coupon', { source_product_id_param: source.id, customer_email_param: email,
    ...(transaction ? { transaction_id_param: transaction } : {}) })).data as { has_oto: boolean; coupon_code?: string; downsell_code?: string; reason?: string };
  const count = (email: string) => Number(sql(`SELECT count(*) FROM public.coupons WHERE allowed_emails = jsonb_build_array('${email}') AND is_oto_coupon;`));
  const expire = (email: string) => sql(`UPDATE public.coupons SET expires_at = now() - interval '1 minute' WHERE allowed_emails = jsonb_build_array('${email}');`);
  return { purchase, offer, count, expire };
}

describe('one offer per buyer', () => {
  it('mints nothing when the offer of a purchase has expired and the product is claimed again', async () => {
    const f = await funnel(), email = mail('paid');
    expect((await f.offer(email, f.purchase(email))).has_oto).toBe(true);
    f.expire(email);
    expect(await f.offer(email)).toMatchObject({ has_oto: false, reason: 'existing_oto_coupon_unavailable' });
    expect(f.count(email)).toBe(2);
  });

  it('hands a valid purchase offer back, with its downsell', async () => {
    const f = await funnel(), email = mail('again');
    const first = await f.offer(email, f.purchase(email));
    expect(await f.offer(email)).toMatchObject({ has_oto: true, coupon_code: first.coupon_code, downsell_code: first.downsell_code });
  });

  it('gives a first free claim an offer and the same one on the next visit', async () => {
    const f = await funnel(), email = mail('free');
    const first = await f.offer(email);
    expect(first.has_oto).toBe(true);
    expect((await f.offer(email)).coupon_code).toBe(first.coupon_code);
    expect(f.count(email)).toBe(2);
  });

  it('gives a second paid purchase its own offer', async () => {
    const f = await funnel(), email = mail('twice');
    const first = await f.offer(email, f.purchase(email));
    f.expire(email);
    const second = await f.offer(email, f.purchase(email));
    expect(second.has_oto).toBe(true);
    expect(second.coupon_code).not.toBe(first.coupon_code);
  });
});
