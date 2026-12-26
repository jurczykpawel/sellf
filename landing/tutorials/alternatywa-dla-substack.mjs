import { prepareCheckout, seedProduct, editDelivery, saveProduct } from './bezpieczne-pliki-do-pobrania.mjs';
import { createRequire } from 'node:module';
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';

const Stripe = createRequire(new URL('../../admin-panel/package.json', import.meta.url))('stripe');
// The panel starts with this secret when .env.local has none; the film signs Stripe's own events with it.
process.env.STRIPE_WEBHOOK_SECRET ||= 'whsec_film_recording';
let member;
const made = [];

export default {
  data: {
    pl: {
      slug: 'ogrod', currency: 'PLN', price: 20, name: 'Ogród co tydzień', shop: 'Ogród Igora', fan: ['jan', 'Jan Nowak'],
      about: 'Co tydzień nowy artykuł o warzywach.', note: 'Kiedy siać rzodkiewkę?',
      text: 'Wysiewam po jednym krótkim rzędzie co tydzień. **Po co ta przerwa?** Żeby mieć rzodkiewkę do śniadania przez kilka tygodni.',
    },
    en: {
      slug: 'garden', currency: 'USD', price: 5, name: 'Weekly Garden', shop: 'Ian’s Garden', fan: ['jack', 'Jack Smith'],
      about: 'A new article about growing vegetables every week.', note: 'When should I sow radishes?',
      text: 'I sow one short row every week. **Why wait between rows?** That way I get fresh radishes for breakfast for several weeks.',
    },
  },

  async seed(db, data) {
    member = `${data.fan[0]}.${Date.now()}@example.com`;
    await seedProduct(db, data, {
      product_type: 'subscription', recurring_price: data.price, billing_interval: 'month', billing_interval_count: 1,
      content_config: { content_items: [] },
    });
  },

  async close() {
    for (const id of new Set(made)) await new Stripe(process.env.STRIPE_SECRET_KEY).subscriptions.cancel(id);
    made.length = 0;
  },

  steps: [
    {
      say: {
        pl: 'Gdzie po przeprowadzce z Substacka mam wrzucać nowe artykuły dla płacących czytelników? Igor ma w Sellfie Ogród co tydzień za dwadzieścia złotych miesięcznie. Otwiera produkt i wybiera Co dostaje klient.',
        en: 'Where do I put new articles for paying readers after leaving Substack? Ian sells access to Weekly Garden for five dollars a month. He opens the product in Sellf and chooses What the buyer gets.',
      },
      async run(r, { locale, data, m }) {
        await editDelivery(r, locale, data, m);
      },
    },
    {
      say: {
        pl: 'Dzisiaj pisze o tym, kiedy siać rzodkiewkę. Dodaje element treści, wybiera tekst w formacie Markdown, wpisuje tytuł i wkleja cały artykuł. Teraz wystarczy zapisać produkt.',
        en: 'Today he’s writing about when to sow radishes. He adds a content item, chooses Markdown text, types the headline and pastes in the article. Then he saves the product.',
      },
      async run(r, { data, m }) {
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.addContentItem') }));
        const row = r.page.getByTestId('content-item').last();
        await r.select(row.getByRole('combobox', { name: m('admin.products.form.contentType') }), 'markdown_text');
        await r.type(row.getByPlaceholder(m('admin.products.form.title'), { exact: true }), data.note);
        await r.type(row.getByRole('textbox', { name: m('admin.products.form.markdownContent') }), data.text);
        await r.look(row.getByTestId('markdown-preview'));
        await saveProduct(r, m);
      },
    },
    {
      say: {
        pl: 'Czytelnik po zapłacie loguje się i tutaj czyta nowy artykuł. A skąd wie, że już jest? Igor wysyła mu link w newsletterze. Do wysyłki używa osobnego programu, bo Sellf newsletterów nie wysyła.',
        en: 'Once a reader pays and signs in, here’s the article. How does the reader know it’s ready? Ian sends a link in his newsletter. He uses a separate email service because Sellf doesn’t send newsletters.',
      },
      shot: { name: 'krok-1', alt: { pl: 'Artykuł Igora o wysiewie rzodkiewki na stronie czytelnika', en: 'Ian’s article about sowing radishes on the subscriber’s page' } },
      async run(r, { locale, data }) {
        // Checkout stays off camera. Only the signed-in article enters the film.
        await prepareCheckout(r.page, data.shop);
        await join(r.page, locale, data);
        await signInMember(r, await deliverStripeEvents(r.db));
        const note = r.page.getByRole('heading', { name: data.note, exact: true });
        await r.go(`/${locale}/p/${data.slug}`, note);
        const block = note.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
        await r.look(block);
        await r.look(r.page.getByRole('heading', { name: data.name, exact: true }).first());
        await r.look(block);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [block], 12, 410);
      },
    },
  ],
};

async function join(page, locale, data) {
  await page.context().clearCookies({ name: /^sb-/ });
  await page.goto(`/${locale}/p/${data.slug}`, { timeout: 180_000 });
  const email = page.getByPlaceholder('you@example.com').first();
  await waitForHydration(email);
  await email.fill(member);
  const who = page.getByPlaceholder(/Kowalski|Doe|Smith/);
  if (await who.count()) await who.first().fill(data.fan[1]);
  const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
  await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
  await card.locator('input[name="expiry"]').fill('12/34');
  await card.locator('input[name="cvc"]').fill('123');
  const terms = page.getByRole('checkbox', { name: /Zgadzam|I agree/ });
  if (await terms.count()) await terms.first().check();
  const before = page.url();
  await page.locator('form button[type=submit]').last().click();
  await page.waitForURL((url) => url.href !== before, { timeout: 120_000 });
}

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
