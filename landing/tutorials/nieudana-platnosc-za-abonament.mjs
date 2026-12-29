/** Film and pictures of the post: days of access after a failed renewal. A Stripe test clock makes a real failed charge. */
import { createRequire } from 'node:module';

const Stripe = createRequire(new URL('../../admin-panel/package.json', import.meta.url))('stripe');
// The panel starts with this secret when .env.local has none; the film signs Stripe's own events with it.
process.env.STRIPE_WEBHOOK_SECRET ||= 'whsec_film_recording';
const password = 'example-password-2';
const day = 86_400;
const clocks = [];
let stripe, sub;

export default {
  data: {
    pl: { shop: 'Klub Magdy', slug: 'klub-robotek', name: 'Klub robótek', price: 39, currency: 'PLN', email: 'basia@example.com', member: 'Basia Kot' },
    en: { shop: 'Megan’s Club', slug: 'knitting-club', name: 'Knitting club', price: 12, currency: 'USD', email: 'beth@example.com', member: 'Beth Hill' },
  },

  /** Basia joined a month and a day ago: the renewal is due, so advancing the clock charges her card. */
  async seed(db, data) {
    stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
    const shop = await db.from('shop_config').update({ shop_name: data.shop }).not('id', 'is', null);
    if (shop.error) throw shop.error;
    const product = await db.from('products').insert({
      slug: data.slug, name: data.name, description: data.name, price: data.price, currency: data.currency, is_active: true,
      ...(data.currency === 'PLN' ? { vat_rate: 23 } : {}),
      product_type: 'subscription', recurring_price: data.price, billing_interval: 'month', billing_interval_count: 1,
      content_delivery_type: 'content',
      content_config: { content_items: [{ id: 'patterns', title: data.name, order: 0, is_active: true, type: 'markdown_text', config: { markdown: data.name } }] },
    }).select('id').single();
    if (product.error) throw product.error;
    const user = await db.auth.admin.createUser({ email: data.email, password, email_confirm: true });
    if (user.error) throw user.error;
    const clock = await stripe.testHelpers.testClocks.create({ frozen_time: Math.floor(Date.now() / 1000) - 32 * day });
    clocks.push(clock.id);
    const customer = await stripe.customers.create({ email: data.email, name: data.member, test_clock: clock.id });
    await setCard(customer.id, 'pm_card_visa');
    const price = await stripe.prices.create({
      currency: data.currency.toLowerCase(), unit_amount: data.price * 100, recurring: { interval: 'month' },
      product_data: { name: data.name }, metadata: { sellf_product_id: product.data.id },
    });
    sub = await stripe.subscriptions.create({ customer: customer.id, items: [{ price: price.id }], metadata: { product_id: product.data.id } });
    await deliver(db, ['customer.subscription.created', 'invoice.paid'], async () =>
      (await db.from('user_product_access').select('id').eq('user_id', user.data.user.id)).data?.length);
  },

  async close() {
    for (const id of clocks) await stripe.testHelpers.testClocks.del(id).catch(() => {});
  },

  steps: [
    {
      say: {
        pl: 'Magda prowadzi klub robótek za trzydzieści dziewięć złotych miesięcznie. W produkcie, w polu Dostęp po nieudanej płatności (dni), wpisuje czternaście i zapisuje. Tyle dni daje klubowiczkom na nową kartę.',
        en: 'Megan runs a knitting club for twelve dollars a month. On the product, in Access after a failed payment (days), she types fourteen and saves. That is how long members have to add a new card.',
      },
      shot: { name: 'dni-dostepu', alt: { pl: 'Pole Dostęp po nieudanej płatności (dni) z liczbą 14', en: 'Access after a failed payment (days) field set to 14' } },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        const days = r.page.locator('#payment_grace_days');
        await r.look(days);
        await r.type(days, '14');
        await r.shot(this.shot.name, [r.page.locator('label[for="payment_grace_days"]'), days.locator('xpath=..')], 12, 440);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        await r.click(save, { act: async () => { await save.click(); await save.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Potem Basi nie przechodzi karta przy odnowieniu. Basia ma wygasłą kartę, ale dalej otwiera wzory, a w Moich zakupach widzi przy abonamencie Zaległe płatności.',
        en: 'Then Beth’s card fails at the renewal. Her card has expired, yet Beth still opens the patterns, and under My Purchases the subscription says Past due.',
      },
      shot: { name: 'zalegla', alt: { pl: 'Moje zakupy Basi: abonament ze stanem Zaległe płatności', en: 'Beth’s purchases: a subscription marked Past due' } },
      async run(r, { locale, data, m }) {
        await setCard(sub.customer, 'pm_card_chargeCustomerFail');
        await advance(Math.floor(Date.now() / 1000));
        await deliver(r.db, ['invoice.payment_failed', 'customer.subscription.updated'], async () =>
          (await r.db.from('subscriptions').select('unpaid_access_expires_at').eq('stripe_subscription_id', sub.id).single()).data?.unpaid_access_expires_at);
        const { setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
        await r.page.context().clearCookies({ name: /^sb-/ });
        await setAuthSession(r.page, data.email, password);
        const content = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/p/${data.slug}`, content);
        await r.look(content);
        await purchases(r, locale, m, this.shot.name, m('myPurchases.subscriptions.status.past_due'));
      },
    },
    {
      say: {
        pl: 'Basia podaje nową kartę przez link z maila od Stripe i płatność przechodzi. W Moich zakupach abonament jest znów aktywny, a Magda nie musiała nic klikać.',
        en: 'Beth enters a new card through the link in Stripe’s email, and the payment goes through. Under My Purchases the subscription is active again, and Megan did not have to click anything.',
      },
      shot: { name: 'oplacona', alt: { pl: 'Moje zakupy Basi: abonament znów aktywny', en: 'Beth’s purchases: the subscription is active again' } },
      async run(r, { locale, m }) {
        await setCard(sub.customer, 'pm_card_visa');
        const open = await stripe.invoices.list({ subscription: sub.id, status: 'open', limit: 1 });
        await stripe.invoices.pay(open.data[0].id);
        await deliver(r.db, ['invoice.paid', 'customer.subscription.updated'], async () =>
          (await r.db.from('subscriptions').select('status').eq('stripe_subscription_id', sub.id).single()).data?.status === 'active');
        await purchases(r, locale, m, this.shot.name, m('myPurchases.subscriptions.status.active'));
      },
    },
  ],
};

async function setCard(customer, method) {
  const attached = await stripe.paymentMethods.attach(method, { customer });
  await stripe.customers.update(customer, { invoice_settings: { default_payment_method: attached.id } });
}

async function advance(time) {
  const id = clocks.at(-1);
  await stripe.testHelpers.testClocks.advance(id, { frozen_time: time });
  for (let attempt = 0; attempt < 60; attempt++) {
    await new Promise((done) => setTimeout(done, 3000));
    if ((await stripe.testHelpers.testClocks.retrieve(id)).status === 'ready') return;
  }
  throw new Error('test clock did not finish');
}

/** My Purchases with the subscription card, framed for the picture. */
async function purchases(r, locale, m, name, status) {
  const title = r.page.getByRole('heading', { name: m('myPurchases.subscriptions.title'), exact: true });
  await r.go(`/${locale}/my-purchases`, title);
  const badge = r.page.getByText(status, { exact: true }).first();
  await r.look(badge);
  await r.shot(name, [title, badge.locator('xpath=ancestor::div[contains(@class,"border")][1]')], 10, 390);
}

/** A panel on localhost gets no webhooks: deliver the customer's real test events, signed, until `done`. */
async function deliver(db, types, done) {
  const sent = new Set();
  for (const deadline = Date.now() + 90_000; Date.now() < deadline; await new Promise((next) => setTimeout(next, 3000))) {
    const events = (await stripe.events.list({ limit: 100 })).data
      .filter((e) => e.data.object.customer === sub.customer && types.includes(e.type) && !sent.has(e.id));
    for (const event of events.reverse()) {
      sent.add(event.id);
      const payload = JSON.stringify(event);
      const signature = await stripe.webhooks.generateTestHeaderStringAsync({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET });
      const response = await fetch('http://localhost:3955/api/webhooks/stripe', { method: 'POST', headers: { 'stripe-signature': signature }, body: payload });
      console.log(`delivered ${event.type}: ${response.status}`);
    }
    if (await done()) return;
  }
  throw new Error(`the shop did not take ${types.join(', ')}`);
}
