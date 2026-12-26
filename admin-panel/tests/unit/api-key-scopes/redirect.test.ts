/** A key without a buyer-data scope cannot make the shop forward buyer data to another site. */
import { call, db, makeAdmin, makeKey, makeProduct, session, tag } from './shop';
import { beforeAll, describe, expect, it } from 'vitest';
import { POST as createProduct } from '@/app/api/v1/products/route';
import { PATCH as patchProduct } from '@/app/api/v1/products/[id]/route';

let admin: Awaited<ReturnType<typeof makeAdmin>>;
const keys: Record<string, string | null> = { narrow: '', full: '', session: null };
const outside = 'https://elsewhere.example/thanks';

beforeAll(async () => {
  admin = await makeAdmin();
  keys.narrow = (await makeKey(admin.adminId, ['products:write'])).key;
  keys.full = (await makeKey(admin.adminId, ['products:write', 'payments:read'])).key;
});

async function patch(who: string, stored: Record<string, unknown>, body: Record<string, unknown>) {
  const product = await makeProduct(stored);
  session.sessionUser = who === 'session' ? { id: admin.userId, email: admin.email } : null;
  try {
    const response = await call(patchProduct, keys[who], { method: 'PATCH', id: product.id, body });
    const row = await (await db()).from('products').select('price, success_redirect_url, pass_params_to_redirect').eq('id', product.id).single();
    return { status: response.status, row: row.data! };
  } finally { session.sessionUser = null; }
}
const set = { success_redirect_url: outside, pass_params_to_redirect: true };

describe('product redirect written by API key', () => {
  it.each([
    ['address added while forwarding is on', { pass_params_to_redirect: true }, { success_redirect_url: outside }],
    ['forwarding switched on over an outside address', { success_redirect_url: outside }, { pass_params_to_redirect: true }],
    ['both at once', {}, set],
  ])('refuses without a buyer-data scope: %s', async (_name, stored, body) => {
    const result = await patch('narrow', stored, body);
    expect(result.status).toBe(403);
    expect(result.row).toMatchObject({ success_redirect_url: null, pass_params_to_redirect: false, ...stored });
  });
  it.each([
    ['price of a product whose redirect the seller set', set, { price: 25 }],
    ['the same redirect sent back with a new price', set, { ...set, price: 25 }],
    ['outside address without forwarding', {}, { success_redirect_url: outside }],
    ['a page of the shop with forwarding', {}, { success_redirect_url: '/thanks', pass_params_to_redirect: true }],
    ['forwarding switched off', set, { pass_params_to_redirect: false }],
  ])('allows without a buyer-data scope: %s', async (_name, stored, body) => {
    expect((await patch('narrow', stored, body)).status).toBe(200);
  });
  it.each(['full', 'session'])('%s sets an outside redirect as before', async who => {
    const result = await patch(who, {}, set);
    expect(result.status).toBe(200);
    expect(result.row).toMatchObject(set);
  });
  it('a new product follows the same rule', async () => {
    const body = () => ({ name: `new ${tag()}`, slug: `scopes-new-${tag()}`, price: 10, currency: 'USD', ...set });
    expect((await call(createProduct, keys.narrow, { method: 'POST', body: body() })).status).toBe(403);
    const created = await call(createProduct, keys.full, { method: 'POST', body: body() });
    expect(created.status).toBe(201);
    await (await db()).from('products').delete().eq('id', created.body.data.id);
  });
});
