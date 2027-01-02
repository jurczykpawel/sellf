/** Film and pictures of the post: a garden club sold as a monthly subscription, the members' page and the payment in the panel. */
import { createRequire } from 'node:module';
import { showPayment } from './skad-przychodza-kupujacy.mjs';

const Stripe = createRequire(new URL('../../admin-panel/package.json', import.meta.url))('stripe');
// The panel starts with this secret when .env.local has none; the film signs Stripe's own events with it.
process.env.STRIPE_WEBHOOK_SECRET ||= 'whsec_film_recording';
let member;
const made = [];

export default {
  data: {
    pl: {
      slug: 'klub-ogrodniczy', currency: 'PLN', price: 149, vat: 23, name: 'Klub ogrodniczy', who: 'kasia', full: 'Katarzyna Kowalska', shop: 'Ogród Izy',
      about: 'Ogród Izy. Co miesiąc plan prac w ogrodzie i grupa dla członków.', title: 'Witaj w klubie',
      text: '[Dołącz do grupy klubu](https://example.com/klub-ogrodniczy)\n\nW tym miesiącu: przycinanie róż i przygotowanie grządek na wiosnę.',
    },
    en: {
      slug: 'garden-club', currency: 'USD', price: 39, name: 'Garden club', who: 'sarah', full: 'Sarah Smith', shop: 'Grace’s Garden',
      about: 'Grace’s Garden. A monthly garden plan and a group for members.', title: 'Welcome to the club',
      text: '[Join the club group](https://example.com/garden-club)\n\nThis month: pruning roses and getting the beds ready for spring.',
    },
  },

  async seed(db, { slug, currency, price, vat, name, who, shop, about, title, text }) {
    member = `${who}.${Date.now() % 100000}@example.com`;
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
      if (added.error) throw added.error;
    }
    const items = [{ id: 'invite', type: 'markdown_text', title, order: 0, is_active: true, config: { markdown: text } }];
    const { error } = await db.from('products').insert({
      name, slug, price, currency, description: about, is_active: true, ...(vat && { vat_rate: vat }),
      product_type: 'subscription', recurring_price: price, billing_interval: 'month', billing_interval_count: 1,
      content_delivery_type: 'content', content_config: { content_items: items },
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
        pl: 'Gdzie prowadzić płatny klub: w Skool, w Circle, a może grupę już masz? Iza prowadzi klub ogrodniczy. W Sellfie ma stronę klubu i abonament za sto czterdzieści dziewięć złotych miesięcznie.',
        en: 'Where should you run a paid club: Skool, Circle, or is your group already running? Grace runs a garden club. In Sellf she has a club page and a subscription of thirty nine dollars a month.',
      },
      shot: { name: 'krok-1-strona', alt: { pl: 'Strona abonamentu klubu ogrodniczego z ceną 149 złotych miesięcznie', en: 'A garden club membership page with a price of 39 dollars a month' } },
      async run(r, { locale, data }) {
        const page = r.page;
        await page.context().clearCookies({ name: /^sb-/ });
        page.setDefaultTimeout(120_000);
        // A product without a picture would fill the screen with its empty frame.
        await page.addInitScript(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        });
        const title = page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/p/${data.slug}`, title);
        await r.look(title);
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, page.getByText(data.about).first(), page.getByPlaceholder('you@example.com').first()], 14, 390);
      },
    },
    {
      say: {
        pl: 'Klientka płaci kartą i loguje się. Na stronie dla członków ma link do grupy i plan na ten miesiąc.',
        en: 'A customer pays by card and signs in. On the members’ page she finds the link to the group and this month’s plan.',
      },
      shot: { name: 'krok-2-dla-czlonkow', alt: { pl: 'Strona dla członków z linkiem do grupy klubu', en: 'The members’ page with the link to the club group' } },
      async run(r, { locale, data }) {
        const page = r.page;
        // The purchase happens off camera.
        await page.getByPlaceholder('you@example.com').first().fill(member);
        const who = page.getByPlaceholder(/Kowalski|Doe|Smith/);
        if (await who.count()) await who.first().fill(data.full);
        const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242');
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const terms = page.getByRole('checkbox', { name: /Zgadzam|I agree/ });
        if (await terms.count()) await terms.first().check();
        const before = page.url();
        await page.locator('form button[type=submit]').last().click();
        await page.waitForURL((url) => url.href !== before, { timeout: 120_000 });
        await signInMember(r, await deliverStripeEvents(r.db));
        const first = page.getByRole('heading', { name: data.title });
        await r.go(`/${locale}/p/${data.slug}`, first);
        const box = first.locator('xpath=..');
        await r.look(box.getByRole('link').first());
        await r.shot(this.shot.name, [box], 12, 390);
      },
    },
    {
      say: {
        pl: 'Iza widzi tę wpłatę w Płatnościach, ze statusem Zakończona. Kolejne opłaty pobierają się same co miesiąc.',
        en: 'Grace sees that payment in Payments, marked Completed. The next charges come out every month on their own.',
      },
      async run(r, { locale, m, signIn }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const row = await showPayment(r, locale, member);
        await row.getByText(m('admin.payments.transactions.statuses.completed'), { exact: true }).waitFor({ timeout: 60_000 });
        await r.look(row);
      },
    },
    {
      say: {
        pl: 'Rozmowy toczą się w Twojej grupie, a Sellf pilnuje opłat i dostępu. Gdy subskrypcja się kończy, dostęp w sklepie się zamyka.',
        en: 'The conversations happen in your group, while Sellf handles payments and access. When a subscription ends, access in the shop closes.',
      },
      async run(r) {
        await r.look(r.page.locator('table'));
      },
    },
  ],
};

/** The member's account has no password; the film gives it one instead of opening the mail. */
async function signInMember(r, userId) {
  const { setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const password = 'example-password-2';
  await r.db.auth.admin.updateUserById(userId, { password, email_confirm: true });
  await r.page.context().clearCookies({ name: /^sb-/ });
  await setAuthSession(r.page, member, password);
}

/** A panel on localhost gets no webhooks: fetch the member's real test events and deliver them signed, until the subscription is saved. */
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
