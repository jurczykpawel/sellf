import { createRequire } from 'node:module';

const requirePanel = createRequire(new URL('../../admin-panel/package.json', import.meta.url));
// The panel starts with this secret when .env.local has none; the film signs Stripe's own events with it.
process.env.STRIPE_WEBHOOK_SECRET ||= 'whsec_film_recording';
let member;
const made = [];

export const membership = {
  async seed(db, { slug, currency, price, name, shop, fan, about, note, text }) {
    member = `${fan[0]}.${Date.now() % 100000}@example.com`;
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
      if (added.error) throw added.error;
    }
    const items = [
      { id: 'note', type: 'markdown_text', title: note, order: 0, is_active: true, config: { markdown: text } },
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
    const Stripe = requirePanel('stripe');
    for (const id of made.splice(0)) await new Stripe(process.env.STRIPE_SECRET_KEY).subscriptions.cancel(id).catch(() => {});
  },
};

export async function showCheckout(r, { locale, data }, shot) {
  const page = r.page;
  await page.context().clearCookies({ name: /^sb-/ });
  page.setDefaultTimeout(120_000);
  await page.addInitScript((domain) => {
    if (window !== window.top || !location.pathname.includes('/p/')) return;
    const sheet = new CSSStyleSheet();
    // Keep the recorder canvas fixed and the checkout column phone-sized.
    sheet.replaceSync(`
      body { max-width: 440px; margin: auto }
      div.aspect-video.bg-sf-accent-soft { display: none !important }
      body::before { content: ${JSON.stringify(domain + location.pathname)}; display: block;
        background: #fde68a; color: #1f2937; padding: 8px; text-align: center; font: 14px monospace }
    `);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }, data.domain);
  await page.goto(`/${locale}/p/${data.slug}`, { timeout: 180_000 });
  const title = page.getByRole('heading', { name: data.name, exact: true }).first();
  await page.frameLocator('iframe[src*="elements-inner-payment"]').locator('input[name="number"]').waitFor();
  await mask(page, data.shop);
  await r.arrive(title);
  await r.look(title);
  await r.look(page.getByTestId('product-price-display').first());
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await r.shot(shot, [title, page.getByPlaceholder('you@example.com').first()], 60, 440);
}

export async function purchase(r, data) {
  const page = r.page;
  await r.type(page.getByPlaceholder('you@example.com').first(), member);
  const who = page.getByPlaceholder(/Kowalski|Doe|Smith/);
  if (await who.count()) await who.first().fill(data.fan[1]);
  const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
  await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
  await card.locator('input[name="expiry"]').fill('12/34');
  await card.locator('input[name="cvc"]').fill('123');
  const terms = page.getByRole('checkbox', { name: /Zgadzam|I agree/ });
  if (await terms.count()) await terms.first().check();

  await mask(page, data.shop);
  const pay = page.locator('form button[type=submit]').last();
  await r.look(pay);
  const before = page.url();
  await pay.click();
  await page.waitForURL((url) => url.href !== before, { timeout: 120_000 });
  await signInMember(r, await deliverStripeEvents(r.db));
}

/** Stripe names the account behind the test keys; the film shows the sample shop instead. */
async function mask(page, shop) {
  for (const frame of page.frames().filter((f) => f.url().includes('stripe')))
    await frame.evaluate((shop) => {
      const clean = () => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let node; (node = walker.nextNode()); ) {
          if (/ sandbox/i.test(node.data)) node.data = node.data.replace(/(autoryzujesz firmę |you authori[sz]e ).+? sandbox/i, `$1${shop}`);
          if (/^(test mode|sandbox|tryb testowy)$/i.test(node.data.trim())) node.parentElement.style.visibility = 'hidden';
        }
      };
      clean();
      new MutationObserver(clean).observe(document.body, { subtree: true, childList: true, characterData: true });
    }, shop).catch(() => {});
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
  const Stripe = requirePanel('stripe');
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
