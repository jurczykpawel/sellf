/** Film and pictures of the post: a listener subscribes to Mark's bonus episodes, gets the recording, and Mark sees the payment. */
import { pion } from '../scripts/tutorial/pion.mjs';
import { createRequire } from 'node:module';
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';
import { showPayment } from './skad-przychodza-kupujacy.mjs';
import { asPhone, phone } from './test-zakupu-przed-startem.mjs';

const Stripe = createRequire(new URL('../../admin-panel/package.json', import.meta.url))('stripe');
// The panel starts with this secret when .env.local has none; the film signs Stripe's own events with it.
process.env.STRIPE_WEBHOOK_SECRET ||= 'whsec_film_recording';
let listener;
let wide;
const made = [];

export default {
  data: {
    pl: { slug: 'odcinki-dodatkowe', name: 'Odcinki dodatkowe', shop: 'Podcast Marka', fan: ['kuba', 'Kuba Wiśniewski'], about: 'Podcast Marka. Co miesiąc dodatkowy odcinek tylko dla słuchaczy, którzy wspierają.', file: 'Odcinek: styczeń' },
    en: { slug: 'bonus-episodes', name: 'Bonus episodes', shop: 'Mark’s Podcast', fan: ['jake', 'Jake Miller'], about: 'Mark’s Podcast. A bonus episode every month for listeners who support it.', file: 'January episode' },
  },

  async seed(db, { slug, name, shop, fan, about, file }) {
    listener = `${fan[0]}.${Date.now() % 100000}@example.com`;
    // The listeners are in Poland, so both languages sell in złoty.
    const named = await db.from('shop_config').update({ shop_name: shop, default_currency: 'PLN' }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert({ default_currency: 'PLN', shop_name: shop });
      if (added.error) throw added.error;
    }
    const items = [{ id: 'file', type: 'download_link', title: file, order: 0, is_active: true, config: { download_url: 'https://drive.google.com/uc?export=download&id=episode', file_name: 'episode.mp3' } }];
    const { error } = await db.from('products').insert({
      name, slug, price: 40, currency: 'PLN', description: about, is_active: true,
      product_type: 'subscription', recurring_price: 40, billing_interval: 'month', billing_interval_count: 1,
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
        pl: '„Czy Patronite to jedyne wyjście dla podcastu?” Nie. Marek ma u siebie stronę Odcinki dodatkowe. Słuchacz czyta, co dostanie, i płaci czterdzieści złotych miesięcznie. Płaci kartą, bez aplikacji.',
        en: '“Is Patronite the only option for a podcast?” No. Mark has his own Bonus episodes page. A listener reads what they get and pays forty złoty a month, by card, with no app.',
      },
      shot: { name: 'krok-1-strona', alt: { pl: 'Strona „Odcinki dodatkowe” na telefonie z ceną 40 zł miesięcznie', en: 'The bonus episodes page on a phone with a monthly price of PLN 40' } },
      async run(r, { locale, data }) {
        await hideEmptyFrame(r.page);
        wide = await asPhone(r);
        await r.page.context().clearCookies({ name: /^sb-/ });
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.page.goto(`/${locale}/p/${data.slug}`, { timeout: 180_000 });
        // Stripe names the account under the card field, so the frame has to be loaded and masked before the first shot.
        await r.page.frameLocator('iframe[src*="elements-inner-payment"]').locator('input[name="number"]').waitFor({ timeout: 120_000 });
        await mask(r.page, data.shop);
        await r.arrive(title);
        await r.look(title);
        await r.look(r.page.locator('iframe[src*="elements-inner-payment"]'));
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, r.page.getByPlaceholder('you@example.com').first()], 60, phone.width);
      },
    },
    {
      say: {
        pl: 'Po zapłacie od razu dostaje nagranie odcinka. Co miesiąc Marek dokłada nowe w to samo miejsce, a słuchacz ma je pod ręką.',
        en: 'After paying, the listener has the episode recording right away. Every month Mark adds a new one in the same place.',
      },
      shot: { name: 'krok-2-nagranie', alt: { pl: 'Nagranie odcinka dodatkowego po zapłacie, na telefonie', en: 'The bonus episode recording after payment, on a phone' } },
      async run(r, { locale, data }) {
        await join(r.page, locale, data);
        const userId = await deliverStripeEvents(r.db);
        await signInListener(r, userId);
        const file = r.page.getByText(data.file, { exact: true }).first();
        await r.go(`/${locale}/p/${data.slug}`, file);
        const block = file.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
        await r.look(block);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [block], 16, phone.width);
      },
    },
    {
      say: {
        pl: 'U siebie w Płatnościach Marek widzi, kto kupił i ile zapłacił. Nie dopytuje nikogo o przelew.',
        en: 'In Payments Mark sees who bought and how much they paid, without asking anyone.',
      },
      shot: { name: 'krok-3-platnosci', alt: { pl: 'Płatności sprzedawcy: subskrypcja słuchacza na 40 zł', en: 'The seller’s Payments page: a listener’s subscription for PLN 40' } },
      async run(r, { locale, signIn }) {
        await wide();
        await r.page.context().clearCookies({ name: /^sb-/ });
        // A subscription's test mark comes from its invoice, not from the session id.
        if (pion) await r.db.from('payment_transactions').update({ invoice_livemode: true }).eq('customer_email', listener);
        await signIn();
        const row = await showPayment(r, locale, listener);
        await r.look(row);
        // Buyer, amount and status only, so the table stays readable on a phone.
        const table = r.page.locator('table').filter({ hasText: listener }).first();
        await table.evaluate((el) => {
          for (const line of el.querySelectorAll('tr')) [...line.children].forEach((cell, i) => (i < 1 || i > 3) && (cell.style.display = 'none'));
          el.style.cssText = 'width:100%;min-width:0';
          for (const cell of el.querySelectorAll('th,td')) cell.style.padding = '12px 8px';
        });
        await r.look(table);
        await r.shot(this.shot.name, [table], 0, 480);
      },
    },
    {
      say: {
        pl: 'Przy małych wpłatach platforma wychodzi taniej. Przy większych więcej zostaje na własnej stronie.',
        en: 'With small payments a platform costs less. With bigger ones his own page keeps more.',
      },
      async run(r, { locale, data }) {
        wide = await asPhone(r);
        await r.page.context().clearCookies({ name: /^sb-/ });
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.page.goto(`/${locale}/p/${data.slug}`, { timeout: 180_000 });
        await r.page.frameLocator('iframe[src*="elements-inner-payment"]').locator('input[name="number"]').waitFor({ timeout: 120_000 });
        await mask(r.page, data.shop);
        await r.arrive(title);
        await r.look(title);
      },
    },
  ],
};

