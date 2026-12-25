/** Film and pictures of the post: a real test-mode dispute pauses the access, and winning it gives the access back. */
import { createRequire } from 'node:module';
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';

const Stripe = createRequire(new URL('../../admin-panel/package.json', import.meta.url))('stripe');
// The panel starts with this secret when .env.local has none; the film signs Stripe's own events with it.
process.env.STRIPE_WEBHOOK_SECRET ||= 'whsec_film_recording';
const password = 'example-password-2';
let paymentIntent;
let disputeId;

export default {
  data: {
    pl: { slug: 'kurs-haftu', currency: 'PLN', price: 199, shop: 'Haft Iwony', name: 'Kurs haftu', text: 'Lekcja 1: igła, mulina i tamborek.', buyer: ['magda@example.com', 'Magda Nowak'] },
    en: { slug: 'embroidery-course', currency: 'USD', price: 49, shop: 'Grace’s Stitches', name: 'Embroidery course', text: 'Lesson 1: needle, thread and hoop.', buyer: ['emily@example.com', 'Emily Smith'] },
  },

  async seed(db, { slug, currency, price, shop, name, text }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
      if (added.error) throw added.error;
    }
    const content_config = { content_items: [{ id: 'lesson', type: 'markdown_text', title: name, config: { markdown: text }, order: 0, is_active: true }] };
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: text, is_active: true, ...(currency === 'PLN' && { vat_rate: 23 }), content_delivery_type: 'content', content_config });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: '„Klient zakwestionował płatność w banku. Co z dostępem?” Iwona sprzedaje kurs haftu za sto dziewięćdziesiąt dziewięć złotych. W Płatnościach, w zakładce Zamówienia, zamówienie Magdy ma stan Spór.',
        en: '“A customer disputed the payment with their bank. What happens to access?” Grace sells an embroidery course for forty nine dollars. In Payments, on the Orders tab, Emily’s order says Disputed.',
      },
      shot: { name: 'krok-1-zamowienie', alt: { pl: 'Zakładka Zamówienia z zamówieniem w stanie Spór', en: 'Orders tab with an order marked Disputed' } },
      async run(r, { locale, data, m, signIn }) {
        // Off camera: the purchase with Stripe's dispute card, the buyer's account and the dispute itself.
        await r.page.context().clearCookies({ name: /^sb-/ });
        await buy(r.page, `/${locale}/p/${data.slug}`, m, ...data.buyer);
        await signInBuyer(r, data.buyer[0]);
        await r.page.goto(`/${locale}/p/${data.slug}`, { timeout: 180_000 });
        await r.page.getByText(data.text).first().waitFor({ timeout: 120_000 });
        const { data: order, error } = await r.db.from('payment_transactions').select('stripe_payment_intent_id').eq('customer_email', data.buyer[0]).single();
        if (error) throw error;
        paymentIntent = order.stripe_payment_intent_id;
        disputeId = await deliverDispute(r.db, 'charge.dispute.created', 'disputed');
        await signIn();
        const row = await openOrders(r, locale, m, data.buyer[0]);
        await r.look(row);
        const header = (column) => r.page.getByRole('columnheader', { name: m(`admin.payments.orders.columns.${column}`), exact: true });
        await r.shot(this.shot.name, [header('customer'), header('status'), row.getByText(m('admin.payments.orders.statuses.disputed'), { exact: true })], 12, 1100);
      },
    },
    {
      say: {
        pl: 'Sellf sam wstrzymał dostęp. Magda na stronie kursu widzi: Dostęp wstrzymany do wyjaśnienia płatności.',
        en: 'Sellf paused the access on its own. On the course page Emily sees: Access paused until the payment is resolved.',
      },
      shot: { name: 'krok-2-kupujacy', alt: { pl: 'Strona kursu z komunikatem Dostęp wstrzymany do wyjaśnienia płatności', en: 'Course page with the message Access paused until the payment is resolved' } },
      async run(r, { locale, data, m }) {
        await signInBuyer(r, data.buyer[0]);
        const paused = r.page.getByRole('heading', { name: m('productView.accessPausedByDispute') });
        await r.go(`/${locale}/p/${data.slug}`, paused);
        await r.look(paused);
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, r.page.getByText(m('productView.accessPausedByDisputeMessage'))], 40, 390);
      },
    },
    {
      say: {
        pl: 'Iwona pisze do Magdy, a w Stripe wysyła dowody: potwierdzenie zakupu, datę dostępu i opis kursu. Termin podaje Stripe.',
        en: 'Grace writes to Emily and sends evidence in Stripe: the purchase confirmation, the access date and the course description. Stripe shows the deadline.',
      },
      async run(r, { locale, data, m, signIn }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const row = await openOrders(r, locale, m, data.buyer[0]);
        await r.click(row.getByRole('button').first(), { wide: true });
        await r.look(r.page.getByRole('dialog').first());
      },
    },
    {
      say: {
        pl: 'Po dwóch, trzech miesiącach bank przyznaje rację Iwonie. Zamówienie znów ma stan Opłacone.',
        en: 'Two or three months later the bank sides with Grace. The order says Paid again.',
      },
      async run(r, { locale, data, m }) {
        const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
        await stripe.disputes.update(disputeId, { evidence: { uncategorized_text: 'winning_evidence' }, submit: true });
        await deliverDispute(r.db, 'charge.dispute.closed', 'completed');
        const row = await openOrders(r, locale, m, data.buyer[0]);
        await r.look(row);
      },
    },
    {
      say: {
        pl: 'Magda otwiera tę samą stronę i kurs jest otwarty. Iwona niczego nie musiała przełączać.',
        en: 'Emily opens the same page and the course is there. Grace did not have to switch anything back.',
      },
      async run(r, { locale, data }) {
        await signInBuyer(r, data.buyer[0]);
        const lesson = r.page.getByText(data.text).first();
        await r.go(`/${locale}/p/${data.slug}`, lesson);
        await r.look(lesson);
      },
    },
  ],
};

