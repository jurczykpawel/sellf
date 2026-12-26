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
      slug: 'klub-fotografii', currency: 'PLN', price: 149, name: 'Klub fotografii', shop: 'Studio Marty', fan: ['anna', 'Anna Nowak'],
      about: 'Studio Marty. Co miesiąc nowe zadanie i wspólne omówienie zdjęć.',
      group: 'Rozmowy klubowe', label: 'Wejdź do grupy', note: 'Omówienie zdjęć',
      text: '12 stycznia o 19:00. Przynieś jedno zdjęcie zrobione przy oknie.', file: 'Zadanie miesiąca', pdf: 'swiatlo-z-okna.pdf',
    },
    en: {
      slug: 'photo-club', currency: 'USD', price: 39, name: 'Photo club', shop: 'Claire’s Studio', fan: ['anna', 'Anna Smith'],
      about: 'Claire’s Studio. A new assignment and a group photo critique every month.',
      group: 'Club chat', label: 'Join the group', note: 'Photo critique',
      text: 'January 12 at 7 pm. Bring one photo taken by a window.', file: 'Monthly assignment', pdf: 'window-light.pdf',
    },
  },

  async seed(db, { slug, currency, price, name, shop, fan, about, group, label, note, text, file, pdf }) {
    member = `${fan[0]}.${Date.now() % 100000}@example.com`;
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
      if (added.error) throw added.error;
    }
    const items = [
      { id: 'group', type: 'external_link', title: group, order: 0, is_active: true, config: { url: 'https://club.example.com/invite', button_label: label } },
      { id: 'note', type: 'markdown_text', title: note, order: 1, is_active: true, config: { markdown: text } },
      { id: 'file', type: 'download_link', title: file, order: 2, is_active: true, config: { download_url: 'https://drive.google.com/uc?export=download&id=january', file_name: pdf } },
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
        pl: 'Jak pobierać składki za klub fotografii, kiedy grupa już ma swój czat? Marta ustawia w Sellfie sto czterdzieści dziewięć złotych za miesiąc. Anna widzi cenę na stronie klubu.',
        en: 'How can I collect monthly dues when my photo club already has a group chat? Claire sets the price in Sellf at thirty-nine dollars a month. Anna sees the monthly rate on the club page.',
      },
      shot: { name: 'krok-1', alt: { pl: 'Klub fotografii za 149 zł miesięcznie', en: 'Photo club at $39 a month' } },
      async run(r, { locale, data }) {
        await mask(r.page, data.shop);
        await hideEmptyFrame(r.page);
        await r.page.context().clearCookies({ name: /^sb-/ });
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.page.goto(`/${locale}/p/${data.slug}`, { timeout: 180_000 });
        const card = r.page.locator('iframe[src*="elements-inner-payment"]');
        // Stripe names the account under the card field, so the frame has to be loaded and masked before the first shot.
        await r.page.frameLocator('iframe[src*="elements-inner-payment"]').locator('input[name="number"]').waitFor({ timeout: 120_000 });
        await r.arrive(title);
        await r.look(title);
        await r.look(card);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, r.page.getByPlaceholder('you@example.com').first()], 60, 440);
      },
    },
    {
      say: {
        pl: 'Anna płaci kartą i potwierdza swój adres mailowy. Po zalogowaniu widzi przycisk Wejdź do grupy. Tam może od razu pokazać innym swoje zdjęcia.',
        en: 'Anna pays by card and confirms her email address. When she signs in, she sees a button to join the group where members share their photos.',
      },
      async run(r, { locale, data, m }) {
        await join(r, data, m);
        const userId = await deliverStripeEvents(r.db);
        await signInMember(r, userId);
        const group = r.page.getByRole('link', { name: data.label, exact: true });
        await r.go(`/${locale}/p/${data.slug}`, group);
        await r.look(group);
      },
    },
    {
      say: {
        pl: 'A co ma przygotować na spotkanie? Dwunastego stycznia grupa omawia zdjęcia zrobione przy oknie. Tuż pod terminem Anna ma do pobrania plik z zadaniem na ten miesiąc.',
        en: 'What should she bring to the meeting? On January twelfth the club will review photos taken by a window. Right below the date Anna can download this month’s assignment.',
      },
      shot: { name: 'krok-2', alt: { pl: 'Zaproszenie, termin i zadanie miesiąca', en: 'Invitation, meeting date and monthly assignment' } },
      async run(r, { data }) {
        const block = (title) => r.page.getByText(title, { exact: true }).first().locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
        await r.look(block(data.note));
        await r.look(block(data.file));
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [block(data.group), block(data.note), block(data.file)], 12, 440);
      },
    },
  ],
};

async function mask(page, shop) {
  await page.addInitScript(site => {
    if (!location.hostname.includes('stripe')) return;
    document.addEventListener('DOMContentLoaded', () => {
      const clean = () => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let node; (node = walker.nextNode()); ) {
          const masked = node.data.replace(/(autoryzujesz firmę |you authori[sz]e | w | at ).+? sandbox/i, `$1${site}`);
          if (masked !== node.data) node.data = masked;
          if (!/^(test mode|sandbox|tryb testowy)$/i.test(node.data.trim())) continue;
          let badge = node.parentElement;
          while (badge.parentElement && badge.parentElement !== document.body && badge.parentElement.textContent.trim() === node.data.trim()) badge = badge.parentElement;
          badge.style.visibility = 'hidden';
        }
      };
      clean();
      new MutationObserver(clean).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
  }, shop);
}

async function join(r, data, m) {
  const { page } = r;
  const email = page.getByPlaceholder('you@example.com').first();
  await waitForHydration(email);
  await email.fill(member);
  const who = page.getByPlaceholder(m('checkout.fullNamePlaceholder'));
  if (await who.count()) await who.first().fill(data.fan[1]);
  const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
  await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
  await card.locator('input[name="expiry"]').fill('12/34');
  await card.locator('input[name="cvc"]').fill('123');
  const terms = page.getByRole('checkbox', { name: m('checkout.iAgree') });
  if (await terms.count()) await terms.first().check();
  const before = page.url();
  const pay = page.locator('form button[type=submit]').last();
  await pay.click({ trial: true });
  await r.look(pay);
  await pay.click();
  await page.waitForURL((url) => url.href !== before, { timeout: 120_000 });
}

/** The member's account has no password; the film gives it one instead of opening the mail. */
async function signInMember(r, userId) {
  const { setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const password = 'example-password-2';
  const { error } = await r.db.auth.admin.updateUserById(userId, { password, email_confirm: true });
  if (error) throw error;
  await r.page.context().clearCookies({ name: /^sb-/ });
  await setAuthSession(r.page, member, password);
}

/** A panel on localhost gets no webhooks: fetch the member's real test events and deliver them signed, until the subscription is saved.
 * Access follows when signInMember confirms the email. */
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
