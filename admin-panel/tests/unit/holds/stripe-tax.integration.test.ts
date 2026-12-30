import './mocks';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as config from '@/lib/stripe/checkout-config';
import * as server from '@/lib/supabase/server';
import * as vies from '@/lib/validation/vies';
import { ORIGIN, anonClient, coupon, db, mail, network, openCheckout, orderOf, pay, product, stripe, visitor } from '../../helpers/shop-checkout';

const previousIP = visitor.ip;
beforeEach(async () => {
  visitor.ip = network();
  vi.spyOn(config, 'getCheckoutConfig').mockResolvedValue({ ...await config.getCheckoutConfig(), tax_mode: 'stripe_tax', automatic_tax: { enabled: true } });
});
afterEach(() => { visitor.ip = previousIP; vi.restoreAllMocks(); });

it.each(['valid', 'invalid', 'unavailable'] as const)('saves the guest company and returns the VAT number for Elements when VIES says %s', async status => {
  vi.spyOn(vies, 'checkViesVat').mockResolvedValue(status);
  const create = vi.spyOn(stripe.checkout.sessions, 'create');
  const course = await product({ price: 200, price_includes_vat: false, vat_exempt: false, vat_rate: 23 });
  const email = mail('tax');
  const opened = await openCheckout({ productId: course.id });
  expect(opened.status).toBe(200);
  const vat = 'DE123456789';
  const taxId = status === 'invalid' ? null : vat;
  const invoice = { want: true, mode: 'tax_id', buyer: { tax_id: vat, country: 'DE', company_name: 'Berlin GmbH', address: 'Street 1', city: 'Berlin', postal_code: '10115' } };
  const { POST } = await import('@/app/api/update-payment-metadata/route');
  const preview = await POST(new NextRequest(ORIGIN + '/api/update-payment-metadata?taxPreview=1', {
    method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ productId: course.id, clientSecret: opened.body.clientSecret, bindingToken: opened.body.bindingToken, invoice }),
  }));
  expect(await preview.json()).toEqual({ taxId });
  expect((await orderOf(opened.body.checkoutSessionId)).order_details?.buyer).toBeUndefined();
  expect(await pay(opened, course.id, email, { invoice })).toMatchObject({ status: 200, body: { success: true, taxId } });
  expect((await orderOf(opened.body.checkoutSessionId)).order_details.buyer).toMatchObject({ nip: vat, tax_id_vies: status, stripe_tax_id_used: !!taxId, country: 'DE' });
  expect(create.mock.calls[0][0]).toMatchObject({ tax_id_collection: { enabled: true }, automatic_tax: { enabled: true } });
});

it('settles the revised cart with a quantity, discount, add-on and exclusive tax', async () => {
  const net = { price_includes_vat: false, vat_exempt: false, vat_rate: 23 };
  const course = await product({ ...net, checkout_profile: { v: 1, modules: [{ id: 'quantity', min: 1, max: 5, mode: 'checkout' }] } });
  const extra = await product({ ...net, price: 50 });
  await db.from('order_bumps').insert({ main_product_id: course.id, bump_product_id: extra.id, bump_title: 'Extra', bump_price: 40, is_active: true }).throwOnError();
  const code = await coupon(course.id, { exclude_order_bumps: true, usage_limit_global: null });
  const email = mail('cart');
  const first = await openCheckout({ productId: course.id });
  const { checkoutSessionId, clientSecret, bindingToken } = first.body;
  const changed = await openCheckout({ productId: course.id, clientSecret, bindingToken, bumpProductIds: [extra.id], quantity: 2, couponCode: code.code });
  expect(changed).toMatchObject({ status: 200, body: { checkoutSessionId, amount: 14000 } });
  expect(await pay(changed, course.id, email, { country: 'DE', moduleValues: { quantity: 2 } })).toMatchObject({ status: 200 });
  const details = (await orderOf(checkoutSessionId)).order_details;
  expect(details.stripe_tax_country).toBe('PL');
  expect(details.buyer).toBeUndefined();
  const paid = await db.rpc('process_stripe_payment_completion_with_bump', {
    session_id_param: checkoutSessionId, product_id_param: course.id, customer_email_param: email,
    amount_total: 17220, amount_subtotal_param: 14000, bump_product_ids_param: [extra.id], currency_param: 'PLN', stripe_payment_intent_id: 'pi_' + checkoutSessionId.slice(8),
    coupon_id_param: code.id, cart_version_param: 2,
  }).throwOnError();
  expect(paid.data, JSON.stringify(paid.data)).toMatchObject({ success: true });
  expect(await orderOf(checkoutSessionId)).toMatchObject({ status: 'completed', amount: 17220 });
});

