/** A rejected code costs an attempt on every route that takes one; a spent budget answers before the code is checked. */
import './mocks';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { coupon, db, embed, mail, network, openCheckout, product, run, transfer, visitor } from '../../helpers/shop-checkout';

let config: Record<string, unknown>;
beforeAll(async () => {
  config = (await db.from('bank_transfer_config').select('*').single()).data!;
  await db.from('bank_transfer_config').update({ bank_transfer_enabled: true, bank_account_holder: `P3B ${run}`,
    bank_account_number: 'PL61109010140000071219812874' }).eq('id', config.id as string).throwOnError();
});
beforeEach(() => {
  vi.stubEnv('RATE_LIMIT_TEST_MODE', 'true');
  vi.stubEnv('TRUSTED_PROXY', 'true');
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
  visitor.ip = network();
});
afterAll(async () => { vi.unstubAllEnvs(); await db.from('bank_transfer_config').update(config).eq('id', config.id as string); });

async function restricted(values: Record<string, unknown> = {}) {
  const course = await product(values);
  const owner = mail('owner');
  const code = await coupon(course.id, { allowed_emails: [owner], usage_limit_global: 100, usage_limit_per_user: 100 });
  return { course, owner, code: code.code };
}
const verify = async (code: string, productId: string, email: string) => {
  const { POST } = await import('@/app/api/coupons/verify/route');
  const { NextRequest } = await import('next/server');
  const response = await POST(new NextRequest('http://localhost:3777/api/coupons/verify', { method: 'POST', body: JSON.stringify({ code, productId, email }), headers: { 'content-type': 'application/json' } }));
  return { status: response.status, body: await response.json() };
};

describe('guessing codes', () => {
  it('answers the checkout the same for every rejected code, five times per code (F-b3107d7cd9)', async () => {
    const { course, code, owner } = await restricted();
    const open = (couponCode: string, email: string) => openCheckout({ productId: course.id, couponCode, email });
    const unknown = await open(`NOPE${run}`, mail('x'));
    const wrong = [];
    for (let i = 0; i < 5; i++) wrong.push(await open(code, mail('wrong')));
    expect(wrong[0].body).toEqual(unknown.body);
    expect(wrong.map(r => r.status)).toEqual([400, 400, 400, 400, 400]);
    expect((await open(code, owner)).status).toBe(429);
  });

  it('limits a network to 30 rejected checkout codes an hour, not the accepted ones', async () => {
    const { course, code, owner } = await restricted();
    for (let i = 0; i < 6; i++) expect((await openCheckout({ productId: course.id, couponCode: code, email: owner })).status).toBe(200);
    for (let i = 0; i < 30; i++) expect((await openCheckout({ productId: course.id, couponCode: `NO${i}${run}`, email: owner })).status).toBe(400);
    expect((await openCheckout({ productId: course.id, couponCode: code, email: owner })).status).toBe(429);
  });

  it('stops answering the storefront check once the code budget is spent (F-7d3788aab1)', async () => {
    const { course, code, owner } = await restricted();
    for (let i = 0; i < 5; i++) await verify(code, course.id, mail('wrong'));
    expect((await verify(code, course.id, owner)).status).toBe(429);
  });

  it('counts a rejected code of a transfer order (KO-e35556db)', async () => {
    const { course, code, owner } = await restricted({ checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person'], bank_transfer_for: ['person'] }] } });
    const order = (email: string) => transfer({ productId: course.id, couponCode: code, email, moduleValues: { buyer: { type: 'person', first_name: 'Ann', last_name: 'Buyer', email } } });
    for (let i = 0; i < 5; i++) expect((await order(mail('wrong'))).status).toBe(400);
    expect((await order(owner)).status).toBe(429);
  });

  it('checks the budget in the embed before the code', async () => {
    const { course, code, owner } = await restricted({ embed_enabled: true });
    for (let i = 0; i < 5; i++) expect((await embed({ productSlug: course.slug, couponCode: code, email: mail('wrong') })).status).toBe(400);
    expect((await embed({ productSlug: course.slug, couponCode: code, email: owner })).status).toBe(429);
  });
});
