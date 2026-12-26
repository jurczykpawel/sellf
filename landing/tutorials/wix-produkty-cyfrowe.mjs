import { baseUrl } from '../scripts/tutorial/env.mjs';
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
      slug: 'klub-jogi', currency: 'USD', price: 20, name: 'Klub jogi', shop: 'Studio Kasi', fan: ['ola', 'Ola Nowak'],
      about: 'Studio Kasi. Nowe zajęcia co tydzień.', note: 'Pierwsze zajęcia', text: 'Przygotuj matę i dwa klocki. Zaczynamy na siedząco.', file: 'Poranna joga', button: 'Dołącz do klubu',
    },
    en: {
      slug: 'yoga-club', currency: 'USD', price: 20, name: 'Yoga club', shop: 'Kate’s Studio', fan: ['emma', 'Emma Smith'],
      about: 'Kate’s Studio. A new class every week.', note: 'Your first class', text: 'Grab your mat and two blocks. We’ll start seated.', file: 'Morning yoga', button: 'Join the club',
    },
  },

  async seed(db, { slug, currency, price, name, shop, fan, about, note, text, file }) {
    member = `${fan[0]}.${Date.now() % 100000}@example.com`;
    const named = await db.from('shop_config').update({ shop_name: shop, default_currency: currency }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
      if (added.error) throw added.error;
    }
    const items = [
      { id: 'note', type: 'markdown_text', title: note, order: 0, is_active: true, config: { markdown: text } },
      { id: 'file', type: 'download_link', title: file, order: 1, is_active: true, config: { download_url: 'https://drive.google.com/uc?export=download&id=yoga', file_name: 'yoga.mp4' } },
    ];
    const { error } = await db.from('products').insert({
      name, slug, price, currency, description: about, is_active: true,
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
        pl: 'Czy mogę zostawić stronę w Wix, a za klub pobierać opłaty gdzie indziej? Zobacz, jak to wygląda u Kasi. Na stronie studia ma przycisk Dołącz do klubu.',
        en: 'Can I keep my Wix site and take membership payments somewhere else? Let’s visit Kate’s yoga studio. She has a Join the club button on her home page.',
      },
      shot: { name: 'krok-1-strona', alt: { pl: 'Strona studia Kasi z przyciskiem Dołącz do klubu', en: 'Kate’s studio page with a Join the club button' } },
      async run(r, { data, locale }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(r.page);
        await r.page.addInitScript(mask, data.shop);
        await r.page.goto('about:blank');
        await r.page.setContent(`<style>body{background:#eceada;color:#213e34;font:18px system-ui}main{margin:28px auto;max-width:570px;padding:32px;background:#faf9f1;border-radius:22px;border-top:8px solid #d28d64}h1{font:48px Georgia;margin:20px 0}a{display:inline-block;background:#245548;color:white;border-radius:30px;padding:14px 26px;text-decoration:none}</style>
          <main>${data.shop}<h1>${data.name}</h1><p>${data.about}</p><a href="${baseUrl}/${locale}/p/${data.slug}">${data.button}</a></main>`);
        await r.look(r.page.locator('main'));
        await r.look(r.page.locator('h1'));
        await r.look(r.page.getByRole('link'));
        await r.shot(this.shot.name, [r.page.locator('main')], 8, 390);
      },
    },
    {
      say: {
        pl: 'Pod przyciskiem jest link do produktu w Sellfie. Klikasz i od razu widzisz, ile zapłacisz za dostęp do zajęć. Dwadzieścia dolarów co miesiąc.',
        en: 'That button links to a product in Sellf. Click it and you can see exactly what you’ll pay for the classes. Twenty dollars a month.',
      },
      async run(r, { data }) {
        const link = r.page.getByRole('link', { name: data.button });
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.click(link, { wide: true, act: async () => {
          await link.click();
          await title.waitFor({ timeout: 120_000 });
          await waitForHydration(r.page.getByPlaceholder('you@example.com').first());
          await r.page.frameLocator('iframe[src*="elements-inner-payment"]').locator('input[name="number"]').waitFor({ timeout: 120_000 });
          await title.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        } });
        await r.look(title);
        await r.look(r.page.getByTestId('order-summary-total').last().locator('..'));
      },
    },
    {
      say: {
        pl: 'Wpisujesz swój adres mailowy i płacisz kartą. Tutaj pokazuję Ci zakup na karcie testowej. Potem potwierdzasz adres w mailu.',
        en: 'Enter your email address and pay by card. I’m using a test card for this purchase. Then confirm your address by email.',
      },
      async run(r, { data, m }) {
        const page = r.page;
        await page.getByPlaceholder('you@example.com').first().fill(member);
        const who = page.getByPlaceholder(m('checkout.fullNamePlaceholder'));
        if (await who.count()) await who.first().fill(data.fan[1]);
        const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
        const number = card.locator('input[name="number"]');
        await number.fill('4242424242424242');
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        await r.look(number);
        const terms = page.getByRole('checkbox', { name: new RegExp(m('checkout.iAgree')) });
        if (await terms.count()) await terms.first().check();
        const pay = page.locator('form button[type=submit]').last();
        await r.look(pay);
        const before = page.url();
        await pay.click();
        await page.waitForURL(url => url.href !== before, { timeout: 120_000 });
      },
    },
    {
      say: {
        pl: 'I już możesz pobrać nagranie porannej jogi. Za tydzień Kasia doda tu kolejne zajęcia. Masz do nich dostęp, dopóki opłacasz klub.',
        en: 'Now you can download the morning yoga recording. Next week Kate will add another class here. You have access as long as you keep paying.',
      },
      shot: { name: 'krok-2-klub', alt: { pl: 'Materiały klubowiczki z nagraniem porannej jogi do pobrania', en: 'Member materials with a morning yoga class recording to download' } },
      async run(r, { locale, data }) {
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
  ],
};

// Install inside every new Stripe frame before it renders its authorization text.
function mask(shop) {
  if (!location.hostname.includes('stripe')) return;
  const clean = () => {
    const walker = document.createTreeWalker(document, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode()); ) {
      const text = node.data.replace(/(autoryzujesz firmę |you authori[sz]e ).+? sandbox/i, '$1' + shop);
      if (text !== node.data) node.data = text;
    }
  };
  new MutationObserver(clean).observe(document, { subtree: true, childList: true, characterData: true });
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
