/** Film and pictures of the post: a monthly membership, from its price to the member's cancel button. */
import { createRequire } from 'node:module';

const Stripe = createRequire(new URL('../../admin-panel/package.json', import.meta.url))('stripe');
const slug = 'club';
// The panel starts with this secret when .env.local has none; the film signs Stripe's own events with it.
process.env.STRIPE_WEBHOOK_SECRET ||= 'whsec_film_recording';
let member;
const made = [];

export default {
  data: {
    pl: { name: 'Klub rysunku', price: 39, currency: 'PLN' },
    en: { name: 'Drawing club', price: 10, currency: 'USD' },
  },

  async seed(db, { name, price, currency }) {
    member = `ola.${Date.now() % 100000}@example.com`;
    const { error } = await db.from('products').insert({
      name, slug, price, currency, description: name, is_active: true, vat_rate: 23,
      product_type: 'subscription', recurring_price: price, billing_interval: 'month', billing_interval_count: 1,
    });
    if (error) throw error;
  },

  /** The test subscriptions made for the film do not stay on the Stripe account. */
  async close() {
    for (const id of made) await new Stripe(process.env.STRIPE_SECRET_KEY).subscriptions.cancel(id).catch(() => {});
  },

  steps: [
    {
      say: {
        pl: 'Jak sprzedawać członkostwo płatne co miesiąc? Ania ustawia w produkcie cenę cykliczną i okres: miesiąc. Do tego siedem dni próbnych.',
        en: 'How do you sell a membership paid every month? Anna sets a recurring price on the product, billed monthly, with a seven day trial.',
      },
      shot: { name: 'krok-1-cena', alt: { pl: 'Ustawienia abonamentu: cena cykliczna, miesiąc i okres próbny', en: 'Subscription settings: recurring price, month and trial period' } },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        const price = r.page.locator('#recurring_price');
        await r.look(price);
        const trial = r.page.locator('#trial_days');
        await r.type(trial, '7');
        await r.shot(this.shot.name, [price.locator('xpath=ancestor::div[2]'), r.page.locator('#billing_interval').locator('xpath=ancestor::div[2]'), trial.locator('xpath=..')], 10, 440);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        const act = async () => {
          await save.click();
          await save.waitFor({ state: 'detached' });
        };
        await r.click(save, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'Ola dołącza: podaje e-mail i kartę. Dziś nic nie płaci, pierwsza opłata przyjdzie po tygodniu, a potem co miesiąc.',
        en: 'Ola joins with her email and card. She pays nothing today; the first charge comes after a week, then every month.',
      },
      async run(r, { locale }) {
        const page = r.page;
        await page.context().clearCookies({ name: /^sb-/ });
        page.setDefaultTimeout(120_000);
        const email = page.getByPlaceholder('you@example.com').first();
        await r.go(`/${locale}/p/${slug}`, email);
        await r.type(email, member);
        const name = page.getByPlaceholder(/Kowalski|Doe|Smith/);
        if (await name.count()) await name.first().fill('Ola Nowak');
        const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242');
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const terms = page.getByRole('checkbox', { name: /Zgadzam|I agree/ });
        if (await terms.count()) await terms.first().check();
        const pay = page.locator('form button[type=submit]').last();
        await r.look(pay);
        const before = page.url();
        const act = async () => {
          await pay.click();
          await page.waitForURL((url) => url.href !== before, { timeout: 120_000 });
        };
        await r.click(pay, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'W Moich zakupach Ola widzi swój abonament, datę i przycisk Anuluj subskrypcję. Rezygnuje sama, a dostęp ma do końca okresu.',
        en: 'Under My Purchases Ola sees her membership, the date and the Cancel subscription button. She can leave on her own and keeps access until the period ends.',
      },
      shot: { name: 'krok-2-czlonek', alt: { pl: 'Moje zakupy członka: aktywna subskrypcja i przycisk Anuluj subskrypcję', en: 'Member’s purchases: an active subscription with the Cancel subscription button' } },
      async run(r, { locale, m }) {
        const userId = await deliverStripeEvents(r.db);
        const { setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
        const password = 'example-password-2';
        await r.db.auth.admin.updateUserById(userId, { password, email_confirm: true });
        await r.page.context().clearCookies({ name: /^sb-/ });
        await setAuthSession(r.page, member, password);
        const cancel = r.page.getByRole('button', { name: m('myPurchases.subscriptions.cancelButton'), exact: true });
        await r.go(`/${locale}/my-purchases`, cancel);
        const card = cancel.locator('xpath=ancestor::div[contains(@class,"border")][1]');
        await r.look(card);
        await r.shot(this.shot.name, [r.page.getByRole('heading', { name: m('myPurchases.subscriptions.title'), exact: true }), card], 10, 390);
        await r.click(cancel, { wide: true });
        await r.look(r.page.getByRole('dialog'));
      },
    },
  ],
};

/** A panel on localhost gets no webhooks: fetch the member's real test events and deliver them signed, until the subscription is saved. Access follows once the email is confirmed. */
async function deliverStripeEvents(db) {
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  for (const deadline = Date.now() + 90_000; Date.now() < deadline; await new Promise((done) => setTimeout(done, 3000))) {
    const customers = (await stripe.customers.list({ email: member })).data.map((c) => c.id);
    const events = (await stripe.events.list({ limit: 100, created: { gte: Math.floor(Date.now() / 1000) - 600 } })).data
      .filter((e) => customers.includes(e.data.object.customer) && /^(customer\.subscription\.created|invoice\.paid)$/.test(e.type));
    for (const event of events.reverse()) {
      if (event.type.startsWith('customer.')) made.push(event.data.object.id);
      const payload = JSON.stringify(event);
      const signature = await stripe.webhooks.generateTestHeaderStringAsync({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET });
      const response = await fetch('http://localhost:3955/api/webhooks/stripe', { method: 'POST', headers: { 'stripe-signature': signature }, body: payload });
      console.log(`delivered ${event.type}: ${response.status}`);
    }
    const { data: id } = await db.rpc('find_user_id_by_email', { p_email: member });
    if (id && (await db.from('subscriptions').select('id').eq('user_id', id)).data?.length) return id;
  }
  throw new Error(`no subscription for ${member} after delivering the events`);
}
