/** Film and pictures of the hosting cost post: the first purchase of the first e-book and the first revenue on the dashboard. */
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';

export default {
  data: {
    pl: { slug: 'ebook-ziola', name: 'E-book o ziołach na balkonie', currency: 'PLN', price: 59, shop: 'Sklep Niny', buyer: 'ewa@example.com', person: 'Ewa Kowal' },
    en: { slug: 'herb-ebook', name: 'Balcony herbs e-book', currency: 'USD', price: 15, shop: 'Nina’s Shop', buyer: 'emma@example.com', person: 'Emma Cole' },
  },

  async seed(db, { slug, name, currency, price, shop }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
      if (added.error) throw added.error;
    }
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: `${shop}. ${name}, PDF.`, is_active: true, ...(currency === 'PLN' && { vat_rate: 23 }) });
    if (error) throw error;
    const { data: users } = await db.auth.admin.listUsers();
    const saved = await db.auth.admin.updateUserById(users.users[0].id, { user_metadata: { preferences: { displayCurrency: currency, currencyViewMode: 'grouped' } } });
    if (saved.error) throw saved.error;
  },

  steps: [
    {
      say: {
        pl: 'Ile kosztuje własny sklep? Nina ma pierwszy e-book za pięćdziesiąt dziewięć złotych. Zanim zacznie sprzedawać, sprawdza, jak wygląda jego strona w sklepie.',
        en: 'What does your own shop cost? Nina has a first e-book at fifteen dollars. Before selling it, Nina checks how its page looks in the shop.',
      },
      shot: { name: 'krok-1-produkt', alt: { pl: 'Strona e-booka Niny z ceną 59 zł i polem na e-mail', en: 'Nina’s e-book page with the $15 price and an email field' } },
      async run(r, { locale, data }) {
        await r.page.addInitScript(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        });
        await r.page.context().clearCookies({ name: /^sb-/ });
        const email = r.page.getByPlaceholder('you@example.com').first();
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/p/${data.slug}`, title);
        await r.look(title);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [r.page.getByRole('heading', { name: data.name }).first(), email], 60, 440);
      },
    },
    {
      say: {
        pl: 'Pierwsza klientka, Ewa, wpisuje e-mail i płaci kartą, bez zakładania konta.',
        en: 'The first buyer, Emma, types an email and pays by card, with no account.',
      },
      async run(r, { data, m }) {
        const email = r.page.getByPlaceholder('you@example.com').first();
        await waitForHydration(email);
        await r.type(email, data.buyer);
        await r.type(r.page.getByPlaceholder(/Kowalski|Doe|Smith/), data.person);
        const card = r.page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const pay = r.page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) });
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.click(pay, { act: async () => { await pay.click(); await sent.waitFor({ timeout: 120_000 }); }, wide: true });
        await r.look(sent);
      },
    },
    {
      say: {
        pl: 'Nina widzi na pulpicie pierwszy przychód. Teraz stały rachunek. Mały serwer i domena to około trzydziestu jeden złotych miesięcznie.',
        en: 'Nina sees the first revenue on the dashboard. Now the fixed bill. A small server and a domain cost about seven dollars a month.',
      },
      shot: { name: 'krok-2-pulpit', alt: { pl: 'Pierwszy przychód na pulpicie Sellfa', en: 'The first revenue on the Sellf dashboard' } },
      async run(r, { locale, data, m, signIn }) {
        // Shown as a real sale: test payments stay out of the dashboard totals.
        const own = await r.db.from('payment_transactions').select('id, session_id').eq('customer_email', data.buyer).single();
        if (own.error) throw own.error;
        const live = await r.db.from('payment_transactions').update({ session_id: own.data.session_id.replace('cs_test_', 'cs_live_') }).eq('id', own.data.id);
        if (live.error) throw live.error;
        const { error } = await r.db.from('payment_transactions').delete().eq('customer_email', 'pending@sellf.app');
        if (error) throw error;
        await signIn();
        const card = r.page.getByText(m('admin.dashboard.stats.totalRevenue'), { exact: true }).first().locator('xpath=ancestor::div[contains(@class,"sm:p-8")][1]');
        await r.go(`/${locale}/dashboard`, card);
        await r.look(card);
        await r.shot(this.shot.name, [card], 10, 390);
      },
    },
    {
      say: {
        pl: 'Po opłacie za kartę z jednej sprzedaży zostaje pięćdziesiąt siedem złotych. Jedna sprzedaż w miesiącu pokrywa rachunek. Podatków tu nie liczymy.',
        en: 'After the card fee, one sale leaves about fourteen dollars. One sale a month covers the bill. Taxes are not counted here.',
      },
      async run(r, { locale, m }) {
        const card = r.page.getByText(m('admin.dashboard.stats.totalRevenue'), { exact: true }).first();
        await r.look(card);
      },
    },
  ],
};