async function openOrders(r, locale, m, email) {
  const tab = r.page.getByRole('tab', { name: m('admin.payments.orders.title') });
  await r.go(`/${locale}/dashboard/payments`, tab);
  await r.click(tab, { wide: true });
  const row = r.page.locator('tbody tr').filter({ hasText: email }).first();
  await row.waitFor({ timeout: 60_000 });
  return row;
}

/** A guest pays with the card that Stripe disputes right after the payment. */
async function buy(page, path, m, email, name) {
  await page.goto(path, { timeout: 180_000 });
  const field = page.getByPlaceholder('you@example.com').first();
  await waitForHydration(field);
  await field.fill(email);
  await page.getByPlaceholder(/Kowalski|Doe|Smith/).fill(name);
  const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
  await card.locator('input[name="number"]').fill('4000000000000259', { timeout: 120_000 });
  await card.locator('input[name="expiry"]').fill('12/34');
  await card.locator('input[name="cvc"]').fill('123');
  await page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) }).click();
  await page.getByText(m('paymentStatus.magicLinkSent')).waitFor({ state: 'visible', timeout: 120_000 });
}

/** The buyer's account has no password; the film gives it one instead of opening the mail. */
async function signInBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  await r.page.context().clearCookies({ name: /^sb-/ });
  await setAuthSession(r.page, email, password);
}

/** A panel on localhost gets no webhooks: fetch this payment's real dispute event and deliver it signed, until the order has the status. */
async function deliverDispute(db, type, status) {
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  for (const deadline = Date.now() + 120_000; Date.now() < deadline; await new Promise((done) => setTimeout(done, 3000))) {
    const events = (await stripe.events.list({ type, limit: 100, created: { gte: Math.floor(Date.now() / 1000) - 600 } })).data;
    const event = events.find((e) => e.data.object.payment_intent === paymentIntent);
    if (!event) continue;
    const payload = JSON.stringify(event);
    const signature = await stripe.webhooks.generateTestHeaderStringAsync({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET });
    const response = await fetch('http://localhost:3955/api/webhooks/stripe', { method: 'POST', headers: { 'stripe-signature': signature }, body: payload });
    console.log(`delivered ${type}: ${response.status}`);
    const { data } = await db.from('payment_transactions').select('status').eq('stripe_payment_intent_id', paymentIntent).single();
    if (data?.status === status) return event.data.object.id;
  }
  throw new Error(`the order did not become ${status} after ${type}`);
}
