/** Film and picture of the post: a Polish buyer pays in złoty, the seller sees thirty sales and the full revenue. */
const slug = 'planner';
const price = 99;

export default {
  data: {
    pl: { name: 'Planer twórczyni' },
    en: { name: 'Creator’s planner' },
  },

  async seed(db, { name }) {
    const { data: product, error } = await db.from('products').insert({ name, slug, price, currency: 'PLN', description: name, is_active: true, vat_rate: 23 }).select('id').single();
    if (error) throw error;
    // Twenty-nine earlier sales of this month; the one on film makes it thirty.
    const now = new Date().toISOString();
    const sales = Array.from({ length: 29 }, (_, i) => ({
      product_id: product.id, customer_email: `klientka${i + 1}@example.com`, amount: price * 100, currency: 'PLN', status: 'completed', session_id: `cs_test_film${i}`, created_at: now,
    }));
    const added = await db.from('payment_transactions').insert(sales);
    if (added.error) throw added.error;
  },

  steps: [
    {
      say: {
        pl: 'Płacisz naffy sześć procent od każdej sprzedaży? Zobacz, jak to samo wygląda we własnym sklepie. Klientka widzi Twój planer za dziewięćdziesiąt dziewięć złotych.',
        en: 'Do you pay naffy six percent of every sale? See how the same sale looks in your own store. The buyer sees your planner for ninety nine złoty.',
      },
      async run(r, { locale }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const email = r.page.getByPlaceholder('you@example.com').first();
        await r.go(`/${locale}/p/${slug}`, email);
        await r.look(email);
      },
    },
    {
      say: {
        pl: 'Płaci w złotówkach, bez zakładania konta. Pieniądze idą na Twoje konto Stripe.',
        en: 'She pays in złoty, with no account needed. The money goes to your Stripe account.',
      },
      async run(r, { locale, m, signIn }) {
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.buy(slug, { locale, pay: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`), offer: sent });
        await r.look(sent.locator('..'));
        await signIn();
      },
    },
    {
      say: {
        pl: 'W panelu widzisz trzydzieści sprzedaży i pełne dwa tysiące dziewięćset siedemdziesiąt złotych. Sellf nie bierze z tego prowizji. Opłaty za kartę pobiera Stripe, a za serwer płacisz kilka dolarów miesięcznie.',
        en: 'In the panel you see thirty sales and the full two thousand nine hundred and seventy złoty. Sellf takes no commission. Stripe charges the card fee, and a server costs a few dollars a month.',
      },
      shot: {
        name: 'krok-1-panel',
        alt: { pl: 'Panel płatności Sellfa z przychodem 2970 zł i 30 transakcjami', en: 'Sellf payments panel with 2,970 zł revenue and 30 transactions' },
      },
      async run(r, { locale, m }) {
        // The visit in step 1 left an unpaid attempt.
        const { error } = await r.db.from('payment_transactions').delete().eq('customer_email', 'pending@sellf.app');
        if (error) throw error;
        const card = (key) => r.page.getByText(m(`admin.payments.stats.${key}`), { exact: true }).first().locator('xpath=ancestor::div[contains(@class,"shadow")][1]');
        await r.go(`/${locale}/dashboard/payments`, card('totalRevenue'));
        await r.look(card('totalTransactions'));
        await r.look(card('totalRevenue'));
        await r.shot(this.shot.name, [card('totalRevenue'), card('totalTransactions')], 10, 390);
      },
    },
  ],
};
