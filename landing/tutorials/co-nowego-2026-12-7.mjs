/** Film and pictures of the release post: a buyer pays in euros, the seller reads both amounts on the order. */
import { seedShop, prepareGuest } from './alternatywa-dla-payhip.mjs';
import { showPayment } from './skad-przychodza-kupujacy.mjs';
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';

const link = (locale, data) => `/${locale}/p/${data.slug}`;

export default {
  data: {
    // rate: one unit of the product currency in euros, before the 2% margin. 0.22531 plus margin is the 0.2298 of the docs.
    pl: { shop: 'Pracownia Leny', slug: 'kurs-akwareli', name: 'Kurs akwareli', note: 'Pracownia Leny. Akwarela od pierwszej plamy.', currency: 'PLN', price: 99.99, file: true, rate: 0.22531, euros: '22,99', base: '100,04', buyer: ['greta@example.com', 'Greta Weber'] },
    en: { shop: 'Nora’s Studio', slug: 'watercolor-course', name: 'Watercolor course', note: 'Nora’s Studio. Watercolor from the first wash.', currency: 'USD', price: 29.99, file: true, rate: 0.86, euros: '26.99', base: '30.77', buyer: ['clara@example.com', 'Clara Becker'] },
  },

  async seed(db, data) {
    await seedShop(db, data);
    const shop = await db.from('shop_config').update({ foreign_sales_mode: 'convert', fx_margin_bps: 200, fx_rounding_enabled: true }).not('id', 'is', null);
    if (shop.error) throw shop.error;
    const rate = await db.from('sales_currencies').upsert({ currency: 'EUR', enabled: true, rate_mode: 'fixed', fixed_rate: data.rate, fixed_rate_base: data.currency });
    if (rate.error) throw rate.error;
  },

  steps: [
    {
      say: {
        pl: 'Klientka z Niemiec otwiera na telefonie kurs akwareli Leny. Cena to dziewięćdziesiąt dziewięć złotych i dziewięćdziesiąt dziewięć groszy. W polu Waluta wybiera euro.',
        en: 'A buyer in Germany opens Nora’s watercolor course on her phone. It costs twenty nine dollars and ninety nine cents. In the Currency box she picks euros.',
      },
      shot: { name: 'cena-w-euro', alt: { pl: 'Strona kursu na telefonie z ceną 22,99 € po wyborze euro', en: 'Course page on a phone with a price of €26.99 after choosing euros' } },
      async run(r, { locale, data, m }) {
        await prepareGuest(r.page, data);
        const title = r.page.getByRole('heading', { name: data.name }).first();
        const currency = r.page.getByLabel(m('buyerCurrency.label'), { exact: true }).first();
        await r.go(link(locale, data), currency);
        await r.look(title);
        await r.select(currency, 'EUR');
        const price = r.page.getByText(data.euros).first();
        await price.waitFor({ timeout: 60_000 });
        await r.look(price);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, price, currency], 60, 440);
      },
    },
    {
      say: {
        pl: 'Teraz widzi dwadzieścia dwa euro i dziewięćdziesiąt dziewięć centów. Płaci kartą dokładnie tyle, ile widzi. Ty nie robisz osobnego produktu w euro.',
        en: 'Now she sees twenty six euros and ninety nine cents. She pays by card exactly what she sees. You do not make a separate product in euros.',
      },
      async run(r, { locale, data, m }) {
        const [email, name] = data.buyer;
        await r.page.goto(link(locale, data), { timeout: 180_000 });
        const field = r.page.getByPlaceholder('you@example.com').first();
        await waitForHydration(field);
        await field.fill(email);
        await r.page.getByPlaceholder(/Kowalski|Doe|Smith/).fill(name);
        const card = r.page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        // In a foreign currency a second button offers "Pay PLN", so the amount has to follow the verb.
        await r.page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}\\s[\\d€]`) }).click();
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await sent.waitFor({ timeout: 120_000 });
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Lena otwiera Płatności. Przy zamówieniu widzi obie kwoty, w euro i w złotych.',
        en: 'Nora opens Payments. The order shows both amounts, in euros and in dollars.',
      },
      async run(r, { locale, data, m, signIn }) {
        // A test card gives a test session, which the list marks; the film shows an ordinary order.
        const order = await r.db.from('payment_transactions').select('id, session_id').eq('customer_email', data.buyer[0]).eq('status', 'completed').single();
        if (order.error) throw order.error;
        const live = await r.db.from('payment_transactions').update({ session_id: order.data.session_id.replace('cs_test_', 'cs_live_') }).eq('id', order.data.id);
        if (live.error) throw live.error;
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const row = await showPayment(r, locale, data.buyer[0]);
        await r.look(row);
        // The list shows the paid amount only; both amounts are at the top of the order.
        await r.click(row.getByRole('button', { name: m('admin.payments.transactions.details'), exact: true }), { wide: true });
        const both = r.page.getByRole('dialog').getByText(data.base).first();
        await both.waitFor({ timeout: 60_000 });
        await r.look(both);
      },
    },
    {
      say: {
        pl: 'W szczegółach sekcja Przeliczenie pokazuje kurs i marżę. To jedna z nowości tego wydania. Resztę opisujemy w tym wpisie.',
        en: 'In the details, the Conversion section shows the rate and the margin. It is one of the new things in this release. The rest is in this post.',
      },
      shot: { name: 'obie-kwoty', alt: { pl: 'Sekcja Przeliczenie w szczegółach zamówienia z walutą zapłaty, kursem i marżą', en: 'Conversion section in the order details with the paid currency, rate and margin' } },
      async run(r, { m }) {
        const box = r.page.getByRole('region', { name: m('admin.payments.exchange.title'), exact: true });
        await box.waitFor({ timeout: 60_000 });
        await r.look(box);
        await r.page.addStyleTag({ content: '[role="dialog"] > div > div { max-height: none !important }' });
        await r.shot(this.shot.name, [box], 8, 440);
      },
    },
  ],
};