/** Stripe names the account behind the test keys; the film shows Mark's podcast instead. */
async function mask(page, shop) {
  for (const frame of page.frames().filter((f) => f.url().includes('stripe')))
    await frame.evaluate((shop) => {
      const clean = () => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let node; (node = walker.nextNode()); )
          if (/ sandbox/i.test(node.data)) node.data = node.data.replace(/(autoryzujesz firmę |you authori[sz]e ).+? sandbox/i, `$1${shop}`);
      };
      clean();
      new MutationObserver(clean).observe(document.body, { subtree: true, childList: true, characterData: true });
    }, shop).catch(() => {});
}

/** Off camera: the listener pays with the Stripe test card. */
async function join(page, locale, data) {
  await page.context().clearCookies({ name: /^sb-/ });
  await page.goto(`/${locale}/p/${data.slug}`, { timeout: 180_000 });
  const email = page.getByPlaceholder('you@example.com').first();
  await waitForHydration(email);
  await email.fill(listener);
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

/** The listener's account has no password; the film gives it one instead of opening the mail. */
async function signInListener(r, userId) {
  const { setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const password = 'example-password-2';
  await r.db.auth.admin.updateUserById(userId, { password, email_confirm: true });
  await r.page.context().clearCookies({ name: /^sb-/ });
  await setAuthSession(r.page, listener, password);
}

/** A panel on localhost gets no webhooks: fetch the listener's real test events and deliver them signed, until the subscription is saved. */
async function deliverStripeEvents(db) {
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  for (const deadline = Date.now() + 90_000; Date.now() < deadline; await new Promise((done) => setTimeout(done, 3000))) {
    const customers = (await stripe.customers.list({ email: listener })).data.map((c) => c.id);
    const events = (await stripe.events.list({ limit: 100, created: { gte: Math.floor(Date.now() / 1000) - 600 } })).data
      .filter((e) => customers.includes(e.data.object.customer) && /^(customer\.subscription\.created|invoice\.paid)$/.test(e.type));
    for (const event of events.reverse()) {
      if (event.type.startsWith('customer.')) made.push(event.data.object.id);
      const payload = JSON.stringify(event);
      const signature = await stripe.webhooks.generateTestHeaderStringAsync({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET });
      const response = await fetch('http://localhost:3955/api/webhooks/stripe', { method: 'POST', headers: { 'stripe-signature': signature }, body: payload });
      console.log(`delivered ${event.type}: ${response.status}`);
    }
    const { data: id } = await db.rpc('find_user_id_by_email', { p_email: listener });
    if (id && (await db.from('subscriptions').select('id').eq('user_id', id)).data?.length) return id;
  }
  throw new Error(`no subscription for ${listener} after delivering the events`);
}

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}