it('checks the organization buyer in the checkout profile even without an opening email', async () => {
  vi.spyOn(vies, 'checkViesVat').mockResolvedValue('invalid');
  const course = await product({ checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['organization'] }] } });
  const email = mail('profile-tax');
  const opened = await openCheckout({ productId: course.id });
  expect(opened.status).toBe(200);
  const buyer = { type: 'organization', email, company_name: 'Beispiel GmbH', nip: 'DE111111111',
    country: 'DE', city: 'Berlin', address: 'Street 1', postal_code: '10115' };
  const saved = await pay(opened, course.id, email, { moduleValues: { buyer } });
  expect(saved).toMatchObject({ status: 200, body: { success: true, taxId: null } });
  expect((await orderOf(opened.body.checkoutSessionId)).order_details.buyer)
    .toMatchObject({ country: 'DE', nip: buyer.nip, tax_id_vies: 'invalid', stripe_tax_id_used: false });
});

it('retains the invoice number but records the choice to calculate without it', async () => {
  vi.spyOn(vies, 'checkViesVat').mockResolvedValue('valid');
  const course = await product();
  const opened = await openCheckout({ productId: course.id });
  const invoice = { want: true, mode: 'tax_id', buyer: { tax_id: 'IE1+23456W', country: 'IE',
    company_name: 'Dublin Ltd', address: 'Street 1', city: 'Dublin', postal_code: 'D02 X285' } };
  expect(await pay(opened, course.id, mail('ie-tax'), { invoice, omitTaxId: true }))
    .toMatchObject({ status: 200, body: { success: true, taxId: null } });
  expect((await orderOf(opened.body.checkoutSessionId)).order_details.buyer)
    .toMatchObject({ nip: invoice.buyer.tax_id, tax_id_vies: 'valid', stripe_tax_id_used: false });
});

/** A signed-in buyer whose account keeps `country`. */
async function signIn(country: string) {
  const email = mail('account');
  const password = 'Tax-country-1!';
  const user = (await db.auth.admin.createUser({ email, password, email_confirm: true })).data.user!;
  await db.from('profiles').upsert({ id: user.id, country }).throwOnError();
  const client = anonClient();
  await client.auth.signInWithPassword({ email, password });
  vi.spyOn(server, 'createClient').mockResolvedValue(client as never);
  return email;
}

const person = { type: 'person', first_name: 'Ann', last_name: 'Buyer' };
const cases = [
  ['guest', undefined, 'PL'], ['account DE', 'DE', 'DE'], ['account with a country name', 'Germany', 'PL'],
].flatMap(([who, account, expected]) => ['no buyer', 'person'].flatMap(profile =>
  ['US', 'none', 'own'].map(sent => ({ who, account, expected, profile, sent }))));

it.each(cases)('$who, $profile profile, request country $sent: the order is taxed for $expected', async ({ account, expected, profile, sent }) => {
  const course = await product({ checkout_profile: { v: 1, modules: [profile === 'person'
    ? { id: 'buyer', types: ['person'] } : { id: 'quantity', min: 1, max: 5, mode: 'checkout' }] } });
  const email = account ? await signIn(account) : mail('guest');
  const opened = await openCheckout({ productId: course.id });
  const country = sent === 'none' ? undefined : sent === 'US' ? 'US' : expected;
  const moduleValues = profile === 'person' ? { buyer: { ...person, email, ...(country && { country }) } } : { quantity: 1 };
  expect(await pay(opened, course.id, email, { moduleValues, ...(country && { country }) })).toMatchObject({ status: 200 });
  const details = (await orderOf(opened.body.checkoutSessionId)).order_details;
  expect(profile === 'person' ? details.buyer.country : details.stripe_tax_country).toBe(expected);
});

it('keeps the submitted person country outside automatic tax', async () => {
  vi.spyOn(config, 'getCheckoutConfig').mockResolvedValue({ ...await config.getCheckoutConfig(), tax_mode: 'local', automatic_tax: { enabled: false } });
  const course = await product({ checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person'] }] } });
  const email = await signIn('DE');
  const opened = await openCheckout({ productId: course.id });
  expect(await pay(opened, course.id, email, { moduleValues: { buyer: { ...person, email } } })).toMatchObject({ status: 200 });
  expect((await orderOf(opened.body.checkoutSessionId)).order_details.buyer.country).toBe('PL');
});
