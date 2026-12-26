/** Film and pictures of the post: Nina's membership as her fan sees it, from the price to the month's material and the renewal date. */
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
      slug: 'pracownia-niny', currency: 'PLN', price: 30, name: 'Pracownia Niny', shop: 'Pracownia Niny', fan: ['zosia', 'Zosia Nowak'],
      about: 'Co miesiąc tapeta na telefon i strony ze szkicownika.', note: 'Styczeń w pracowni', text: 'Tym razem rysuję zimowe okna. Niżej tapeta na telefon i osiem stron ze szkicownika.', file: 'Tapeta i szkice',
    },
    en: {
      slug: 'ninas-studio', currency: 'USD', price: 10, name: 'Nina’s studio', shop: 'Nina’s Studio', fan: ['emma', 'Emma Smith'],
      about: 'A phone wallpaper and sketchbook pages every month.', note: 'January in the studio', text: 'This month I draw winter windows. Below are a phone wallpaper and eight sketchbook pages.', file: 'Wallpaper and sketches',
    },
  },

  async seed(db, { slug, currency, price, name, shop, fan, about, note, text, file, zip = 'january.zip' }) {
    member = `${fan[0]}.${Date.now() % 100000}@example.com`;
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
      if (added.error) throw added.error;
    }
    const items = [
      { id: 'note', type: 'markdown_text', title: note, order: 0, is_active: true, config: { markdown: text } },
      { id: 'file', type: 'download_link', title: file, order: 1, is_active: true, config: { download_url: 'https://drive.google.com/uc?export=download&id=january', file_name: zip } },
    ];
    const { error } = await db.from('products').insert({
      name, slug, price, currency, description: about, is_active: true, ...(currency === 'PLN' && { vat_rate: 23 }),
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
        pl: 'Czy zamiast Patreona możesz mieć płatne członkostwo na własnej stronie? Tak. Nina jest ilustratorką i ma u siebie Pracownię Niny. Cena to trzydzieści złotych miesięcznie, a fanka płaci kartą na tej stronie.',
        en: 'Can you run a paid membership on your own page instead of Patreon? Yes. Nina is an illustrator and has Nina’s studio on her own site. It costs ten dollars a month, and a fan pays by card right there.',
      },
      shot: { name: 'krok-1-strona', alt: { pl: 'Strona członkostwa Niny na telefonie z ceną miesięczną', en: 'Nina’s membership page on a phone with the monthly price' } },
      async run(r, { locale, data }) {
        await hideEmptyFrame(r.page);
        await r.page.context().clearCookies({ name: /^sb-/ });
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.page.goto(`/${locale}/p/${data.slug}`, { timeout: 180_000 });
        const card = r.page.locator('iframe[src*="elements-inner-payment"]');
        // Stripe names the account under the card field, so the frame has to be loaded and masked before the first shot.
        await r.page.frameLocator('iframe[src*="elements-inner-payment"]').locator('input[name="number"]').waitFor({ timeout: 120_000 });
        await mask(r.page, data.shop);
        await r.arrive(title);
        await r.look(title);
        await r.look(card);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, r.page.getByPlaceholder('you@example.com').first()], 24, 390);
      },
    },
    {
      say: {
        pl: 'Po zapłacie ma od razu materiał miesiąca: notkę od Niny i plik z tapetą oraz szkicami. W przyszłym miesiącu Nina dokłada nowy, a fanka znajdzie go w tym samym miejscu.',
        en: 'After paying she has this month’s material right away: a note from Nina and a file with the wallpaper and sketches. Next month Nina adds new ones, in the same place.',
      },
      shot: { name: 'krok-2-material', alt: { pl: 'Materiał miesiąca: notka Niny i plik do pobrania', en: 'The month’s material: Nina’s note and a file to download' } },
      async run(r, { locale, data }) {
        await join(r.page, locale, data);
        const userId = await deliverStripeEvents(r.db);
        await signInMember(r, userId);
        const note = r.page.getByRole('heading', { name: data.note, exact: true });
        await r.go(`/${locale}/p/${data.slug}`, note);
        const block = (title) => r.page.getByText(title, { exact: true }).first().locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
        await r.look(block(data.note));
        await r.look(block(data.file));
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [block(data.note), block(data.file)], 12, 390);
      },
    },
    {
      say: {
        pl: 'W Moich zakupach widzi, kiedy się odnawia, i sama może zrezygnować. Patreon daje czaty i aplikację, a własna strona zostawia Ninie więcej z każdej wpłaty.',
        en: 'Under My Purchases she sees when it renews and can cancel on her own. Patreon gives chats and an app, and her own page leaves Nina more of each payment.',
      },
      shot: { name: 'krok-3-data', alt: { pl: 'Moje zakupy fanki: członkostwo z datą odnowienia', en: 'The fan’s purchases: the membership with its renewal date' } },
      async run(r, { locale, m, data }) {
        const cancel = r.page.getByRole('button', { name: m('myPurchases.subscriptions.cancelButton'), exact: true });
        await r.go(`/${locale}/my-purchases`, cancel);
        const card = cancel.locator('xpath=ancestor::div[contains(@class,"border")][1]');
        // The cursor rests on the name, so the renewal date below it stays readable.
        await r.look(card.getByText(data.name, { exact: true }).first());
        await r.shot(this.shot.name, [card], 10, 390);
      },
    },
  ],
};

/** Stripe names the account behind the test keys; the film shows Nina's shop instead. */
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

/** Off camera: the fan pays with the Stripe test card. */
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

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [sheet];
  });
}
