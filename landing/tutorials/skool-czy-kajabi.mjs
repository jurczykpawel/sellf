/** Film and pictures of the post: a monthly membership as a member sees it, and the invite to the group that waits after paying. */
import { createRequire } from 'node:module';

const Stripe = createRequire(new URL('../../admin-panel/package.json', import.meta.url))('stripe');
const slug = 'runners-group';
// The panel starts with this secret when .env.local has none; the film signs Stripe's own events with it.
process.env.STRIPE_WEBHOOK_SECRET ||= 'whsec_film_recording';
let member;
const made = [];

export default {
  data: {
    pl: { currency: 'USD', price: 29, name: 'Grupa biegaczy Marka', about: 'Wspólne treningi i plan na każdy tydzień.', title: 'Witaj w grupie', text: '[Dołącz do grupy biegaczy](https://example.com/grupa-biegaczy)\n\nPlan na pierwszy tydzień: trzy spokojne biegi po 30 minut.' },
    en: { currency: 'USD', price: 29, name: 'Mark’s running group', about: 'Group training and a plan for every week.', title: 'Welcome to the group', text: '[Join the running group](https://example.com/running-group)\n\nYour first week: three easy runs of 30 minutes.' },
  },

  async seed(db, { currency, price, name, about, title, text }) {
    member = `ola.${Date.now() % 100000}@example.com`;
    const items = [{ id: 'invite', type: 'markdown_text', title, order: 0, is_active: true, config: { markdown: text } }];
    const { error } = await db.from('products').insert({
      name, slug, price, currency, description: about, is_active: true, vat_rate: 23,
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
        pl: 'Skool czy Kajabi? A jeśli grupa już działa gdzie indziej i brakuje tylko płatności? Marek prowadzi biegaczy i sprzedaje dostęp w Sellfie za dwadzieścia dziewięć dolarów miesięcznie.',
        en: 'Skool or Kajabi? But what if your group already runs somewhere else and you only need payments? Mark coaches runners and sells access in Sellf for twenty nine dollars a month.',
      },
      shot: { name: 'krok-1-strona', alt: { pl: 'Strona abonamentu na telefonie z ceną 29 dolarów miesięcznie', en: 'A membership page on a phone with a price of 29 dollars a month' } },
      async run(r, { locale, data }) {
        const page = r.page;
        await page.context().clearCookies({ name: /^sb-/ });
        page.setDefaultTimeout(120_000);
        // The group has no picture; its empty frame would fill half of the screen.
        await page.addInitScript(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
          document.adoptedStyleSheets = [sheet];
        });
        const title = page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/p/${slug}`, title);
        await r.look(title);
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, page.getByPlaceholder('you@example.com').first()], 14, 390);
      },
    },
    {
      say: {
        pl: 'Biegaczka wpisuje e-mail i dane karty, a potem płaci. Od teraz opłata pobiera się sama co miesiąc.',
        en: 'A runner types her email and card details and pays. From now on the charge repeats every month.',
      },
      async run(r) {
        const page = r.page;
        const email = page.getByPlaceholder('you@example.com').first();
        await r.type(email, member);
        const who = page.getByPlaceholder(/Kowalski|Doe|Smith/);
        if (await who.count()) await who.first().fill('Ola Nowak');
        const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242');
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const terms = page.getByRole('checkbox', { name: /Zgadzam|I agree/ });
        if (await terms.count()) await terms.first().check();
        const pay = page.locator('form button[type=submit]').last();
        await r.look(pay);
        const before = page.url();
        await r.click(pay, { act: async () => { await pay.click(); await page.waitForURL((url) => url.href !== before, { timeout: 120_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Po zalogowaniu widzi to, co dostają członkowie: zaproszenie do grupy i plan na pierwszy tydzień.',
        en: 'Once signed in, she sees what members get: the invite to the group and the plan for week one.',
      },
      shot: { name: 'krok-2-zaproszenie', alt: { pl: 'Treść dla członka z linkiem z zaproszeniem do grupy', en: 'Member content with the invite link to the group' } },
      async run(r, { locale, data }) {
        const userId = await deliverStripeEvents(r.db);
        await signInMember(r, userId);
        const first = r.page.getByRole('heading', { name: data.title });
        await r.go(`/${locale}/p/${slug}`, first);
        const box = first.locator('xpath=..');
        await r.look(box.getByRole('link').first());
        await r.shot(this.shot.name, [box], 12, 390);
      },
    },
    {
      say: {
        pl: 'Sellf nie bierze od tego prowizji. Rozmowy i maile zostają tam, gdzie Marek już je ma, a serwer i podatki są po jego stronie.',
        en: 'Sellf takes no commission on it. The chats and emails stay where Mark already has them, and he looks after the server and taxes.',
      },
      async run(r, { data }) {
        await r.look(r.page.getByRole('heading', { name: data.title }).locator('xpath=..'));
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
