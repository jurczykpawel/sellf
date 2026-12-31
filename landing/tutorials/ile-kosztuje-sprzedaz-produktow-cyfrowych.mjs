/** Film and picture of the post: a seller counting costs sees the price, one more purchase and the revenue of fifty sales. */
import { asLiveOrders } from './skad-przychodza-kupujacy.mjs';

const slug = 'guide';

export default {
  data: {
    pl: { currency: 'PLN', price: 49, name: 'Poradnik o ogrodzie w PDF' },
    en: { currency: 'USD', price: 19, name: 'A garden guide in PDF' },
  },

  async seed(db, { currency, price, name }) {
    const { data: product, error } = await db.from('products').insert({ name, slug, price, currency, description: name, is_active: true, vat_rate: 23 }).select('id').single();
    if (error) throw error;
    const { data: users } = await db.auth.admin.listUsers();
    const saved = await db.auth.admin.updateUserById(users.users[0].id, { user_metadata: { preferences: { displayCurrency: currency, currencyViewMode: 'grouped' } } });
    if (saved.error) throw saved.error;
    // Forty-nine earlier sales of this month; the one on film makes it fifty.
    const now = new Date().toISOString();
    const added = await db.from('payment_transactions').insert(Array.from({ length: 49 }, (_, i) => ({
      product_id: product.id, customer_email: `${currency === 'PLN' ? 'klient' : 'buyer'}${i + 1}@example.com`, amount: price * 100, currency, status: 'completed', session_id: `cs_live_film${i}`, created_at: now,
    })));
    if (added.error) throw added.error;
  },

  steps: [
    {
      say: {
        pl: 'Sprzedajesz plik za czterdzieści dziewięć złotych. Ile kosztuje Cię miesiąc takiej sprzedaży? Zacznij od ceny, którą ustawiasz przy produkcie.',
        en: 'You sell a file for nineteen dollars. What does a month of those sales cost you? Start with the price you set on the product.',
      },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        await r.page.addStyleTag({ content: '[role="dialog"] > div > div { max-height: none !important }' });
        await r.look(r.page.locator('#price'));
      },
    },
    {
      say: {
        pl: 'Klientka widzi tę cenę na stronie produktu i płaci kartą, bez zakładania konta. Pieniądze idą na Twoje konto Stripe. Stripe pobiera swoją opłatę, a Sellf nie dolicza prowizji.',
        en: 'The buyer sees that price on the product page and pays by card, with no account needed. The money goes to your Stripe account. Stripe takes its card fee, and Sellf adds no commission.',
      },
      async run(r, { locale, m, signIn }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const email = r.page.getByPlaceholder('you@example.com').first();
        await r.go(`/${locale}/p/${slug}`, email);
        await r.look(email);
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.buy(slug, { locale, pay: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`), offer: sent });
        await r.look(sent.locator('..'));
        await signIn();
      },
    },
    {
      say: {
        pl: 'Na pulpicie masz przychód z pięćdziesięciu sprzedaży: dwa tysiące czterysta pięćdziesiąt złotych. Od tego odejmujesz opłaty za kartę i mały serwer. VAT rozliczasz po swojej stronie.',
        en: 'The dashboard shows the revenue of fifty sales: nine hundred and fifty dollars. From that you take off the card fees and a small server. You handle sales tax yourself, and there is no monthly platform plan to pay.',
      },
      shot: { name: 'krok-1-pulpit', alt: { pl: 'Przychód z pięćdziesięciu sprzedaży na pulpicie Sellfa', en: 'The revenue of fifty sales on the Sellf dashboard' } },
      async run(r, { locale, m }) {
        const { error } = await r.db.from('payment_transactions').delete().eq('customer_email', 'pending@sellf.app');
        if (error) throw error;
        await asLiveOrders(r.db);
        const card = (key) => r.page.getByText(m(`admin.dashboard.stats.${key}`), { exact: true }).first().locator('xpath=ancestor::div[contains(@class,"sm:p-8")][1]');
        await r.go(`/${locale}/dashboard`, card('totalRevenue'));
        await r.look(card('totalRevenue'));
        await r.shot(this.shot.name, [card('totalRevenue')], 10, 390);
      },
    },
  ],
};
